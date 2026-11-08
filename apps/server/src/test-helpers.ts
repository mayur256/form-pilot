import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProfileContentSchema, type ProfileContent } from "@job-autofill/shared";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import { openDb, type Db } from "./db/client";
import { seedAnswersIfEmpty } from "./db/repos";
import type { LlmClient } from "./llm/client";

export const TOKEN = "test-token";
export const HOST_HEADER = "127.0.0.1:4317";
const FIXTURES = join(import.meta.dirname, "../../../tests/fixtures");

export const fakeProfile: ProfileContent = ProfileContentSchema.parse(
  JSON.parse(readFileSync(join(FIXTURES, "profile.fake.json"), "utf8")),
);
export const fakeResumePdf = readFileSync(join(FIXTURES, "resume.fake.pdf"));

export const authHeaders = { host: HOST_HEADER, "x-autofill-token": TOKEN };

/** LLM stub that returns `profile` for every call (no network). */
export function stubLlm(profile: ProfileContent = fakeProfile): LlmClient {
  return {
    async callTool<T>() {
      return { data: profile as unknown as T, tokensIn: 10, tokensOut: 5 };
    },
  };
}

export function tempDataDir(): string {
  return mkdtempSync(join(tmpdir(), "autofill-test-"));
}

export async function makeApp(opts: { dataDir?: string; llm?: LlmClient; db?: Db } = {}) {
  const dataDir = opts.dataDir ?? tempDataDir();
  const config = loadConfig({ DATA_DIR: dataDir });
  const db = opts.db ?? openDb(dataDir);
  seedAnswersIfEmpty(db);
  const app = await buildApp({
    config,
    db,
    llm: opts.llm ?? stubLlm(),
    token: TOKEN,
    logger: false,
  });
  return { app, db, dataDir, config };
}

export function multipartPdf(bytes: Buffer, filename = "resume.pdf", type = "application/pdf") {
  const boundary = "----autofilltest";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`;
  const payload = Buffer.concat([Buffer.from(head), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return {
    payload,
    headers: { ...authHeaders, "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}
