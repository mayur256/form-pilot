import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProfileSchema, defaultSettings, type FieldRecord } from "@job-autofill/shared";
import { CapExceededError } from "../errors";
import type { LlmClient, ToolCallRequest } from "../llm/client";
import { buildFillPlan } from "./pipeline";
import {
  fitToLimits,
  topExperiences,
  unsupportedNumbers,
  wordLimit,
  MAX_WRITTEN_PER_REQUEST,
} from "./writing";

const base = ProfileSchema.parse({
  ...JSON.parse(
    readFileSync(join(__dirname, "../../../../tests/fixtures/profile.fake.json"), "utf8"),
  ),
  resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
});
const exp = (title: string, company: string, startDate: string, highlights: string[]) => ({
  title,
  company,
  startDate,
  endDate: "present" as const,
  highlights,
});
const profile = {
  ...base,
  experience: [
    exp("Senior Software Engineer", "Acme Fake Corp", "2021-03", [
      "Built an internal tool used by 3 teams.",
    ]),
    exp("Data Engineer", "Initech Test", "2016-01", ["Wrote Kafka pipelines and Airflow jobs."]),
    exp("Barista", "Cafe Fictional", "2012-01", ["Served customers."]),
    exp("Frontend Developer", "Hooli Test", "2019-05", ["Built React dashboards in TypeScript."]),
  ],
};
const settings = { ...defaultSettings({ mapping: "map-model", writing: "write-model" }) };

let n = 0;
const field = (o: Partial<FieldRecord> & { label: string }): FieldRecord => ({
  id: `f0_${++n}`,
  frameId: 0,
  type: "textarea",
  required: false,
  signature: `s${n}`,
  ...o,
});

describe("helpers", () => {
  it("wordLimit reads the stated limit but never exceeds the setting", () => {
    expect(wordLimit(field({ label: "Why us? (max 80 words)" }), 150)).toBe(80);
    expect(wordLimit(field({ label: "Why us?", helper: "Up to 500 words" }), 150)).toBe(150);
    expect(wordLimit(field({ label: "Why us?" }), 150)).toBe(150);
  });

  it("fitToLimits cuts at a sentence, then a word, and says when it cut", () => {
    expect(fitToLimits("One two three.", 10)).toEqual({ text: "One two three.", trimmed: false });
    expect(fitToLimits("One two three. Four five six. Seven eight nine.", 6)).toEqual({
      text: "One two three. Four five six.",
      trimmed: true,
    });
    expect(fitToLimits("a b c d e f g h", 3)).toEqual({ text: "a b c", trimmed: true });
    expect(fitToLimits("Alpha beta gamma delta", 10, 11).text.length).toBeLessThanOrEqual(11);
  });

  it("unsupportedNumbers flags only figures absent from the facts", () => {
    const facts = "used by 3 teams, 1,200 users, 2021";
    expect(unsupportedNumbers("I cut costs 40% across 3 teams for 1200 users.", facts)).toEqual([
      "40",
    ]);
    expect(unsupportedNumbers("No figures here.", facts)).toEqual([]);
  });

  it("topExperiences prefers overlap with the job, then recency", () => {
    const top = topExperiences(profile, "Kafka Airflow data pipelines engineer").map(
      (e) => e.company,
    );
    expect(top[0]).toBe("Initech Test");
    expect(top).toHaveLength(3);
    expect(top).not.toContain("Cafe Fictional");
  });
});

type Call = { name: string; req: ToolCallRequest<unknown> };
function scripted(opts: {
  map?: (ids: string[]) => unknown[];
  write?: (ids: string[]) => unknown[] | Error;
}) {
  const calls: Call[] = [];
  const llm: LlmClient = {
    async callTool<T>(req: ToolCallRequest<T>) {
      calls.push({ name: req.tool.name, req: req as ToolCallRequest<unknown> });
      const ids = [...req.user.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]!);
      if (req.tool.name === "submit_fill_plan")
        return {
          data: { decisions: opts.map!(ids) } as unknown as T,
          tokensIn: 100,
          tokensOut: 10,
        };
      const out = opts.write!(ids);
      if (out instanceof Error) throw out;
      return { data: { answers: out } as unknown as T, tokensIn: 500, tokensOut: 120 };
    },
  };
  return { llm, calls };
}
const deferWriting = (id: string) => ({
  fieldId: id,
  value: null,
  confidence: 0.5,
  source: "generated",
  note: "needs_writing",
});
const input = (
  fields: FieldRecord[],
  llm: LlmClient,
  description = "We build Kafka pipelines.",
) => ({
  fields,
  job: { url: "https://x.test/j", title: "Data Engineer", company: "Acme", description },
  profile,
  answers: [],
  settings,
  overwrite: false,
  llm,
  applicationId: 1,
});

describe("writing pass in the pipeline", () => {
  it("drafts deferred essay answers with the writing model, JD and top experiences only", async () => {
    const why = field({ label: "Why do you want to work here? (max 40 words)" });
    const { llm, calls } = scripted({
      map: (ids) => ids.map(deferWriting),
      write: (ids) => [
        {
          fieldId: ids[0],
          text: "I built Kafka pipelines and Airflow jobs at Initech Test. I want to do that at Acme.",
        },
      ],
    });
    const r = await buildFillPlan(input([why], llm));

    expect(calls.map((c) => c.name)).toEqual(["submit_fill_plan", "submit_answers"]);
    const write = calls[1]!.req;
    expect(write.model).toBe("write-model");
    expect(write.purpose).toBe("write");
    expect(write.user).toContain("We build Kafka pipelines.");
    expect(write.user).toContain('"wordLimit":40');
    expect(write.system).toContain("Initech Test");
    expect(write.system).not.toContain("Cafe Fictional"); // only the top 3 experiences
    expect(write.system).not.toContain(base.personal.email); // no contact details to the writer
    expect(calls[0]!.req.model).toBe("map-model");

    expect(r.decisions[0]).toMatchObject({
      value: expect.stringContaining("Kafka"),
      source: "generated",
      confidence: 0.6,
    });
    expect(r.decisions[0]!.note).toMatch(/edit before sending/);
    expect(r.stats.written).toBe(1);
    expect(r.llmCalls).toBe(2);
    expect(r.tokensIn).toBe(600);
  });

  it("makes no writing call when the form has no essay questions", async () => {
    const { llm, calls } = scripted({ map: () => [], write: () => [] });
    await buildFillPlan(input([field({ label: "First name", type: "text" })], llm));
    expect(calls.map((c) => c.name)).toEqual([]);
  });

  it("flags figures the profile does not contain and trims over-long drafts", async () => {
    const q = field({ label: "Tell us about an achievement (max 12 words)" });
    const { llm } = scripted({
      map: (ids) => ids.map(deferWriting),
      write: (ids) => [
        {
          fieldId: ids[0],
          text: "I cut load time by 40% for 3 teams. Then I mentored people and shipped more things over time.",
        },
      ],
    });
    const d = (await buildFillPlan(input([q], llm))).decisions[0]!;
    expect(d.value).toBe("I cut load time by 40% for 3 teams.");
    expect(d.note).toMatch(/shortened/);
    expect(d.note).toMatch(/not in your profile: 40/);
  });

  it("leaves the question for the owner when the writer has nothing honest to say", async () => {
    const q = field({ label: "Describe your Rust experience" });
    const { llm } = scripted({
      map: (ids) => ids.map(deferWriting),
      write: (ids) => [{ fieldId: ids[0], text: "  " }],
    });
    expect((await buildFillPlan(input([q], llm))).decisions[0]).toMatchObject({
      value: null,
      source: "generated",
      note: expect.stringMatching(/^needs_writing: not enough/),
    });
  });

  it("a token cap hit during writing keeps the rest of the plan", async () => {
    const q = field({ label: "Why us?" });
    const name = field({ label: "Nickname", type: "text" });
    const { llm } = scripted({
      map: (ids) =>
        ids.map((id) =>
          id === name.id
            ? { fieldId: id, value: "Jay", confidence: 0.9, source: "profile", sourceRef: "x" }
            : deferWriting(id),
        ),
      write: () => new CapExceededError("application", 31000, 30000),
    });
    const r = await buildFillPlan(input([name, q], llm));
    expect(r.decisions[0]).toMatchObject({ value: "Jay" });
    expect(r.decisions[1]).toMatchObject({
      value: null,
      source: "generated",
      note: "needs_writing: token cap reached",
    });
  });

  it(`writes at most ${MAX_WRITTEN_PER_REQUEST} answers per request`, async () => {
    const qs = Array.from({ length: MAX_WRITTEN_PER_REQUEST + 2 }, (_, i) =>
      field({ label: `Essay question ${i}` }),
    );
    const { llm, calls } = scripted({
      map: (ids) => ids.map(deferWriting),
      write: (ids) => ids.map((id) => ({ fieldId: id, text: "A short honest answer." })),
    });
    const r = await buildFillPlan(input(qs, llm));
    expect(calls[1]!.req.user.match(/"id":/g)).toHaveLength(MAX_WRITTEN_PER_REQUEST);
    expect(r.decisions.filter((d) => d.value !== null)).toHaveLength(MAX_WRITTEN_PER_REQUEST);
    expect(r.decisions.at(-1)).toMatchObject({ value: null, note: "needs_writing" });
  });

  it("does not write into non-text fields", async () => {
    const sel = field({ label: "Why us?", type: "select", options: ["a", "b"] });
    const { llm, calls } = scripted({ map: (ids) => ids.map(deferWriting), write: () => [] });
    await buildFillPlan(input([sel], llm));
    expect(calls.map((c) => c.name)).toEqual(["submit_fill_plan"]);
  });
});
