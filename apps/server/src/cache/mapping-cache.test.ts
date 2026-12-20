import { describe, expect, it } from "vitest";
import type { FieldRecord, MapResponse } from "@job-autofill/shared";
import { defaultSettings } from "@job-autofill/shared";
import { createAnswer, listAnswers, saveProfile, saveSettings, updateAnswer } from "../db/repos";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import type { LlmClient } from "../llm/client";
import { authHeaders, fakeProfile, makeApp } from "../test-helpers";

const json = { ...authHeaders, "content-type": "application/json" };
const field = (id: string, label: string, extra: Partial<FieldRecord> = {}): FieldRecord => ({
  id,
  frameId: 0,
  label,
  type: "text",
  required: false,
  signature: `sig-${label}`,
  ...extra,
});

/** LLM stub that answers every field from the answer bank and counts calls. */
function bankLlm(
  decide: (id: string) => Record<string, unknown>,
): LlmClient & { calls: number; seen: string[] } {
  const llm = {
    calls: 0,
    seen: [] as string[],
    async callTool<T>(req: { user: string }) {
      llm.calls++;
      const ids = [...req.user.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]!);
      llm.seen.push(...ids);
      return {
        data: { decisions: ids.map((id) => ({ fieldId: id, ...decide(id) })) } as unknown as T,
        tokensIn: 100,
        tokensOut: 20,
      };
    },
  };
  return llm;
}
const fromBank = (key: string, value: string, confidence = 0.9) => ({
  value,
  confidence,
  source: "answer_bank",
  sourceRef: key,
});

/** Sets an answer's value, creating the key if the seed does not have it. */
function setAnswer(db: Db, key: string, value: string) {
  const input = {
    key,
    question: key.replace(/_/g, " "),
    aliases: [],
    value,
    kind: "fact" as const,
  };
  const existing = listAnswers(db).find((a) => a.key === key);
  return existing ? updateAnswer(db, existing.id, input)! : createAnswer(db, input);
}

async function setup(llm: LlmClient, useCache = true) {
  const ctx = await makeApp({ llm });
  saveProfile(ctx.db, {
    ...fakeProfile,
    resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
  });
  saveSettings(ctx.db, { ...defaultSettings({ mapping: "m", writing: "w" }), useCache });
  const answer = setAnswer(ctx.db, "notice_period", "30 days");
  const post = (url: string, fields: FieldRecord[]) =>
    ctx.app
      .inject({
        method: "POST",
        url: "/map",
        headers: json,
        payload: { job: { url }, fields },
      })
      .then((r) => r.json<MapResponse>());
  return { ...ctx, answer, post };
}
const cacheRows = (db: Awaited<ReturnType<typeof makeApp>>["db"]) =>
  db.select().from(t.mappingCache).all();
const SITE = "https://careers.acme.test/jobs/1";

describe("mapping cache (M5-02)", () => {
  it("second run of the same form makes no LLM call and spends no tokens", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days"));
    const { post } = await setup(llm);
    const q = field("s1.f0_1", "How soon can you join?");
    const first = await post(SITE, [q]);
    expect(llm.calls).toBe(1);
    expect(first.decisions[0]).toMatchObject({ value: "30 days", source: "answer_bank" });

    const second = await post(SITE, [{ ...q, id: "s2.f0_1" }]);
    expect(llm.calls).toBe(1);
    expect(second.tokensIn + second.tokensOut).toBe(0);
    // M5-06 gate (SPEC §16): the second run uses at least 50% fewer tokens.
    expect(second.tokensIn + second.tokensOut).toBeLessThanOrEqual(
      (first.tokensIn + first.tokensOut) / 2,
    );
    expect(second.decisions[0]).toMatchObject({
      value: "30 days",
      source: "cache",
      sourceRef: "notice_period",
      sensitive: true, // "notice period" key stays sensitive through the cache
    });
    expect(second.decisions[0]!.confidence).toBeLessThanOrEqual(0.95);
  });

  it("stores where the answer came from, never the answer text", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days"));
    const { post, db } = await setup(llm);
    await post(SITE, [field("f0_1", "How soon can you join?")]);
    const rows = cacheRows(db);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(JSON.parse(r.decisionJson)).toEqual({
        source: "answer_bank",
        sourceRef: "notice_period",
        confidence: 0.9,
      });
      expect(r.decisionJson).not.toContain("30 days");
    }
  });

  it("follows later edits to the answer bank, and falls back to the LLM if the answer is gone", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days"));
    const { post, db, answer } = await setup(llm);
    const q = field("f0_1", "How soon can you join?");
    await post(SITE, [q]);

    setAnswer(db, answer.key, "15 days");
    expect((await post(SITE, [q])).decisions[0]).toMatchObject({
      value: "15 days",
      source: "cache",
    });
    expect(llm.calls).toBe(1);

    setAnswer(db, answer.key, "");
    await post(SITE, [q]);
    expect(llm.calls).toBe(2);
  });

  it("never caches generated text or rewritten answers", async () => {
    const llm = bankLlm(
      (id) =>
        id === "g"
          ? { value: "I love this role because…", confidence: 0.9, source: "generated" }
          : fromBank("notice_period", "Yes"), // model rewrote "30 days" into "Yes"
    );
    const { post, db } = await setup(llm);
    await post(SITE, [
      field("g", "Why us?", { type: "textarea" }),
      field("r", "Can you join soon?"),
    ]);
    expect(cacheRows(db)).toEqual([]);
  });

  it("does not cache low-confidence answers", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days", 0.4));
    const { post, db } = await setup(llm);
    await post(SITE, [field("f0_1", "How soon can you join?")]);
    expect(cacheRows(db)).toEqual([]);
  });

  it("shares a non-sensitive mapping across domains, but keeps sensitive ones per domain", async () => {
    const llm = bankLlm((id) =>
      id === "a"
        ? fromBank("notice_period", "30 days")
        : { value: "Remote", confidence: 0.9, source: "answer_bank", sourceRef: "work_mode" },
    );
    const { post, db } = await setup(llm);
    setAnswer(db, "work_mode", "Remote");
    const sensitive = field("a", "What is your notice period?");
    const plain = field("b", "Preferred work mode");
    await post(SITE, [sensitive, plain]);
    expect(
      cacheRows(db)
        .map((r) => `${r.domain}|${r.signature}`)
        .sort(),
    ).toEqual(
      [
        `careers.acme.test|${sensitive.signature}`,
        `careers.acme.test|${plain.signature}`,
        `*|${plain.signature}`,
      ].sort(),
    );

    const other = await post("https://jobs.other.test/x", [sensitive, plain]);
    const byId = (id: string) => other.decisions.find((d) => d.fieldId === id)!;
    expect(byId("b").source).toBe("cache");
    expect(byId("a").source).toBe("answer_bank"); // sensitive: asked again on a new domain
    expect(llm.calls).toBe(2);
  });

  it("is bypassed entirely when settings.useCache is off", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days"));
    const { post, db } = await setup(llm, false);
    const q = field("f0_1", "How soon can you join?");
    await post(SITE, [q]);
    await post(SITE, [q]);
    expect(llm.calls).toBe(2);
    expect(cacheRows(db)).toEqual([]);
  });

  it("counts hits", async () => {
    const llm = bankLlm(() => fromBank("notice_period", "30 days"));
    const { post, db } = await setup(llm);
    const q = field("f0_1", "How soon can you join?");
    await post(SITE, [q]);
    await post(SITE, [q]);
    await post(SITE, [q]);
    const row = cacheRows(db).find((r) => r.domain === "careers.acme.test")!;
    expect(row.hits).toBe(2);
    expect(listAnswers(db).some((a) => a.key === "notice_period")).toBe(true);
  });
});
