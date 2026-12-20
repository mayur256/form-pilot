/**
 *   pnpm batch <urls.txt | url> [url...] [--headless] [--delay 1500]
 *
 * Opens each URL in Chromium with the extension, scans and fills it, then leaves the page open for
 * you to review and submit yourself. Needs the server running and the E2E extension build
 * (built automatically if missing). Never clicks Submit/Apply/Next; pauses on CAPTCHA and login pages.
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runBatch } from "./batch";

const ROOT = resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const skip = new Set<number>();
for (const n of ["delay"]) {
  const i = args.indexOf(`--${n}`);
  if (i >= 0) skip.add(i + 1);
}
const inputs = args.filter((a, i) => !a.startsWith("--") && !skip.has(i));
const urls = inputs.flatMap((a) =>
  existsSync(a)
    ? readFileSync(a, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    : [a],
);
if (urls.length === 0) {
  console.error("usage: pnpm batch <urls.txt | url> [url...] [--headless] [--delay ms]");
  process.exit(2);
}
for (const u of urls) {
  try {
    new URL(u);
  } catch {
    console.error(`Not a URL: ${u}`);
    process.exit(2);
  }
}

const dataDir = resolve(ROOT, process.env.DATA_DIR ?? "apps/server/data");
const tokenFile = join(dataDir, "token");
if (!existsSync(tokenFile)) {
  console.error(`No server token at ${tokenFile}: start the server once (pnpm dev:server).`);
  process.exit(2);
}
const token = readFileSync(tokenFile, "utf8").trim();
const serverUrl = process.env.SERVER_URL ?? "http://127.0.0.1:4317";

const extensionDir = join(ROOT, "apps/extension/.output-e2e/chrome-mv3");
if (!existsSync(join(extensionDir, "manifest.json"))) {
  console.log("Building the extension (E2E variant)…");
  execSync("pnpm --filter @job-autofill/extension build", {
    cwd: ROOT,
    env: { ...process.env, JOB_AUTOFILL_E2E: "1" },
    stdio: "inherit",
  });
}

const profileDir = join(dataDir, "batch-profile");
mkdirSync(profileDir, { recursive: true });
const results = await runBatch({
  urls,
  extensionDir,
  serverUrl,
  token,
  userDataDir: profileDir,
  headless: flag("headless"),
  delayMs: Number(value("delay") ?? 1500),
  closePages: flag("headless"),
  log: console.log,
});
const out = join(dataDir, `batch-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(out, JSON.stringify(results, null, 2));
console.log(`\nSummary written to ${out} (URLs and counts only).`);
if (!flag("headless")) {
  console.log("Pages are left open for you to review and submit. Press Ctrl+C here when done.");
  await new Promise(() => undefined);
}
