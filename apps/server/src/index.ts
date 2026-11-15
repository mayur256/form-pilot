import "dotenv/config";
import { defaultSettings } from "@job-autofill/shared";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { getSettings, seedAnswersIfEmpty } from "./db/repos";
import { createLlmClient } from "./llm/client";
import { createGroqApi } from "./llm/groq";
import { loadOrCreateToken } from "./token";

const config = loadConfig();
const db = openDb(config.dataDir);
seedAnswersIfEmpty(db);
const llm = createLlmClient({
  api: createGroqApi(config.groqApiKey, undefined, undefined, config.reasoningEffort),
  db,
  getCaps: () => getSettings(db, defaultSettings(config.models)),
});
const { token, created } = loadOrCreateToken(config.dataDir);
const app = await buildApp({ config, db, llm, token });

await app.listen({ host: config.host, port: config.port });
if (!config.groqApiKey) app.log.warn("GROQ_API_KEY is not set; LLM routes will return 503");
console.log(
  `${created ? "Generated" : "Loaded"} server token (paste into the extension panel):\n${token}`,
);
