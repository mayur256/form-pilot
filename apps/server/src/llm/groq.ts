import { LlmHttpError } from "../errors";
import type { ChatApi, ChatParams, ChatResponse } from "./client";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** Thin fetch adapter over Groq's OpenAI-compatible endpoint. One request per call, no retries. */
export function createGroqApi(
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  baseUrl: string = GROQ_BASE_URL,
  reasoningEffort?: "low" | "medium" | "high",
): ChatApi | undefined {
  if (!apiKey) return undefined;
  return {
    async create(params: ChatParams): Promise<ChatResponse> {
      const res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(
          reasoningEffort ? { ...params, reasoning_effort: reasoningEffort } : params,
        ),
      });
      if (!res.ok) {
        // The body can echo prompt content; keep only the status and retry hint.
        const retryAfter = Number(res.headers.get("retry-after"));
        const body = (await res.json().catch(() => ({}))) as { error?: { code?: unknown } };
        const code = body.error?.code;
        throw new LlmHttpError(
          res.status,
          Number.isFinite(retryAfter) ? retryAfter : undefined,
          typeof code === "string" && /^[a-z0-9_.-]{1,60}$/i.test(code) ? code : undefined,
        );
      }
      return (await res.json()) as ChatResponse;
    },
  };
}
