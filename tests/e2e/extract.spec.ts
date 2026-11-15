import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { FieldRecord, JobInfo } from "@job-autofill/shared";
import {
  scoreFixture,
  totals,
  type ActualField,
  type ExpectedFixture,
  type FixtureScore,
} from "../lib/score";
import { bundleExtractor } from "./bundle";
import { FIXTURES_DIR, startFixtureServers } from "./static-server";
import { isGated, listFixtures } from "../lib/fixtures";

/**
 * Accuracy gate (SPEC §16 M2): runs the real extractor in real Chromium over every fixture,
 * including iframes and shadow DOM, and scores it against expected.json.
 */
const all = listFixtures();
const fixtures = all.filter(isGated).map((f) => f.name);
const unreviewed = all.filter((f) => !isGated(f)).map((f) => f.name);

interface FrameScan {
  fields: FieldRecord[];
  unreadableShadowHosts: number;
  job?: JobInfo;
}

let servers: Awaited<ReturnType<typeof startFixtureServers>>;
let bundle: string;

test.beforeAll(async () => {
  servers = await startFixtureServers();
  bundle = await bundleExtractor();
});
test.afterAll(() => servers.close());

/** Runs the extractor in every frame of one fixture, like the content script would. */
async function scanFixture(page: Page, name: string) {
  const expected = JSON.parse(
    readFileSync(join(FIXTURES_DIR, name, "expected.json"), "utf8"),
  ) as ExpectedFixture;
  await page.goto(`${servers.origin}/${name}/index.html`, { waitUntil: "load" });
  for (const f of page.frames()) await f.waitForLoadState("load");

  const actual: ActualField[] = [];
  let job: JobInfo | undefined;
  let unreadable = 0;
  for (const [ordinal, frame] of page.frames().entries()) {
    await frame.addScriptTag({ content: bundle });
    const scan = await frame.evaluate(
      (id) =>
        (globalThis as unknown as { __jobAutofillScan(id: number): FrameScan }).__jobAutofillScan(
          id,
        ),
      ordinal,
    );
    actual.push(...scan.fields.map((f) => ({ ...f, frameOrdinal: ordinal })));
    unreadable += scan.unreadableShadowHosts;
    if (ordinal === 0) job = scan.job;
  }
  return { expected, score: scoreFixture(expected, actual), job, unreadable };
}

for (const name of fixtures) {
  test(`extracts ${name}`, async ({ page }) => {
    const { expected, score, job, unreadable } = await scanFixture(page, name);
    expect(score.missing, "missing fields").toEqual([]);
    expect(score.mismatches, "property mismatches").toEqual([]);
    expect(score.unexpected, "unexpected extra fields").toEqual([]);
    expect(score.absentViolations, "fields that must not be extracted").toEqual([]);
    expect(unreadable).toBe(expected.unreadableShadowHosts ?? 0);
    if (expected.job?.title) expect(job?.title).toBe(expected.job.title);
    if (expected.job?.company) expect(job?.company).toBe(expected.job.company);
    if (expected.job?.descriptionIncludes)
      expect(job?.description).toContain(expected.job.descriptionIncludes);
  });
}

test("real fixtures still awaiting review are excluded from the gate (and listed)", () => {
  if (unreviewed.length > 0) {
    console.log(
      `\n${unreviewed.length} unreviewed real fixture(s) excluded from the gate: ${unreviewed.join(", ")}\n`,
    );
  }
  expect(unreviewed.every((n) => !fixtures.includes(n))).toBe(true);
});

test("label accuracy across the fixture set is at least 95% (SPEC §16 M2)", async ({ page }) => {
  const scores = new Map<string, FixtureScore>();
  for (const name of fixtures) scores.set(name, (await scanFixture(page, name)).score);

  const rows = [...scores].map(
    ([n, s]) =>
      `${n.padEnd(18)} labels ${s.labelMatches}/${s.expected}  full ${s.fullMatches}/${s.expected}  extra ${s.unexpected.length}  absent-violations ${s.absentViolations.length}`,
  );
  const t = totals([...scores.values()]);
  console.log(
    `\n${rows.join("\n")}\nTOTAL ${t.expected} fields in ${fixtures.length} fixtures: label accuracy ${(t.labelAccuracy * 100).toFixed(1)}%, full-field accuracy ${(t.fieldAccuracy * 100).toFixed(1)}%\n`,
  );
  expect(t.labelAccuracy).toBeGreaterThanOrEqual(0.95);
});
