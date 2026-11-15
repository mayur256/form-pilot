import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openDb } from "../db/client";
import { recordUsage, tokensUsedByApplication, tokensUsedToday } from "../db/repos";
import { CapExceededError, LlmValidationError, MissingApiKeyError } from "../errors";
import { createLlmClient, type ChatApi, type ChatParams, type ChatResponse } from "./client";

const schema = z.object({ n: z.number() });
const tool = { name: "submit_n", description: "d", schema };

type Params = ChatParams;
const reply = (input: unknown, usage = { prompt_tokens: 100, completion_tokens: 20 }) =>
  ({
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            {
              id: "tu_1",
              type: "function",
              function: { name: "submit_n", arguments: JSON.stringify(input) },
            },
          ],
        },
      },
    ],
    usage,
  }) as ChatResponse;

function scripted(responses: ChatResponse[]) {
  const calls: Params[] = [];
  const api: ChatApi = {
    async create(params) {
      calls.push(structuredClone(params));
      const next = responses.shift();
      if (!next) throw new Error("no scripted response left");
      return next;
    },
  };
  return { api, calls };
}

const caps = { maxTokensPerApplication: 1000, maxTokensPerDay: 5000 };
const req = (extra: object = {}) => ({
  purpose: "test",
  model: "model-from-caller",
  system: "sys",
  user: "hi",
  tool,
  maxTokens: 100,
  ...extra,
});

describe("llm client", () => {
  it("returns validated data, forces the tool, and records usage", async () => {
    const db = openDb(":memory:");
    const { api, calls } = scripted([reply({ n: 1 })]);
    const llm = createLlmClient({ api, db, getCaps: () => caps });
    const out = await llm.callTool(req());
    expect(out).toEqual({ data: { n: 1 }, tokensIn: 100, tokensOut: 20 });
    expect(calls[0]?.model).toBe("model-from-caller");
    expect(calls[0]?.tool_choice).toEqual({ type: "function", function: { name: "submit_n" } });
    expect(calls[0]?.tools[0]?.function).toMatchObject({
      name: "submit_n",
      parameters: { type: "object" },
    });
    expect(tokensUsedToday(db)).toBe(120);
  });

  it("retries once with the validation error appended, then succeeds", async () => {
    const db = openDb(":memory:");
    const { api, calls } = scripted([reply({ n: "oops" }), reply({ n: 2 })]);
    const llm = createLlmClient({ api, db, getCaps: () => caps });
    const out = await llm.callTool(req());
    expect(out.data).toEqual({ n: 2 });
    expect(out.tokensIn).toBe(200); // both attempts counted
    const second = calls[1]!.messages;
    expect(second).toHaveLength(4); // system, user, assistant tool call, tool error
    expect(second[3]).toMatchObject({ role: "tool", tool_call_id: "tu_1" });
    expect((second[3] as { content: string }).content).toContain("failed validation");
    expect(tokensUsedToday(db)).toBe(240);
  });

  it("gives up after one retry with a typed error", async () => {
    const db = openDb(":memory:");
    const { api, calls } = scripted([reply({ n: "a" }), reply({ n: "b" })]);
    const llm = createLlmClient({ api, db, getCaps: () => caps });
    await expect(llm.callTool(req())).rejects.toBeInstanceOf(LlmValidationError);
    expect(calls).toHaveLength(2);
  });

  it("fails fast without an API key", async () => {
    const llm = createLlmClient({ api: undefined, db: openDb(":memory:"), getCaps: () => caps });
    await expect(llm.callTool(req())).rejects.toBeInstanceOf(MissingApiKeyError);
  });

  it("refuses calls once the daily cap is reached", async () => {
    const db = openDb(":memory:");
    recordUsage(db, { purpose: "x", model: "m", tokensIn: 3000, tokensOut: 2000 });
    const { api, calls } = scripted([reply({ n: 1 })]);
    const llm = createLlmClient({ api, db, getCaps: () => caps });
    const err = await llm.callTool(req()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CapExceededError);
    expect(err).toMatchObject({ scope: "day", used: 5000, cap: 5000 });
    expect(calls).toHaveLength(0);
  });

  it("enforces the per-application cap only for that application", async () => {
    const db = openDb(":memory:");
    recordUsage(db, { applicationId: 7, purpose: "x", model: "m", tokensIn: 900, tokensOut: 100 });
    const { api } = scripted([reply({ n: 1 }), reply({ n: 1 })]);
    const llm = createLlmClient({ api, db, getCaps: () => caps });
    await expect(llm.callTool(req({ applicationId: 7 }))).rejects.toMatchObject({
      scope: "application",
      used: 1000,
    });
    await expect(llm.callTool(req({ applicationId: 8 }))).resolves.toBeDefined();
    expect(tokensUsedByApplication(db, 8)).toBe(120);
  });

  it("checks the cap before the retry too", async () => {
    const db = openDb(":memory:");
    const { api, calls } = scripted([
      reply({ n: "bad" }, { prompt_tokens: 600, completion_tokens: 0 }),
      reply({ n: 1 }),
    ]);
    const llm = createLlmClient({ api, db, getCaps: () => ({ ...caps, maxTokensPerDay: 500 }) });
    await expect(llm.callTool(req())).rejects.toBeInstanceOf(CapExceededError);
    expect(calls).toHaveLength(1);
  });
});
