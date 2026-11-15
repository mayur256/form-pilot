import { LlmHttpError } from "../errors";
import type { ChatApi, ChatParams, ChatResponse } from "./client";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** Thin fetch adapter over Groq's OpenAI-compatible endpoint. One request per call, no retries. */
export function createGroqApi(
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  baseUrl: string = GROQ_BASE_URL,
): ChatApi | undefined {
  if (!apiKey) return undefined;
  return {
    async create(params: ChatParams): Promise<ChatResponse> {
      const res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(params),
      });
      if (!res.ok) {
        // The body can echo prompt content; keep only the status and retry hint.
        const retryAfter = Number(res.headers.get("retry-after"));
        throw new LlmHttpError(res.status, Number.isFinite(retryAfter) ? retryAfter : undefined);
      }
      return (await res.json()) as ChatResponse;
    },
  };
}
