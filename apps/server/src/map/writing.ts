import type { Answer, FieldRecord, JobInfo, Profile, Settings } from "@job-autofill/shared";
import type { LlmClient } from "../llm/client";
import { WRITE_SYSTEM } from "../llm/prompts";
import { SUBMIT_ANSWERS_TOOL } from "../llm/tools";
import type { RawDecision } from "./validate";

/** Writing pass (SPEC §7.5): free-text answers drafted by the writing model from the owner's facts. */
export const WRITABLE_TYPES = new Set<FieldRecord["type"]>(["text", "textarea", "richtext"]);
/** Bounds the tokens one /map request can spend on writing; the rest stay "needs writing". */
export const MAX_WRITTEN_PER_REQUEST = 5;
const JD_CHARS = 6000;
const TOP_EXPERIENCES = 3;
const HIGHLIGHTS_PER_EXPERIENCE = 5;
const WRITTEN_CONFIDENCE = 0.6;

export const needsWriting = (d: RawDecision | undefined): boolean =>
  d !== undefined &&
  d.source === "generated" &&
  d.value === null &&
  (d.note ?? "").startsWith("needs_writing");

const STOP = new Set(
  "with from that this have your will about their they them been were what when where which while would could should into over also more most such than then only other some any all and the for are but not you our can may its has had who how why".split(
    " ",
  ),
);
const words = (t: string): string[] =>
  t
    .toLowerCase()
    .match(/[a-z][a-z+#.]{2,}/g)
    ?.filter((w) => !STOP.has(w)) ?? [];

/** The experiences that overlap most with the job and question; recency breaks ties. */
export function topExperiences(profile: Profile, jobText: string, n = TOP_EXPERIENCES) {
  const target = new Set(words(jobText));
  const skills = profile.skills.map((s) => s.name.toLowerCase());
  const score = (e: Profile["experience"][number]): number => {
    const own = new Set(words([e.title, e.company, ...e.highlights].join(" ")));
    let hits = 0;
    for (const w of own) if (target.has(w)) hits++;
    for (const k of skills) if (target.has(k) && own.has(k)) hits++;
    return hits;
  };
  return profile.experience
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || b.e.startDate.localeCompare(a.e.startDate) || a.i - b.i)
    .slice(0, n)
    .map((x) => x.e);
}

/** Compact, stable context (system side) so provider-side prompt caching can apply. */
export function candidateContext(
  profile: Profile,
  answers: Answer[],
  jobText: string,
): { text: string; facts: string } {
  const exp = topExperiences(profile, jobText).map((e) => ({
    title: e.title,
    company: e.company,
    from: e.startDate,
    to: e.endDate,
    highlights: e.highlights.slice(0, HIGHLIGHTS_PER_EXPERIENCE).map((h) => h.slice(0, 220)),
  }));
  const ctx = {
    name: profile.personal.fullName,
    summary: profile.summary,
    skills: profile.skills.slice(0, 20).map((s) => s.name),
    experience: exp,
    education: profile.education
      .slice(0, 2)
      .map((e) => [e.degree, e.field, e.institution].filter(Boolean).join(", ")),
  };
  const templates = answers
    .filter((a) => a.kind === "template" && a.value.trim() !== "")
    .map((a) => ({ key: a.key, question: a.question, template: a.value.slice(0, 800) }));
  const text = `CANDIDATE:\n${JSON.stringify(ctx)}${templates.length ? `\n\nTEMPLATES (adapt, do not copy blindly):\n${JSON.stringify(templates)}` : ""}`;
  return { text, facts: JSON.stringify([ctx, templates]) };
}

/** "max 200 words" / "500 words" in the question text, else the setting; never above the setting. */
export function wordLimit(f: FieldRecord, setting: number): number {
  const m = [f.label, f.hint, f.helper].join(" ").match(/(\d{2,4})\s*words?/i);
  const stated = m ? Number(m[1]) : undefined;
  return stated !== undefined && stated > 0 ? Math.min(stated, setting) : setting;
}

/** Cuts at a sentence end within the limits, else at a word; reports whether it had to cut. */
export function fitToLimits(
  text: string,
  maxWords: number,
  maxChars?: number,
): { text: string; trimmed: boolean } {
  const clean = text.replace(/\s+/g, " ").trim();
  const fits = (t: string) =>
    t.split(" ").length <= maxWords && (!maxChars || t.length <= maxChars);
  if (fits(clean)) return { text: clean, trimmed: false };
  let out = "";
  for (const sentence of clean.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? []) {
    const next = (out ? `${out} ` : "") + sentence.trim();
    if (!fits(next)) break;
    out = next;
  }
  if (!out) {
    out = clean.split(" ").slice(0, maxWords).join(" ");
    if (maxChars && out.length > maxChars) out = out.slice(0, maxChars).replace(/\s+\S*$/, "");
  }
  return { text: out, trimmed: true };
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const canon = (n: string) => n.replace(/,/g, "");

/** Figures in the draft that appear nowhere in the facts the model was given (SPEC §7.5: no invented metrics). */
export function unsupportedNumbers(text: string, factsText: string): string[] {
  const allowed = new Set((factsText.match(NUMBER) ?? []).map(canon));
  return [...new Set((text.match(NUMBER) ?? []).map(canon))].filter((n) => !allowed.has(n));
}

export interface WriteInput {
  fields: FieldRecord[];
  job: JobInfo;
  profile: Profile;
  answers: Answer[];
  settings: Settings;
  llm: LlmClient;
  applicationId: number;
}

export interface WriteResult {
  decisions: Map<string, RawDecision>;
  tokensIn: number;
  tokensOut: number;
}

export async function writeAnswers(input: WriteInput): Promise<WriteResult> {
  const { fields, job, profile, answers, settings, llm, applicationId } = input;
  const jd = (job.description ?? "").slice(0, JD_CHARS);
  const jobText = `${job.title ?? ""} ${job.company ?? ""} ${jd} ${fields.map((f) => f.label).join(" ")}`;
  const { text: candidate, facts } = candidateContext(profile, answers, jobText);
  const limits = new Map(fields.map((f) => [f.id, wordLimit(f, settings.maxFreeTextWords)]));

  const questions = fields.map((f) => ({
    id: f.id,
    question: f.label,
    ...(f.hint || f.helper ? { context: [f.hint, f.helper].filter(Boolean).join(" ") } : {}),
    wordLimit: limits.get(f.id),
    ...(f.maxLength ? { maxChars: f.maxLength } : {}),
  }));
  const user = `Job: ${job.title ?? "unknown"}${job.company ? ` at ${job.company}` : ""}\n\nJOB DESCRIPTION:\n${jd || "(not available; write from the candidate data only)"}\n\nQUESTIONS:\n${JSON.stringify(questions)}`;
  const longest = Math.max(...limits.values());
  const res = await llm.callTool({
    purpose: "write",
    model: settings.writingModel,
    system: `${WRITE_SYSTEM}\n\n${candidate}`,
    user,
    tool: SUBMIT_ANSWERS_TOOL,
    maxTokens: Math.min(6000, fields.length * (Math.ceil(longest * 1.6) + 150) + 600),
    temperature: Math.max(settings.temperature, 0.3),
    applicationId,
  });

  const factsText = `${facts} ${jd} ${job.title ?? ""}`;
  const byId = new Map(fields.map((f) => [f.id, f]));
  const decisions = new Map<string, RawDecision>();
  for (const a of res.data.answers) {
    const f = byId.get(a.fieldId);
    if (!f || decisions.has(f.id)) continue;
    if (a.text.trim() === "") {
      decisions.set(f.id, {
        fieldId: f.id,
        value: null,
        confidence: 0,
        source: "generated",
        note: "needs_writing: not enough in your profile to answer this honestly",
      });
      continue;
    }
    const fit = fitToLimits(a.text, limits.get(f.id)!, f.maxLength);
    const bad = unsupportedNumbers(fit.text, `${factsText} ${f.label}`);
    const notes = [
      "Drafted from your profile and the job description: edit before sending",
      fit.trimmed ? "shortened to fit the limit" : "",
      bad.length ? `check these figures, they are not in your profile: ${bad.join(", ")}` : "",
    ].filter(Boolean);
    decisions.set(f.id, {
      fieldId: f.id,
      value: fit.text,
      confidence: WRITTEN_CONFIDENCE,
      source: "generated",
      note: notes.join("; "),
    });
  }
  return { decisions, tokensIn: res.tokensIn, tokensOut: res.tokensOut };
}
