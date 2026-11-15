import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProfileSchema, defaultSettings, type FieldRecord } from "@job-autofill/shared";
import { loadConfig } from "../config";
import { openDb } from "../db/client";
import { createLlmClient } from "../llm/client";
import { createGroqApi } from "../llm/groq";
import { buildFillPlan } from "../map/pipeline";
import { EVAL_ANSWERS, EVAL_CASES } from "./cases";
import { scoreCases } from "./score";

/**
 * `pnpm eval`: runs the real mapping pipeline against the real model on a fixed fake-person case
 * set. Hits the API (not in CI). One chunk = one call, and a hard token budget aborts further calls.
 * Gate (SPEC §16 M3): ≥ 90% correct and zero fabrications.
 */
const budget = Number(
  process.argv.find((a) => a.startsWith("--max-tokens="))?.split("=")[1] ?? 8000,
);
const config = loadConfig();
if (!config.groqApiKey) {
  console.error("GROQ_API_KEY is not set in apps/server/.env; nothing was called.");
  process.exit(2);
}

const settings = defaultSettings(config.models);
const profile = ProfileSchema.parse({
  ...JSON.parse(
    readFileSync(join(import.meta.dirname, "../../../../tests/fixtures/profile.fake.json"), "utf8"),
  ),
  resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
});
const db = openDb(":memory:");
const llm = createLlmClient({
  api: createGroqApi(config.groqApiKey, undefined, undefined, config.reasoningEffort),
  db,
  getCaps: () => ({ maxTokensPerApplication: budget, maxTokensPerDay: budget }),
});

const fields: FieldRecord[] = EVAL_CASES.map((c, i) => ({
  ...c.field,
  id: `f0_${i + 1}`,
  frameId: 0,
  signature: `eval${i}`,
}));
const idOf = (c: (typeof EVAL_CASES)[number]) => `f0_${EVAL_CASES.indexOf(c) + 1}`;

console.log(`model ${settings.mappingModel} · ${fields.length} fields · token budget ${budget}`);
const plan = await buildFillPlan({
  fields,
  job: { url: "https://eval.example/jobs/1", title: "Software Engineer", company: "Evalco" },
  profile,
  answers: EVAL_ANSWERS,
  settings,
  overwrite: false,
  llm,
  applicationId: 1,
});

const score = scoreCases(EVAL_CASES, new Map(plan.decisions.map((d) => [d.fieldId, d])), idOf);
for (const r of score.results) {
  console.log(
    `${r.pass ? "PASS" : r.fabricated ? "FAB " : "FAIL"}  ${r.name}  →  ${JSON.stringify(r.got)}`,
  );
}
console.log(
  `\n${score.passed}/${score.total} correct (${(score.accuracy * 100).toFixed(0)}%), ${score.fabrications} fabrication(s), ${plan.tokensIn + plan.tokensOut} tokens in ${plan.llmCalls} call(s)`,
);
process.exit(score.accuracy >= 0.9 && score.fabrications === 0 ? 0 : 1);
