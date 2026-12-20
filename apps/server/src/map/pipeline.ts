import {
  type Answer,
  type FieldRecord,
  type FillDecision,
  type JobInfo,
  type Profile,
  type Settings,
} from "@job-autofill/shared";
import { cacheableMapping, resolveCached, type MappingCache } from "../cache/mapping-cache";
import { CapExceededError } from "../errors";
import type { LlmClient } from "../llm/client";
import { MAP_SYSTEM } from "../llm/prompts";
import { SUBMIT_FILL_PLAN_TOOL } from "../llm/tools";
import { consentDecision } from "./consent";
import { eeoDecision } from "./eeo";
import { ruleDecision } from "./rules";
import { MAX_WRITTEN_PER_REQUEST, WRITABLE_TYPES, needsWriting, writeAnswers } from "./writing";
import { validateDecision, type RawDecision } from "./validate";

export const CHUNK_SIZE = 40;
/** Long lists (countries, skills) are trimmed for the prompt; the full list still validates the answer. */
export const MAX_OPTIONS_TO_LLM = 80;

export interface PipelineInput {
  fields: FieldRecord[];
  job: JobInfo;
  profile: Profile;
  answers: Answer[];
  settings: Settings;
  overwrite: boolean;
  llm: LlmClient;
  applicationId: number;
  /** Absent when `settings.useCache` is off. */
  cache?: MappingCache | undefined;
}

export interface PipelineResult {
  decisions: FillDecision[];
  tokensIn: number;
  tokensOut: number;
  llmCalls: number;
  stats: {
    total: number;
    rule: number;
    eeo: number;
    cache: number;
    llm: number;
    written: number;
    skippedFilled: number;
  };
}

/** Compact, no raw HTML (rule 4). Highlights are left out; the writing pass (M5) adds them. */
export function compactProfile(p: Profile): object {
  return {
    personal: p.personal,
    experience: p.experience.map((e) => ({
      company: e.company,
      title: e.title,
      from: e.startDate,
      to: e.endDate,
    })),
    education: p.education.map((e) => ({
      institution: e.institution,
      degree: e.degree,
      field: e.field,
      to: e.endDate,
      grade: e.grade,
    })),
    skills: p.skills.slice(0, 40).map((s) => (s.years ? `${s.name} (${s.years}y)` : s.name)),
    languages: p.languages.map((l) => l.name),
    certifications: p.certifications.map((c) => c.name),
  };
}

export function compactAnswers(answers: Answer[]): object[] {
  return answers
    .filter((a) => a.value.trim() !== "")
    .map((a) => ({
      key: a.key,
      question: a.question,
      ...(a.aliases.length ? { aliases: a.aliases } : {}),
      value: a.value,
    }));
}

/** Only the signals the model can use; empty ones are dropped to save tokens. */
export function compactField(f: FieldRecord): Record<string, unknown> {
  const out: Record<string, unknown> = { id: f.id, label: f.label, type: f.type };
  if (f.required) out.required = true;
  for (const k of ["hint", "helper", "name", "autocomplete", "section", "maxLength"] as const) {
    if (f[k] !== undefined && f[k] !== "") out[k] = f[k];
  }
  if (f.htmlId && f.htmlId !== f.name) out.htmlId = f.htmlId;
  if (f.aria && Object.keys(f.aria).length) out.aria = f.aria;
  if (f.options?.length) {
    out.options = f.options.slice(0, MAX_OPTIONS_TO_LLM);
    if (f.options.length > MAX_OPTIONS_TO_LLM) out.optionsTotal = f.options.length;
  }
  return out;
}

const chunk = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export async function buildFillPlan(input: PipelineInput): Promise<PipelineResult> {
  const { fields, profile, answers, settings, job, llm, applicationId } = input;
  const raw = new Map<string, RawDecision>();
  const stats = {
    total: fields.length,
    rule: 0,
    eeo: 0,
    cache: 0,
    llm: 0,
    written: 0,
    skippedFilled: 0,
  };
  const fromCache = new Set<string>();
  const pending: FieldRecord[] = [];
  const attempted: FieldRecord[] = [];

  for (const f of fields) {
    if (f.currentValue && !input.overwrite) {
      stats.skippedFilled++;
      continue;
    }
    attempted.push(f);
    const eeo = eeoDecision(f, settings.fillEEO);
    if (eeo) {
      raw.set(f.id, eeo);
      stats.eeo++;
      continue;
    }
    const consent = consentDecision(f);
    if (consent) {
      raw.set(f.id, consent);
      stats.rule++;
      continue;
    }
    const rule = ruleDecision(f, profile);
    // A rule answer that the options can't express (e.g. "IL" vs "Illinois") falls through to the LLM.
    if (rule && validateDecision(f, rule).value !== null) {
      raw.set(f.id, rule);
      stats.rule++;
      continue;
    }
    if (f.type === "file") {
      raw.set(f.id, {
        fieldId: f.id,
        value: null,
        confidence: 0,
        source: "unknown",
        note: "Attach this file manually",
      });
      continue;
    }
    // Cache pass (SPEC §7.1 step 2), after the free rules: re-resolved from today's data, so a hit
    // that no longer validates (answer edited, options changed) just falls through to the LLM.
    const cached = input.cache?.lookup(f);
    const hit = cached ? resolveCached(f.id, cached, profile, answers) : undefined;
    if (hit && validateDecision(f, hit).value !== null) {
      raw.set(f.id, hit);
      fromCache.add(f.id);
      stats.cache++;
      continue;
    }
    pending.push(f);
  }

  let tokensIn = 0;
  let tokensOut = 0;
  let llmCalls = 0;
  if (pending.length > 0) {
    // Static block first (system), variable fields last: lets provider-side prompt caching apply.
    const system = `${MAP_SYSTEM}\n\nPROFILE:\n${JSON.stringify(compactProfile(profile))}\n\nANSWER BANK:\n${JSON.stringify(compactAnswers(answers))}\n\nEEO setting (fillEEO): ${settings.fillEEO}`;
    for (const part of chunk(pending, CHUNK_SIZE)) {
      const user = `Job: ${job.title ?? "unknown"}${job.company ? ` at ${job.company}` : ""}\n\nFIELDS:\n${JSON.stringify(part.map(compactField))}`;
      const res = await llm.callTool({
        purpose: "map",
        model: settings.mappingModel,
        system,
        user,
        tool: SUBMIT_FILL_PLAN_TOOL,
        maxTokens: Math.min(4000, 150 * part.length + 300),
        temperature: settings.temperature,
        applicationId,
      });
      llmCalls++;
      tokensIn += res.tokensIn;
      tokensOut += res.tokensOut;
      const ids = new Set(part.map((f) => f.id));
      for (const d of res.data.decisions) if (ids.has(d.fieldId)) raw.set(d.fieldId, d);
      stats.llm += part.length;
    }
  }

  // Writing pass (SPEC §7.5): essay-style questions the mapping call deferred. Failures here
  // (cap, provider error) must not discard the fields already resolved, so they only leave the
  // questions as "needs writing".
  const toWrite = pending
    .filter((f) => WRITABLE_TYPES.has(f.type) && needsWriting(raw.get(f.id)))
    .slice(0, MAX_WRITTEN_PER_REQUEST);
  if (toWrite.length > 0) {
    try {
      const w = await writeAnswers({
        fields: toWrite,
        job,
        profile,
        answers,
        settings,
        llm,
        applicationId,
      });
      llmCalls++;
      tokensIn += w.tokensIn;
      tokensOut += w.tokensOut;
      for (const [id, d] of w.decisions) {
        raw.set(id, d);
        if (d.value !== null) stats.written++;
      }
    } catch (e) {
      if (e instanceof CapExceededError) {
        for (const f of toWrite)
          raw.set(f.id, { ...raw.get(f.id)!, note: "needs_writing: token cap reached" });
      } else throw e;
    }
  }

  const decisions = attempted.map((f) => {
    const d = raw.get(f.id);
    const v = validateDecision(
      f,
      d ?? {
        fieldId: f.id,
        value: null,
        confidence: 0,
        source: "unknown",
        note: "No decision returned for this field",
      },
    );
    return fromCache.has(f.id) && v.value !== null ? { ...v, source: "cache" as const } : v;
  });
  // Remember where fresh model answers came from (not the answers themselves) for next time.
  if (input.cache) {
    const llmIds = new Set(pending.map((f) => f.id));
    attempted.forEach((f, i) => {
      if (!llmIds.has(f.id)) return;
      const m = cacheableMapping(f, decisions[i]!, profile, answers, settings.confidenceThreshold);
      if (m) input.cache!.save(f, m);
    });
  }
  return { decisions, tokensIn, tokensOut, llmCalls, stats };
}
