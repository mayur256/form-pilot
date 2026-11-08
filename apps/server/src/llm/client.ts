import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Db } from "../db/client";
import { recordUsage, tokensUsedByApplication, tokensUsedToday } from "../db/repos";
import { CapExceededError, LlmValidationError, MissingApiKeyError } from "../errors";

/** The slice of the Anthropic SDK we use; injectable so tests never hit the network. */
export interface MessagesApi {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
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
  content: Anthropic.ContentBlockParam[];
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
  api: MessagesApi | undefined;
  db: Db;
  getCaps: () => Caps;
}

function toInputSchema(schema: z.ZodType): Anthropic.Tool.InputSchema {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { io: "input" }) as Record<
    string,
    unknown
  >;
  return json as unknown as Anthropic.Tool.InputSchema;
}

/**
 * Structured output via forced tool use. Validates with zod and retries once with the error
 * appended (CLAUDE.md). Enforces the hard token caps before every API call (SPEC §7.6).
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
      const tool: Anthropic.Tool = {
        name: req.tool.name,
        description: req.tool.description,
        input_schema: toInputSchema(req.tool.schema),
      };
      const messages: Anthropic.MessageParam[] = [{ role: "user", content: req.content }];
      let tokensIn = 0;
      let tokensOut = 0;
      let lastError = "";

      for (let attempt = 0; attempt < 2; attempt++) {
        assertWithinCaps(req.applicationId);
        const res = await api.create({
          model: req.model,
          max_tokens: req.maxTokens,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          system: req.system,
          messages,
          tools: [tool],
          tool_choice: { type: "tool", name: req.tool.name },
        });
        tokensIn += res.usage.input_tokens;
        tokensOut += res.usage.output_tokens;
        recordUsage(db, {
          applicationId: req.applicationId,
          purpose: req.purpose,
          model: req.model,
          tokensIn: res.usage.input_tokens,
          tokensOut: res.usage.output_tokens,
        });

        const block = res.content.find(
          (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === req.tool.name,
        );
        const parsed = req.tool.schema.safeParse(block?.input);
        if (block && parsed.success) return { data: parsed.data, tokensIn, tokensOut };

        lastError = block
          ? z.prettifyError(parsed.error as z.ZodError)
          : "No tool call was returned.";
        if (!block) break;
        messages.push(
          { role: "assistant", content: res.content },
          {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: block.id,
                is_error: true,
                content: `Your output failed validation. Fix these problems and call the tool again:\n${lastError}`,
              },
            ],
          },
        );
      }
      throw new LlmValidationError(`LLM output failed validation for ${req.purpose}: ${lastError}`);
    },
  };
}

export function createAnthropicApi(
  apiKey: string | undefined,
  SdkCtor: typeof Anthropic,
): MessagesApi | undefined {
  return apiKey ? new SdkCtor({ apiKey }).messages : undefined;
}
