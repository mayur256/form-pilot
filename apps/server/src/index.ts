import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { defaultSettings } from "@job-autofill/shared";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { getSettings, seedAnswersIfEmpty } from "./db/repos";
import { createAnthropicApi, createLlmClient } from "./llm/client";
import { loadOrCreateToken } from "./token";

const config = loadConfig();
const db = openDb(config.dataDir);
seedAnswersIfEmpty(db);
const llm = createLlmClient({
  api: createAnthropicApi(config.anthropicApiKey, Anthropic),
  db,
  getCaps: () => getSettings(db, defaultSettings(config.models)),
});
const { token, created } = loadOrCreateToken(config.dataDir);
const app = await buildApp({ config, db, llm, token });

await app.listen({ host: config.host, port: config.port });
if (!config.anthropicApiKey)
  app.log.warn("ANTHROPIC_API_KEY is not set; LLM routes will return 503");
console.log(
  `${created ? "Generated" : "Loaded"} server token (paste into the extension panel):\n${token}`,
);
