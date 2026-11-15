import { describe, expect, it } from "vitest";
import type { FieldRecord, MapResponse } from "@job-autofill/shared";
import type { LlmClient } from "../llm/client";
import { openDb } from "../db/client";
import { saveProfile, saveSettings } from "../db/repos";
import { createLlmClient, type ChatApi, type ChatResponse } from "../llm/client";
import { authHeaders, fakeProfile, makeApp } from "../test-helpers";
import { defaultSettings } from "@job-autofill/shared";

const json = { ...authHeaders, "content-type": "application/json" };
const f = (id: string, label: string, extra: Partial<FieldRecord> = {}): FieldRecord => ({
  id,
  frameId: 0,
  label,
  type: "text",
  required: false,
  signature: id,
  ...extra,
});
const job = { url: "https://careers.example.com/jobs/1", title: "Engineer" };
const seed = (db: ReturnType<typeof openDb>) =>
  saveProfile(db, {
    ...fakeProfile,
    resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
  });
const post = (app: Awaited<ReturnType<typeof makeApp>>["app"], payload: object) =>
  app.inject({ method: "POST", url: "/map", headers: json, payload });

describe("POST /map", () => {
  it("requires a profile", async () => {
    const { app } = await makeApp();
    const res = await post(app, { job, fields: [f("f0_1", "First name")] });
    expect(res.statusCode).toBe(409);
  });

  it("validates the body", async () => {
    const { app } = await makeApp();
    expect((await post(app, { job })).statusCode).toBe(400);
  });

  it("returns a plan with an application id and spends zero tokens on rule-only forms", async () => {
    const { app, db } = await makeApp();
    seed(db);
    const res = await post(app, {
      job,
      fields: [f("f0_1", "First name"), f("f0_2", "Email", { type: "email" })],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<MapResponse>();
    expect(body.decisions.map((d) => d.value)).toEqual(["Jane", "jane.example@example.com"]);
    expect(body.tokensIn + body.tokensOut).toBe(0);
    expect(body.applicationId).toBeGreaterThan(0);
  });

  it("enforces the per-application cap with a typed 429 and makes no provider call", async () => {
    const db = openDb(":memory:");
    seed(db);
    saveSettings(db, {
      ...defaultSettings({ mapping: "m", writing: "w" }),
      maxTokensPerApplication: 500,
    });
    let calls = 0;
    const reply = (): ChatResponse => ({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "t",
                type: "function",
                function: {
                  name: "submit_fill_plan",
                  arguments: JSON.stringify({ decisions: [] }),
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 600, completion_tokens: 0 },
    });
    const api: ChatApi = {
      async create() {
        calls++;
        return reply();
      },
    };
    const llm: LlmClient = createLlmClient({
      api,
      db,
      getCaps: () => ({ maxTokensPerApplication: 500, maxTokensPerDay: 10_000 }),
    });
    const { app } = await makeApp({ db, llm });
    const fields = [f("f0_1", "Favourite colour")];
    const first = await post(app, { job, fields });
    expect(first.statusCode).toBe(200);
    const { applicationId } = first.json<MapResponse>();
    expect(calls).toBe(1);

    const second = await post(app, { job, fields, applicationId });
    expect(second.statusCode).toBe(429);
    expect(second.json()).toMatchObject({ error: "cap_exceeded", scope: "application" });
    expect(calls).toBe(1);

    // A different application is unaffected by that application's cap.
    expect((await post(app, { job, fields })).statusCode).toBe(200);
  });

  it("flags sensitive answers and keeps option answers exact end to end", async () => {
    const db = openDb(":memory:");
    seed(db);
    const llm: LlmClient = {
      async callTool<T>() {
        return {
          data: {
            decisions: [
              {
                fieldId: "f0_1",
                value: "yes",
                confidence: 0.99,
                source: "answer_bank",
                sourceRef: "work_authorization",
              },
            ],
          } as unknown as T,
          tokensIn: 50,
          tokensOut: 5,
        };
      },
    };
    const { app } = await makeApp({ db, llm });
    const res = await post(app, {
      job,
      fields: [
        f("f0_1", "Are you authorized to work here?", {
          type: "radio",
          options: ["Yes", "No"],
          required: true,
        }),
      ],
    });
    expect(res.json<MapResponse>().decisions[0]).toMatchObject({
      value: "Yes",
      sensitive: true,
      confidence: 0.99,
    });
  });

  it("404s an unknown application id", async () => {
    const { app, db } = await makeApp();
    seed(db);
    const res = await post(app, { job, fields: [f("f0_1", "First name")], applicationId: 999 });
    expect(res.statusCode).toBe(404);
  });
});
