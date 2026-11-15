import { describe, expect, it } from "vitest";
import { LlmHttpError } from "../errors";
import { createGroqApi } from "./groq";

const params = {
  model: "m",
  messages: [],
  tools: [],
  tool_choice: { type: "function" as const, function: { name: "t" } },
  max_tokens: 10,
};

describe("groq adapter", () => {
  it("is undefined without a key", () => {
    expect(createGroqApi(undefined)).toBeUndefined();
  });

  it("posts once to chat/completions with the bearer key", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ choices: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await createGroqApi("k", f, "https://x/v1")!.create(params);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://x/v1/chat/completions");
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });

  it("surfaces 429 with retry-after, once, and never echoes the body", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return new Response("secret prompt echo", { status: 429, headers: { "retry-after": "7" } });
    }) as unknown as typeof fetch;
    const err = await createGroqApi("k", f)!
      .create(params)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmHttpError);
    expect(err).toMatchObject({ status: 429, retryAfterSeconds: 7 });
    expect((err as Error).message).not.toContain("secret");
    expect(calls).toBe(1);
  });
});

describe("groq adapter error codes", () => {
  it("keeps only a short provider code, never free text", async () => {
    const f = (async () =>
      new Response(
        JSON.stringify({ error: { code: "model_not_found", message: "secret prompt echo" } }),
        { status: 404 },
      )) as unknown as typeof fetch;
    const err = await createGroqApi("k", f)!
      .create(params)
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 404, providerCode: "model_not_found" });
    expect(JSON.stringify(err)).not.toContain("secret");
  });
});

describe("groq adapter reasoning effort", () => {
  it("sends reasoning_effort only when configured", async () => {
    const bodies: Record<string, unknown>[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ choices: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await createGroqApi("k", f)!.create(params);
    await createGroqApi("k", f, "https://x/v1", "low")!.create(params);
    expect(bodies[0]).not.toHaveProperty("reasoning_effort");
    expect(bodies[1]).toMatchObject({ reasoning_effort: "low" });
  });
});
