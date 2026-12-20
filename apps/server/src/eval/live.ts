import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProfileSchema, defaultSettings, type FieldRecord } from "@job-autofill/shared";
import { dbMappingCache } from "../cache/mapping-cache";
import { loadConfig } from "../config";
import { openDb } from "../db/client";
import { createLlmClient } from "../llm/client";
import { createGroqApi } from "../llm/groq";
import { buildFillPlan } from "../map/pipeline";
import { unsupportedNumbers, writeAnswers } from "../map/writing";
import { EVAL_ANSWERS, EVAL_CASES } from "./cases";

/**
 * `pnpm eval:live`: two small real-model checks with the fake person, under one hard token budget
 * (default 12k, DEF-03). (1) the writing pass on two essay questions; (2) the M5-06 gate: run the
 * same mapped form twice with the cache and compare tokens. Not in CI.
 */
const budget = Number(
  process.argv.find((a) => a.startsWith("--max-tokens="))?.split("=")[1] ?? 12000,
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
const job = {
  url: "https://careers.example.test/jobs/7",
  title: "Senior Backend Engineer",
  company: "Evalco",
  description:
    "Evalco builds a payments platform. You will design TypeScript services on PostgreSQL, own reliability, mentor engineers and work with product teams. Experience with React is a plus.",
};

// 1) Writing pass -------------------------------------------------------------
const essays: FieldRecord[] = [
  "Why do you want to work here? (max 60 words)",
  "Describe a project you are proud of.",
].map((label, i) => ({
  id: `w${i}`,
  frameId: 0,
  label,
  type: "textarea",
  required: true,
  signature: `w${i}`,
}));
console.log(`writing model ${settings.writingModel} · budget ${budget}`);
const w = await writeAnswers({
  fields: essays,
  job,
  profile,
  answers: EVAL_ANSWERS,
  settings,
  llm,
  applicationId: 1,
});
const facts = JSON.stringify([profile, job, EVAL_ANSWERS]);
for (const f of essays) {
  const d = w.decisions.get(f.id);
  const text = typeof d?.value === "string" ? d.value : "";
  console.log(`\n# ${f.label}\n${text || "(empty)"}`);
  console.log(
    `  words=${text ? text.split(/\s+/).length : 0} unsupportedNumbers=${JSON.stringify(unsupportedNumbers(text, facts))} note=${d?.note}`,
  );
}
console.log(`writing tokens: ${w.tokensIn + w.tokensOut} (in ${w.tokensIn}, out ${w.tokensOut})`);

// 2) Cache gate (M5-06) -------------------------------------------------------
const fields: FieldRecord[] = EVAL_CASES.slice(0, 8).map((c, i) => ({
  ...c.field,
  id: `r1_${i}`,
  frameId: 0,
  signature: `live${i}`,
}));
const cache = dbMappingCache(db, "careers.example.test");
const run = (prefix: string) =>
  buildFillPlan({
    fields: fields.map((f, i) => ({ ...f, id: `${prefix}_${i}` })),
    job,
    profile,
    answers: EVAL_ANSWERS,
    settings,
    overwrite: false,
    llm,
    applicationId: 1,
    cache,
  });
const first = await run("r1");
const second = await run("r2");
for (const [i, d] of second.decisions.entries())
  console.log(
    `  ${d.source.padEnd(11)} ${String(d.sourceRef ?? "-").padEnd(24)} ${fields[i]!.label}`,
  );
const t1 = first.tokensIn + first.tokensOut;
const t2 = second.tokensIn + second.tokensOut;
console.log(
  `\ncache gate: run 1 ${t1} tokens (${first.llmCalls} call(s), llm ${first.stats.llm}, cache ${first.stats.cache}); run 2 ${t2} tokens (${second.llmCalls} call(s), llm ${second.stats.llm}, cache ${second.stats.cache})`,
);
const same = first.decisions.every(
  (d, i) => JSON.stringify(d.value) === JSON.stringify(second.decisions[i]!.value),
);
console.log(`same values on both runs: ${same}`);
console.log(`reduction: ${t1 > 0 ? Math.round((1 - t2 / t1) * 100) : 0}%`);
process.exit(t1 > 0 && t2 <= t1 / 2 && same ? 0 : 1);
