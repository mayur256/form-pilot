import type { FillDecision } from "@job-autofill/shared";
import { describe, expect, it } from "vitest";
import { EVAL_CASES } from "./cases";
import { matches, scoreCases, type EvalCase } from "./score";

const d = (value: FillDecision["value"], extra: Partial<FillDecision> = {}): FillDecision => ({
  fieldId: "x",
  value,
  confidence: 0.9,
  source: "profile",
  ...extra,
});

describe("eval scoring (no API)", () => {
  it("matches each expectation kind", () => {
    expect(matches("Yes", d("yes"))).toBe(true);
    expect(matches("Yes", d("No"))).toBe(false);
    expect(matches(["A", "B"], d(["b", "a"]))).toBe(true);
    expect(matches(["A", "B"], d(["a"]))).toBe(false);
    expect(matches(true, d(true))).toBe(true);
    expect(matches({ includes: "remote" }, d("Remote, Austin"))).toBe(true);
    expect(matches(null, d(null))).toBe(true);
    expect(matches(null, d("30"))).toBe(false);
    expect(
      matches({ needsWriting: true }, d(null, { source: "generated", note: "needs_writing" })),
    ).toBe(true);
    expect(
      matches(
        { needsWriting: true },
        d(null, { source: "generated", note: "needs_writing: open-ended" }),
      ),
    ).toBe(true);
    expect(matches({ needsWriting: true }, d("An essay"))).toBe(false);
    expect(matches("x", undefined)).toBe(false);
  });

  it("counts answering a must-be-null field as a fabrication, not just a miss", () => {
    const cases: EvalCase[] = [
      { name: "a", field: { label: "A", type: "text", required: false }, expect: "1" },
      { name: "b", field: { label: "B", type: "text", required: false }, expect: null },
      { name: "c", field: { label: "C", type: "text", required: false }, expect: null },
    ];
    const ids = new Map([
      ["a", "1"],
      ["b", "invented"],
      ["c", null],
    ] as const);
    const out = scoreCases(cases, new Map([...ids].map(([k, v]) => [k, d(v)])), (c) => c.name);
    expect(out).toMatchObject({ passed: 2, total: 3, fabrications: 1 });
    expect(out.results[1]).toMatchObject({ pass: false, fabricated: true });
  });

  it("the case set is one LLM chunk and has no real personal data", () => {
    expect(EVAL_CASES.length).toBeLessThanOrEqual(40);
    expect(EVAL_CASES.filter((c) => c.expect === null).length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(EVAL_CASES)).not.toMatch(/mayur|upadhayay|gmail/i);
  });
});
