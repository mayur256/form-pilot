import type { FieldRecord } from "@job-autofill/shared";

/** What a fixture's expected.json says one field must look like. Unspecified props aren't checked. */
export interface ExpectedField {
  label: string;
  type: FieldRecord["type"];
  /** 0 = top frame, 1.. = child frames in document order. */
  frame?: number;
  required?: boolean;
  options?: string[];
  autocomplete?: string;
  name?: string;
  htmlId?: string;
  section?: string;
  helper?: string;
  hint?: string;
  maxLength?: number;
  currentValue?: string;
}

export interface ExpectedFixture {
  description: string;
  /** "synthetic" until replaced by a real saved page (docs/TASKS.md M2-12). */
  origin: "synthetic" | "real";
  /**
   * Real fixtures only count toward the accuracy gate once a human has checked `fields` against the
   * live page. A draft produced by the extractor itself would otherwise just grade it against itself.
   */
  reviewed?: boolean;
  /** Which part of the mixed set this covers (see tests/lib/fixtures.ts REQUIRED_COVERAGE). */
  category?: string;
  capturedAt?: string;
  /** Free-text note about where the page came from (no personal data). */
  source?: string;
  fields: ExpectedField[];
  /** Labels that must NOT be extracted (hidden, disabled, honeypots…). */
  absent?: string[];
  job?: { title?: string; company?: string; descriptionIncludes?: string };
  /** Expected count of unreadable (closed) shadow hosts in a page-world run. */
  unreadableShadowHosts?: number;
  /** Overrides for runs inside the real extension, which can read closed shadow roots. */
  extension?: { fields: ExpectedField[]; unreadableShadowHosts?: number };
}

export interface ActualField extends FieldRecord {
  /** Frame ordinal: 0 = top, then child frames in order of appearance. */
  frameOrdinal: number;
}

export interface FixtureScore {
  expected: number;
  labelMatches: number;
  /** Matched fields whose every specified property equals the expectation. */
  fullMatches: number;
  missing: string[];
  unexpected: string[];
  absentViolations: string[];
  mismatches: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const keyOf = (f: { label: string; name?: string | undefined; htmlId?: string | undefined }) =>
  norm(f.label) || (f.htmlId ? `#${f.htmlId}` : f.name ? `name:${f.name}` : "");
const sameSet = (a: string[] | undefined, b: string[] | undefined) =>
  JSON.stringify([...(a ?? [])].map(norm).sort()) ===
  JSON.stringify([...(b ?? [])].map(norm).sort());

const SIMPLE_PROPS = [
  "type",
  "required",
  "autocomplete",
  "name",
  "htmlId",
  "section",
  "helper",
  "hint",
  "maxLength",
  "currentValue",
] as const;

export function scoreFixture(expected: ExpectedFixture, actual: ActualField[]): FixtureScore {
  const remaining = [...actual];
  const score: FixtureScore = {
    expected: expected.fields.length,
    labelMatches: 0,
    fullMatches: 0,
    missing: [],
    unexpected: [],
    absentViolations: [],
    mismatches: [],
  };

  for (const e of expected.fields) {
    const idx = remaining.findIndex(
      (a) => a.frameOrdinal === (e.frame ?? 0) && keyOf(a) === keyOf(e),
    );
    if (idx < 0) {
      score.missing.push(keyOf(e) || e.type);
      continue;
    }
    const a = remaining.splice(idx, 1)[0]!;
    score.labelMatches++;
    const diffs: string[] = [];
    for (const p of SIMPLE_PROPS) {
      if (e[p] !== undefined && e[p] !== a[p])
        diffs.push(`${p}: expected ${JSON.stringify(e[p])}, got ${JSON.stringify(a[p])}`);
    }
    if (e.options !== undefined && !sameSet(e.options, a.options))
      diffs.push(
        `options: expected ${JSON.stringify(e.options)}, got ${JSON.stringify(a.options)}`,
      );
    if (diffs.length) score.mismatches.push(`${keyOf(e)}: ${diffs.join("; ")}`);
    else score.fullMatches++;
  }

  const absent = new Set((expected.absent ?? []).map(norm));
  for (const a of remaining) {
    (absent.has(norm(a.label)) ? score.absentViolations : score.unexpected).push(
      keyOf(a) || a.type,
    );
  }
  return score;
}

export interface Totals {
  expected: number;
  labelAccuracy: number;
  fieldAccuracy: number;
  unexpected: number;
  absentViolations: number;
}

export function totals(scores: FixtureScore[]): Totals {
  const sum = (f: (s: FixtureScore) => number) => scores.reduce((n, s) => n + f(s), 0);
  const expected = sum((s) => s.expected);
  return {
    expected,
    labelAccuracy: expected ? sum((s) => s.labelMatches) / expected : 1,
    fieldAccuracy: expected ? sum((s) => s.fullMatches) / expected : 1,
    unexpected: sum((s) => s.unexpected.length),
    absentViolations: sum((s) => s.absentViolations.length),
  };
}
