import { z } from "zod";

/** The server only ever binds loopback; this is deliberately not configurable. */
export const HOST = "127.0.0.1" as const;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

// Model IDs live here (config) and nowhere else in logic (rule 6).
const EnvSchema = z.object({
  GROQ_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  // Optional; only set for reasoning models (e.g. gpt-oss). Lower = fewer hidden reasoning tokens.
  REASONING_EFFORT: z.preprocess(blankToUndefined, z.enum(["low", "medium", "high"]).optional()),
  MAPPING_MODEL: z.preprocess(blankToUndefined, z.string().default("openai/gpt-oss-20b")),
  WRITING_MODEL: z.preprocess(blankToUndefined, z.string().default("openai/gpt-oss-120b")),
  PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65535).default(4317)),
  DATA_DIR: z.preprocess(blankToUndefined, z.string().default("./data")),
  EXTENSION_ID: z.preprocess(blankToUndefined, z.string().optional()),
  // Optional USD per million tokens, only for the dashboard's cost estimate (DEF-11). 0 = unknown/free.
  TOKEN_PRICE_IN_PER_M: z.preprocess(blankToUndefined, z.coerce.number().min(0).default(0)),
  TOKEN_PRICE_OUT_PER_M: z.preprocess(blankToUndefined, z.coerce.number().min(0).default(0)),
});

export interface Config {
  host: typeof HOST;
  port: number;
  dataDir: string;
  groqApiKey: string | undefined;
  models: { mapping: string; writing: string };
  reasoningEffort: "low" | "medium" | "high" | undefined;
  extensionId: string | undefined;
  pricing: { inPerM: number; outPerM: number };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = EnvSchema.parse(env);
  return {
    host: HOST,
    port: e.PORT,
    dataDir: e.DATA_DIR,
    groqApiKey: e.GROQ_API_KEY,
    models: { mapping: e.MAPPING_MODEL, writing: e.WRITING_MODEL },
    reasoningEffort: e.REASONING_EFFORT,
    extensionId: e.EXTENSION_ID,
    pricing: { inPerM: e.TOKEN_PRICE_IN_PER_M, outPerM: e.TOKEN_PRICE_OUT_PER_M },
  };
}
