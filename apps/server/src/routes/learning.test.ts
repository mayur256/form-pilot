import { describe, expect, it } from "vitest";
import {
  defaultSettings,
  type Answer,
  type FieldRecord,
  type MapResponse,
  type WriteResponse,
} from "@job-autofill/shared";
import {
  upsertCacheEntry,
  listAnswers,
  saveProfile,
  saveSettings,
  updateAnswer,
} from "../db/repos";
import * as t from "../db/schema";
import type { LlmClient, ToolCallRequest } from "../llm/client";
import { authHeaders, fakeProfile, makeApp } from "../test-helpers";
import { slugKey } from "./learning";

const json = { ...authHeaders, "content-type": "application/json" };
const SITE = "https://careers.acme.test/jobs/1";
const field = (label: string, extra: Partial<FieldRecord> = {}): FieldRecord => ({
  id: "s1.f0_1",
  frameId: 0,
  label,
  type: "text",
  required: false,
  signature: `sig-${label}`,
  ...extra,
});

function llmStub(handlers: { map?: () => unknown[]; write?: () => string }) {
  const calls: string[] = [];
  const llm: LlmClient = {
    async callTool<T>(req: ToolCallRequest<T>) {
      calls.push(req.tool.name);
      const ids = [...req.user.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]!);
      if (req.tool.name === "submit_answers")
        return {
          data: { answers: ids.map((id) => ({ fieldId: id, text: handlers.write!() })) } as T,
          tokensIn: 300,
          tokensOut: 80,
        };
      const decisions = handlers.map!().map((d, i) => ({
        fieldId: ids[i] ?? "x",
        ...(d as object),
      }));
      return { data: { decisions } as unknown as T, tokensIn: 100, tokensOut: 10 };
    },
  };
  return { llm, calls };
}

async function setup(llm: LlmClient) {
  const ctx = await makeApp({ llm });
  saveProfile(ctx.db, {
    ...fakeProfile,
    resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
  });
  saveSettings(ctx.db, defaultSettings({ mapping: "m", writing: "w" }));
  const post = async <T>(url: string, payload: object, status = 200) => {
    const res = await ctx.app.inject({ method: "POST", url, headers: json, payload });
    expect(res.statusCode).toBe(status);
    return res.json<T>();
  };
  const answer = (key: string): Answer => listAnswers(ctx.db).find((a) => a.key === key)!;
  return { ...ctx, post, answer };
}
const correction = (o: object = {}) => ({
  url: SITE,
  signature: "sig-1",
  label: "How soon can you join?",
  type: "text",
  oldValue: "60 days",
  newValue: "30 days",
  ...o,
});

describe("slugKey", () => {
  it("makes a safe unique key", () => {
    expect(slugKey("How soon can you join?", () => false)).toBe("how_soon_can_you_join");
    expect(slugKey("???", () => false)).toBe("custom_question");
    expect(slugKey("Notice", (k) => k === "notice")).toBe("notice_2");
    expect(slugKey("a".repeat(80), () => false).length).toBeLessThanOrEqual(40);
  });
});

describe("POST /corrections (M5-01)", () => {
  it("stores the correction, counts it on the application, and drops the contradicted cache entries", async () => {
    const { post, db } = await setup(llmStub({}).llm);
    for (const d of ["careers.acme.test", "*"])
      upsertCacheEntry(
        db,
        d,
        "sig-1",
        JSON.stringify({ source: "answer_bank", sourceRef: "notice_period", confidence: 0.9 }),
      );
    upsertCacheEntry(db, "*", "sig-other", "{}");
    const app = await post<MapResponse>("/map", { job: { url: SITE }, fields: [] });
    const res = await post<{ id: number }>(
      "/corrections",
      correction({ applicationId: app.applicationId }),
    );
    expect(res.id).toBeGreaterThan(0);
    const rows = db.select().from(t.corrections).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      domain: "careers.acme.test",
      signature: "sig-1",
      newValue: "30 days",
    });
    expect(
      db
        .select()
        .from(t.mappingCache)
        .all()
        .map((r) => r.signature),
    ).toEqual(["sig-other"]);
    expect(db.select().from(t.applications).all()[0]!.fieldsCorrected).toBe(1);
  });

  it("suggests updating the answer a value came from, adding the label as an alias", async () => {
    const { post } = await setup(llmStub({}).llm);
    const res = await post<{ suggestion: Record<string, unknown> }>(
      "/corrections",
      correction({ source: "answer_bank", sourceRef: "notice_period" }),
    );
    expect(res.suggestion).toMatchObject({
      kind: "update_answer",
      answerKey: "notice_period",
      value: "30 days",
      alias: "How soon can you join?",
      sensitive: true,
    });
  });

  it("suggests a new answer for an unknown question, with a unique key", async () => {
    const { post } = await setup(llmStub({}).llm);
    const res = await post<{ suggestion: Record<string, unknown> }>(
      "/corrections",
      correction({ label: "Preferred shift", oldValue: null, newValue: "Day" }),
    );
    expect(res.suggestion).toMatchObject({
      kind: "new_answer",
      answerKey: "preferred_shift",
      value: "Day",
      timesCorrected: 1,
      sensitive: false,
    });
  });

  it("learns nothing from written essays, profile facts, long values or no-ops", async () => {
    const { post } = await setup(llmStub({}).llm);
    const none = async (o: object) =>
      expect(
        (await post<{ suggestion?: unknown }>("/corrections", correction(o))).suggestion,
      ).toBeUndefined();
    await none({ source: "generated" });
    await none({ source: "profile", sourceRef: "personal.city" });
    await none({ type: "textarea" });
    await none({ newValue: "x".repeat(401) });
    await none({ newValue: "60 days" });
    await none({ newValue: "  " });
  });

  it("validates the body", async () => {
    const { post } = await setup(llmStub({}).llm);
    await post("/corrections", { url: SITE }, 400);
  });
});

describe("POST /suggestions/accept (M5-03) and corrected answers auto-apply", () => {
  it("accepting an update changes the answer bank, adds the alias, and the next /map needs no LLM", async () => {
    const stub = llmStub({
      map: () => [
        { value: "60 days", confidence: 0.9, source: "answer_bank", sourceRef: "notice_period" },
      ],
    });
    const { post, db, answer } = await setup(stub.llm);
    updateAnswer(db, answer("notice_period").id, {
      key: "notice_period",
      question: "Notice period",
      aliases: [],
      value: "60 days",
      kind: "fact",
    });
    const q = field("How soon can you join?", { signature: "sig-1" });
    const first = await post<MapResponse>("/map", { job: { url: SITE }, fields: [q] });
    expect(first.decisions[0]!.value).toBe("60 days");

    const { suggestion } = await post<{ suggestion: object }>(
      "/corrections",
      correction({ source: "answer_bank", sourceRef: "notice_period", oldValue: "60 days" }),
    );
    // Nothing changes until the owner accepts.
    expect(answer("notice_period").value).toBe("60 days");

    await post("/suggestions/accept", suggestion);
    expect(answer("notice_period")).toMatchObject({
      value: "30 days",
      aliases: ["How soon can you join?"],
    });

    const callsBefore = stub.calls.length;
    const again = await post<MapResponse>("/map", {
      job: { url: SITE },
      fields: [{ ...q, id: "s2.f0_1" }],
    });
    expect(stub.calls.length).toBe(callsBefore);
    expect(again.decisions[0]).toMatchObject({ value: "30 days", source: "cache" });
  });

  it("accepting a new answer creates it and maps the same question on other sites without the LLM", async () => {
    const stub = llmStub({});
    const { post, answer } = await setup(stub.llm);
    const { suggestion } = await post<{ suggestion: object }>(
      "/corrections",
      correction({
        label: "Preferred shift",
        signature: "sig-shift",
        oldValue: null,
        newValue: "Day",
      }),
    );
    const created = await post<Answer>("/suggestions/accept", suggestion);
    expect(created).toMatchObject({ key: "preferred_shift", value: "Day", kind: "fact" });
    expect(answer("preferred_shift").value).toBe("Day");

    const res = await post<MapResponse>("/map", {
      job: { url: "https://jobs.other.test/x" },
      fields: [field("Preferred shift", { signature: "sig-shift" })],
    });
    expect(stub.calls).toEqual([]);
    expect(res.decisions[0]).toMatchObject({ value: "Day", source: "cache" });
  });

  it("sensitive answers are remembered for this domain only", async () => {
    const { post, db } = await setup(llmStub({}).llm);
    const { suggestion } = await post<{ suggestion: object }>(
      "/corrections",
      correction({ source: "answer_bank", sourceRef: "notice_period" }),
    );
    await post("/suggestions/accept", suggestion);
    expect(
      db
        .select()
        .from(t.mappingCache)
        .all()
        .map((r) => r.domain),
    ).toEqual(["careers.acme.test"]);
  });

  it("rejects duplicates, unknown keys and bad bodies", async () => {
    const { post } = await setup(llmStub({}).llm);
    const base = {
      kind: "new_answer",
      answerKey: "notice_period",
      question: "Q",
      value: "v",
      signature: "s",
      domain: "d",
      sensitive: false,
      timesCorrected: 1,
    };
    await post("/suggestions/accept", base, 409);
    await post("/suggestions/accept", { ...base, answerKey: "Bad Key!" }, 400);
    await post(
      "/suggestions/accept",
      { ...base, kind: "update_answer", answerKey: "nope", alias: "" },
      404,
    );
    await post("/suggestions/accept", { kind: "other" }, 400);
  });
});

describe("POST /write (M5-05)", () => {
  const job = { url: SITE, title: "Engineer", company: "Acme", description: "Kafka pipelines" };

  it("regenerates one free-text answer with the writing model, always as a draft", async () => {
    const stub = llmStub({ write: () => "I built Kafka pipelines at Acme Fake Corp." });
    const { post } = await setup(stub.llm);
    const res = await post<WriteResponse>("/write", {
      job,
      field: field("Why us?", { type: "textarea" }),
    });
    expect(stub.calls).toEqual(["submit_answers"]);
    expect(res.model).toBe("w");
    expect(res.applicationId).toBeGreaterThan(0);
    expect(res.tokensIn + res.tokensOut).toBe(380);
    expect(res.decision).toMatchObject({
      fieldId: "s1.f0_1",
      value: "I built Kafka pipelines at Acme Fake Corp.",
      source: "generated",
    });
  });

  it("refuses non-text fields and missing profiles", async () => {
    const stub = llmStub({ write: () => "x" });
    const { post } = await setup(stub.llm);
    await post("/write", { job, field: field("Country", { type: "select", options: ["a"] }) }, 400);
    expect(stub.calls).toEqual([]);
    const bare = await makeApp({ llm: stub.llm });
    const res = await bare.app.inject({
      method: "POST",
      url: "/write",
      headers: json,
      payload: { job, field: field("Why us?", { type: "textarea" }) },
    });
    expect(res.statusCode).toBe(409);
  });
});
