import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProfileSchema, defaultSettings, type FieldRecord } from "@job-autofill/shared";
import type { LlmClient } from "../llm/client";
import { eeoDecision } from "./eeo";
import { buildFillPlan } from "./pipeline";
import { ruleDecision } from "./rules";
import { matchOption } from "./text";
import { validateDecision } from "./validate";

const profile = ProfileSchema.parse({
  ...JSON.parse(
    readFileSync(join(__dirname, "../../../../tests/fixtures/profile.fake.json"), "utf8"),
  ),
  resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
});
const settings = defaultSettings({ mapping: "m", writing: "w" });

let n = 0;
const field = (o: Partial<FieldRecord> & { label: string }): FieldRecord => ({
  id: `f0_${++n}`,
  frameId: 0,
  type: "text",
  required: false,
  signature: `s${n}`,
  ...o,
});

describe("rule pass", () => {
  it("fills identity fields from label, autocomplete or name at 0.99", () => {
    const cases: [Partial<FieldRecord> & { label: string }, string][] = [
      [{ label: "First name" }, "Jane"],
      [{ label: "Surname" }, "Example"],
      [{ label: "Full name" }, "Jane Q. Example"],
      [{ label: "Email address", type: "email" }, "jane.example@example.com"],
      [{ label: "Mobile number", type: "tel" }, "+1 555 010 0199"],
      [{ label: "Your LinkedIn profile", type: "url" }, profile.personal.linkedinUrl!],
      [{ label: "", autocomplete: "given-name" }, "Jane"],
      [{ label: "", name: "last_name" }, "Example"],
      [{ label: "Zip code" }, "00000"],
    ];
    for (const [f, want] of cases) {
      const d = ruleDecision(field(f), profile);
      expect(d, JSON.stringify(f)).toMatchObject({
        value: want,
        confidence: 0.99,
        source: "profile",
      });
    }
  });

  it("never fills someone else's or an employer's details", () => {
    for (const label of [
      "Reference email",
      "Emergency contact phone",
      "Manager name",
      "Company name",
      "University name",
    ]) {
      expect(ruleDecision(field({ label, type: "text" }), profile), label).toBeUndefined();
    }
    expect(
      ruleDecision(field({ label: "Phone", type: "tel", section: "Emergency contact" }), profile),
    ).toBeUndefined();
  });

  it("maps the resume file field and leaves cover-letter files alone", () => {
    expect(ruleDecision(field({ label: "Resume/CV", type: "file" }), profile)).toMatchObject({
      value: true,
      sourceRef: "resumeFile",
    });
    expect(
      ruleDecision(field({ label: "Cover letter (PDF)", type: "file" }), profile),
    ).toBeUndefined();
  });

  it("finds the resume upload from the id/name/section when the label is just a button", () => {
    const attach = (extra: object) =>
      ruleDecision(field({ label: "Attach", type: "file", ...extra }), profile);
    expect(attach({ htmlId: "resume" })).toMatchObject({ value: true, sourceRef: "resumeFile" });
    expect(
      attach({ label: "Browse", htmlId: "mishrmscandidatemaster-candidate_resume" }),
    ).toMatchObject({ value: true });
    expect(attach({ htmlId: "resume-upload" })).toMatchObject({ value: true });
    expect(attach({ name: "applicant_cv" })).toMatchObject({ value: true });
    expect(attach({ section: "Resume/CV" })).toMatchObject({ value: true });
    // not the cover letter, not a lookalike
    expect(attach({ htmlId: "cover_letter" })).toBeUndefined();
    expect(attach({ htmlId: "resume", section: "Cover letter" })).toBeUndefined();
    expect(attach({ htmlId: "cvv_code" })).toBeUndefined();
    expect(attach({ htmlId: "file1" })).toBeUndefined();
  });

  it("skips when the profile has no value", () => {
    const bare = { ...profile, personal: { ...profile.personal, githubUrl: undefined } };
    expect(ruleDecision(field({ label: "GitHub", type: "url" }), bare)).toBeUndefined();
  });
});

describe("option matching and post-validation (rule 2)", () => {
  const opts = ["Yes", "No", "Prefer not to say"];
  it("exact → case-insensitive → fuzzy → undefined", () => {
    expect(matchOption("Yes", opts)).toBe("Yes");
    expect(matchOption("  yes ", opts)).toBe("Yes");
    expect(matchOption("Prefer not to say.", opts)).toBe("Prefer not to say");
    expect(matchOption("Preffer not to say", opts)).toBe("Prefer not to say");
    expect(matchOption("Maybe", opts)).toBeUndefined();
    expect(matchOption("Male", ["Male", "Female"])).toBe("Male");
    expect(matchOption("Female", ["Male"])).toBeUndefined();
  });

  const sel = field({
    label: "Country",
    type: "select",
    options: ["India", "United States"],
    required: true,
  });
  const raw = (value: never, extra = {}) => ({
    fieldId: sel.id,
    value,
    confidence: 0.9,
    source: "profile" as const,
    ...extra,
  });

  it("always returns an exact provided option or null with a note", () => {
    expect(validateDecision(sel, raw("united states" as never)).value).toBe("United States");
    const bad = validateDecision(sel, raw("Narnia" as never));
    expect(bad).toMatchObject({ value: null, source: "unknown", confidence: 0 });
    expect(bad.note).toMatch(/option/);
  });

  it("maps booleans to Yes/No options and drops non-options from multi-selects", () => {
    const yn = field({ label: "Relocate?", type: "radio", options: ["Yes", "No"] });
    expect(validateDecision(yn, { ...raw(true as never), fieldId: yn.id }).value).toBe("Yes");
    const multi = field({ label: "Langs", type: "checkbox_group", options: ["Python", "Go"] });
    const d = validateDecision(multi, { ...raw(["python", "COBOL"] as never), fieldId: multi.id });
    expect(d.value).toEqual(["Python"]);
    expect(d.note).toMatch(/Dropped 1/);
  });

  it("truncates to maxLength, coerces numbers, and explains required nulls", () => {
    const t = field({ label: "Bio", type: "textarea", maxLength: 5 });
    const d = validateDecision(t, { ...raw("abcdefgh" as never), fieldId: t.id });
    expect(d.value).toBe("abcde");
    expect(d.note).toMatch(/Truncated/);
    const num = field({ label: "Years", type: "number" });
    expect(validateDecision(num, { ...raw(7 as never), fieldId: num.id }).value).toBe("7");
    const req = field({ label: "Why us?", type: "textarea", required: true });
    const nul = validateDecision(req, { ...raw(null as never), fieldId: req.id });
    expect(nul.value).toBeNull();
    expect(nul.note).toBeTruthy();
  });

  it("marks sensitive fields regardless of model output, even at 0.99", () => {
    const f = field({
      label: "Are you legally authorized to work in the US?",
      type: "radio",
      options: ["Yes", "No"],
    });
    const d = validateDecision(f, { ...raw("Yes" as never), fieldId: f.id, confidence: 0.99 });
    expect(d.sensitive).toBe(true);
    const f2 = field({ label: "Anything else", type: "text" });
    const d2 = validateDecision(f2, {
      ...raw("90 days" as never),
      fieldId: f2.id,
      source: "answer_bank",
      sourceRef: "notice_period",
    });
    expect(d2.sensitive).toBe(true);
  });
});

describe("EEO handling (fillEEO)", () => {
  const f = field({
    label: "Gender",
    type: "select",
    options: ["Male", "Female", "I don't wish to answer"],
  });
  it("skip → null, decline → the decline option, answer_bank → left to the pipeline", () => {
    expect(eeoDecision(f, "skip")).toMatchObject({ value: null });
    expect(eeoDecision(f, "decline")).toMatchObject({ value: "I don't wish to answer" });
    expect(eeoDecision(f, "answer_bank")).toBeUndefined();
    expect(eeoDecision(field({ label: "First name" }), "decline")).toBeUndefined();
  });
});

function scriptedLlm(decide: (ids: string[]) => unknown[]) {
  const calls: { user: string; system: string }[] = [];
  const llm: LlmClient = {
    async callTool<T>(req: { user: string; system: string }) {
      calls.push({ user: req.user, system: req.system });
      const ids = [...req.user.matchAll(/"id":"(f\d+_\d+)"/g)].map((m) => m[1]!);
      return { data: { decisions: decide(ids) } as unknown as T, tokensIn: 100, tokensOut: 10 };
    },
  };
  return { llm, calls };
}
const base = {
  job: { url: "https://x.test/jobs/1", title: "Engineer", company: "Acme" },
  profile,
  answers: [],
  settings,
  overwrite: false,
  applicationId: 1,
};

describe("pipeline", () => {
  it("makes NO LLM call when rules and EEO resolve everything (frugal)", async () => {
    const { llm, calls } = scriptedLlm(() => []);
    const fields = [
      field({ label: "First name" }),
      field({ label: "Email", type: "email" }),
      field({ label: "Resume", type: "file" }),
      field({ label: "Gender", type: "select", options: ["Male", "Decline to self-identify"] }),
      field({ label: "Portfolio file", type: "file" }),
    ];
    const r = await buildFillPlan({ ...base, fields, llm });
    expect(calls).toHaveLength(0);
    expect(r.llmCalls).toBe(0);
    expect(r.decisions.map((d) => d.value)).toEqual([
      "Jane",
      "jane.example@example.com",
      true,
      "Decline to self-identify",
      null,
    ]);
  });

  it("sends only unresolved, compact fields (no ids of rule-filled ones, no empty signals) and validates replies", async () => {
    const q = field({
      label: "Total years of experience",
      type: "select",
      options: ["0-2", "3-5", "6+"],
      section: "Details",
    });
    const first = field({ label: "First name" });
    const { llm, calls } = scriptedLlm((ids) =>
      ids.map((id) => ({
        fieldId: id,
        value: "3 - 5",
        confidence: 0.8,
        source: "answer_bank",
        sourceRef: "total_experience_years",
      })),
    );
    const r = await buildFillPlan({ ...base, fields: [first, q], llm });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.user).toContain(q.id);
    expect(calls[0]!.user).not.toContain(first.id);
    expect(calls[0]!.user).not.toContain("<");
    expect(calls[0]!.system).not.toContain("highlights");
    expect(r.decisions[1]).toMatchObject({ value: "3-5", source: "answer_bank" });
    expect(r.tokensIn).toBe(100);
  });

  it("skips already-filled fields unless overwrite, and fills gaps the model left", async () => {
    const filled = field({ label: "Pronounced as", currentValue: "x" });
    const gap = field({ label: "Favourite colour" });
    const { llm } = scriptedLlm(() => []);
    const r = await buildFillPlan({ ...base, fields: [filled, gap], llm });
    expect(r.decisions).toHaveLength(1);
    expect(r.decisions[0]).toMatchObject({ fieldId: gap.id, value: null });
    expect(r.decisions[0]!.note).toMatch(/No decision/);
    expect(r.stats.skippedFilled).toBe(1);
  });

  it("chunks at 40 fields per call", async () => {
    const fields = Array.from({ length: 85 }, (_, i) => field({ label: `Custom question ${i}` }));
    const { llm, calls } = scriptedLlm(() => []);
    await buildFillPlan({ ...base, fields, llm });
    expect(calls).toHaveLength(3);
  });

  it("falls through to the LLM when a rule value can't be expressed by the options", async () => {
    const st = field({ label: "State", type: "select", options: ["Illinois", "Texas"] });
    const { llm, calls } = scriptedLlm((ids) =>
      ids.map((id) => ({
        fieldId: id,
        value: "Illinois",
        confidence: 0.9,
        source: "profile",
        sourceRef: "personal.state",
      })),
    );
    const r = await buildFillPlan({ ...base, fields: [st], llm });
    expect(calls).toHaveLength(1);
    expect(r.decisions[0]!.value).toBe("Illinois");
  });
});

describe("long option lists", () => {
  it("trims the prompt but validates against the full list", async () => {
    const options = Array.from({ length: 300 }, (_, i) => `Skill ${String(i).padStart(4, "0")}`);
    const f = field({ label: "Primary skill", type: "combobox", options });
    const { llm, calls } = scriptedLlm((ids) =>
      ids.map((id) => ({ fieldId: id, value: "Skill 0250", confidence: 0.9, source: "profile" })),
    );
    const r = await buildFillPlan({ ...base, fields: [f], llm });
    expect(calls[0]!.user).toContain('"optionsTotal":300');
    expect(calls[0]!.user).not.toContain("Skill 0250");
    expect(r.decisions[0]!.value).toBe("Skill 0250"); // beyond the trimmed prompt, still a real option
  });
});

describe("date fields (SPEC §8.4)", () => {
  const raw = (fieldId: string, value: string) => ({
    fieldId,
    value,
    confidence: 0.9,
    source: "profile" as const,
  });
  it("rewrites ISO to the hinted format and to YYYY-MM-DD for native date inputs", () => {
    const text = field({ label: "Date of birth", type: "text", hint: "MM/DD/YYYY" });
    expect(validateDecision(text, raw(text.id, "1990-05-17")).value).toBe("05/17/1990");
    const native = field({ label: "Start date", type: "date" });
    expect(validateDecision(native, raw(native.id, "2026-01-05")).value).toBe("2026-01-05");
  });
  it("never invents a day: month-only data becomes null with a note", () => {
    const native = field({ label: "Start date", type: "date", required: true });
    const d = validateDecision(native, raw(native.id, "2024-08"));
    expect(d.value).toBeNull();
    expect(d.note).toMatch(/full date/);
    const text = field({ label: "Joined", type: "text", hint: "MM/DD/YYYY" });
    expect(validateDecision(text, raw(text.id, "2024-08")).value).toBe("2024-08"); // left for the owner to see
  });
  it("leaves free text that merely mentions no date format alone", () => {
    const f = field({ label: "Notes", type: "text" });
    expect(validateDecision(f, raw(f.id, "2024-08-15")).value).toBe("2024-08-15");
  });
});
