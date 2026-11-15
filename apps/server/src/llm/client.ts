import { z } from "zod";
import type { Db } from "../db/client";
import { recordUsage, tokensUsedByApplication, tokensUsedToday } from "../db/repos";
import { CapExceededError, LlmValidationError, MissingApiKeyError } from "../errors";

/** OpenAI-style chat-completions shapes: the subset we use (Groq speaks this natively). */
export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatParams {
  model: string;
  messages: ChatMessage[];
  tools: {
    type: "function";
    function: { name: string; description: string; parameters: object };
  }[];
  tool_choice: { type: "function"; function: { name: string } };
  max_tokens: number;
  temperature?: number;
}

export interface ChatResponse {
  choices: { message: { content: string | null; tool_calls?: ChatToolCall[] } }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/** Injectable so tests never hit the network. */
export interface ChatApi {
  create(params: ChatParams): Promise<ChatResponse>;
}

export interface Caps {
  maxTokensPerApplication: number;
  maxTokensPerDay: number;
}

export interface ToolCallRequest<T> {
  purpose: string;
  /** Model ID supplied by the caller from settings/config (rule 6). */
  model: string;
  system: string;
  /** Plain text only: compact FieldRecords or extracted resume text, never raw HTML (rule 4). */
  user: string;
  tool: { name: string; description: string; schema: z.ZodType<T> };
  maxTokens: number;
  temperature?: number;
  applicationId?: number;
}

export interface ToolCallResult<T> {
  data: T;
  tokensIn: number;
  tokensOut: number;
}

export interface LlmClient {
  callTool<T>(req: ToolCallRequest<T>): Promise<ToolCallResult<T>>;
}

export interface LlmClientDeps {
  /** Undefined when no API key is configured; calls then fail with MissingApiKeyError. */
  api: ChatApi | undefined;
  db: Db;
  getCaps: () => Caps;
}

function toParameters(schema: z.ZodType): object {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { io: "input" }) as Record<
    string,
    unknown
  >;
  return json;
}

function parseArgs(raw: string | undefined): unknown {
  try {
    return raw === undefined ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * Structured output via forced tool calling. Validates with zod and retries once with the error
 * appended (CLAUDE.md). Enforces the hard token caps before every API call (SPEC §7.6).
 * Provider errors (including 429) are never retried: every call spends scarce quota.
 */
export function createLlmClient({ api, db, getCaps }: LlmClientDeps): LlmClient {
  function assertWithinCaps(applicationId: number | undefined): void {
    const caps = getCaps();
    const day = tokensUsedToday(db);
    if (day >= caps.maxTokensPerDay) throw new CapExceededError("day", day, caps.maxTokensPerDay);
    if (applicationId !== undefined) {
      const used = tokensUsedByApplication(db, applicationId);
      if (used >= caps.maxTokensPerApplication) {
        throw new CapExceededError("application", used, caps.maxTokensPerApplication);
      }
    }
  }

  return {
    async callTool<T>(req: ToolCallRequest<T>): Promise<ToolCallResult<T>> {
      if (!api) throw new MissingApiKeyError();
      const tools: ChatParams["tools"] = [
        {
          type: "function",
          function: {
            name: req.tool.name,
            description: req.tool.description,
            parameters: toParameters(req.tool.schema),
          },
        },
      ];
      const messages: ChatMessage[] = [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ];
      let tokensIn = 0;
      let tokensOut = 0;
      let lastError = "";

      for (let attempt = 0; attempt < 2; attempt++) {
        assertWithinCaps(req.applicationId);
        const res = await api.create({
          model: req.model,
          messages,
          tools,
          tool_choice: { type: "function", function: { name: req.tool.name } },
          max_tokens: req.maxTokens,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        });
        const used = {
          tokensIn: res.usage?.prompt_tokens ?? 0,
          tokensOut: res.usage?.completion_tokens ?? 0,
        };
        tokensIn += used.tokensIn;
        tokensOut += used.tokensOut;
        recordUsage(db, {
          applicationId: req.applicationId,
          purpose: req.purpose,
          model: req.model,
          ...used,
        });

        const message = res.choices[0]?.message;
        const call = message?.tool_calls?.find((c) => c.function.name === req.tool.name);
        const parsed = req.tool.schema.safeParse(parseArgs(call?.function.arguments));
        if (call && parsed.success) return { data: parsed.data, tokensIn, tokensOut };

        lastError = call
          ? parsed.success
            ? "Arguments were not valid JSON."
            : z.prettifyError(parsed.error as z.ZodError)
          : "No tool call was returned.";
        if (!call) break;
        messages.push(
          { role: "assistant", content: message?.content ?? null, tool_calls: [call] },
          {
            role: "tool",
            tool_call_id: call.id,
            content: `Your output failed validation. Fix these problems and call the tool again:\n${lastError}`,
          },
        );
      }
      throw new LlmValidationError(`LLM output failed validation for ${req.purpose}: ${lastError}`);
    },
  };
}
