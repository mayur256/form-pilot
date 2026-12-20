import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { findLeaks } from "../../scripts/fixtures/scrub";
import { FIXTURES_DIR, REQUIRED_COVERAGE, listFixtures } from "../lib/fixtures";

/**
 * Rule 5 for fixtures: nothing under tests/fixtures (except the gitignored `private/` folder) may
 * contain a real-looking email or phone number, executable script from a saved page, or be huge.
 * Real identifiers can't be listed here (they'd be PII in the repo); `pnpm fixtures:intake` checks
 * them at scrub time against the owner's stored profile.
 */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === "private" ? [] : walk(p);
    return [p];
  });
}

const files = walk(FIXTURES_DIR).filter((f) =>
  [".html", ".json", ".htm", ".css"].includes(extname(f)),
);

describe("committed fixtures contain no personal data (rule 5)", () => {
  it("scans something", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  for (const f of files) {
    const rel = relative(FIXTURES_DIR, f);
    it(`${rel}: no real-looking emails or phone numbers`, () => {
      expect(findLeaks(readFileSync(f, "utf8"), undefined)).toEqual([]);
    });
  }

  it("keeps every committed fixture under 2 MB", () => {
    for (const f of walk(FIXTURES_DIR)) expect(statSync(f).size, f).toBeLessThan(2_000_000);
  });

  it("real saved pages carry no scripts, network references or form actions", () => {
    const real = listFixtures().filter((x) => x.expected.origin === "real" && !x.isPrivate);
    for (const fx of real) {
      for (const f of walk(fx.dir).filter((p) => extname(p) === ".html")) {
        const html = readFileSync(f, "utf8");
        expect(html, f).not.toMatch(/<script|\son[a-z]+\s*=|\ssrc=["']https?:|href=["']https?:/i);
      }
    }
  });

  it("real fixtures declare a known category and a reviewed flag", () => {
    const cats = new Set([...REQUIRED_COVERAGE.map((c) => c.category), "other"]);
    for (const fx of listFixtures().filter((x) => x.expected.origin === "real")) {
      expect(cats.has(fx.expected.category ?? ""), fx.name).toBe(true);
      expect(typeof fx.expected.reviewed, fx.name).toBe("boolean");
    }
  });
});
