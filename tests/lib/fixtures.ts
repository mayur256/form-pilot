import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ExpectedFixture } from "./score";

export const FIXTURES_DIR = join(import.meta.dirname, "../fixtures");
export const PRIVATE_DIR = join(FIXTURES_DIR, "private");

export interface FixtureEntry {
  /** Path relative to tests/fixtures, e.g. `plain-html` or `private/linkedin-easy-apply`. */
  name: string;
  dir: string;
  isPrivate: boolean;
  expected: ExpectedFixture;
}

function readDir(base: string, prefix: string, isPrivate: boolean): FixtureEntry[] {
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "private")
    .filter((d) => existsSync(join(base, d.name, "expected.json")))
    .map((d) => ({
      name: `${prefix}${d.name}`,
      dir: join(base, d.name),
      isPrivate,
      expected: JSON.parse(
        readFileSync(join(base, d.name, "expected.json"), "utf8"),
      ) as ExpectedFixture,
    }));
}

/** Committed fixtures plus any local-only `private/` ones (LinkedIn/Naukri, D-016). */
export function listFixtures(): FixtureEntry[] {
  return [...readDir(FIXTURES_DIR, "", false), ...readDir(PRIVATE_DIR, "private/", true)];
}

/** Synthetic fixtures are hand-verified; real ones count only once marked `reviewed`. */
export const isGated = (f: FixtureEntry): boolean =>
  f.expected.origin === "synthetic" || f.expected.reviewed === true;

/** The mixed real set the gates are meant to run on (REQUIREMENTS §6, D-004). */
export const REQUIRED_COVERAGE: { category: string; min: number; label: string }[] = [
  { category: "custom-careers", min: 2, label: "custom company careers pages" },
  { category: "embedded-ats", min: 1, label: "embedded Greenhouse / Lever iframe" },
  { category: "workday", min: 1, label: "Workday flow" },
  { category: "naukri", min: 1, label: "Naukri" },
  { category: "linkedin", min: 1, label: "LinkedIn Easy Apply" },
  { category: "plain", min: 2, label: "plain HTML forms" },
];
export const REAL_SET_SIZE = { min: 10, max: 15 };

export function coverage(entries: FixtureEntry[]) {
  const real = entries.filter((f) => f.expected.origin === "real");
  const reviewed = real.filter(isGated);
  const rows = REQUIRED_COVERAGE.map((r) => ({
    ...r,
    have: reviewed.filter((f) => f.expected.category === r.category).length,
  }));
  return {
    real: real.length,
    reviewed: reviewed.length,
    unreviewed: real.length - reviewed.length,
    rows,
    complete: reviewed.length >= REAL_SET_SIZE.min && rows.every((r) => r.have >= r.min),
  };
}
