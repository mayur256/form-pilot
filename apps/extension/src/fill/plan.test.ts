import type { FieldRecord, FillDecision } from "@job-autofill/shared";
import { describe, expect, it } from "vitest";
import { buildRows, classify, countRows, toFillItem } from "./plan";

const field = (o: Partial<FieldRecord> = {}): FieldRecord => ({
  id: "f0_1",
  frameId: 2,
  label: "X",
  type: "text",
  required: false,
  signature: "s",
  ...o,
});
const dec = (o: Partial<FillDecision> = {}): FillDecision => ({
  fieldId: "f0_1",
  value: "v",
  confidence: 0.9,
  source: "profile",
  ...o,
});

describe("classify", () => {
  it("green only when confident and not sensitive", () => {
    expect(classify(field(), dec(), 0.7)).toMatchObject({ state: "auto", color: "green" });
    expect(classify(field(), dec({ confidence: 0.69 }), 0.7)).toMatchObject({
      state: "confirm",
      color: "amber",
    });
  });
  it("sensitive is amber even at confidence 1", () => {
    expect(classify(field(), dec({ confidence: 1, sensitive: true }), 0.7)).toMatchObject({
      state: "confirm",
      color: "amber",
    });
  });
  it("null: red if required, untouched if optional, amber if it needs writing", () => {
    expect(classify(field({ required: true }), dec({ value: null }), 0.7)).toMatchObject({
      state: "missing",
      color: "red",
    });
    expect(classify(field(), dec({ value: null }), 0.7)).toMatchObject({
      state: "none",
      color: undefined,
    });
    expect(
      classify(field(), dec({ value: null, source: "generated", note: "needs_writing" }), 0.7)
        .state,
    ).toBe("writing");
  });
});

describe("toFillItem / buildRows / countRows", () => {
  it("writes amber rows too, highlight-only for no value, green once confirmed", () => {
    const amber = classify(field({ options: ["A"], type: "radio" }), dec({ sensitive: true }), 0.7);
    expect(toFillItem(amber, { overwrite: false })).toMatchObject({
      apply: true,
      color: "amber",
      frameId: 2,
      options: ["A"],
      type: "radio",
    });
    expect(toFillItem(amber, { overwrite: false, confirmed: true }).color).toBe("green");
    const miss = classify(field({ required: true }), dec({ value: null }), 0.7);
    expect(toFillItem(miss, { overwrite: false })).toMatchObject({
      apply: false,
      color: "red",
      value: null,
    });
    expect(toFillItem(miss, { overwrite: true, valueOverride: "typed" })).toMatchObject({
      apply: true,
      overwrite: true,
    });
  });

  it("buildRows follows field order and drops fields without decisions", () => {
    const rows = buildRows(
      [field({ id: "a" }), field({ id: "b" }), field({ id: "c" })],
      [dec({ fieldId: "c" }), dec({ fieldId: "a" })],
      0.7,
    );
    expect(rows.map((r) => r.field.id)).toEqual(["a", "c"]);
  });

  it("counts filled / review / missing", () => {
    const rows = [
      classify(field({ id: "a" }), dec({ fieldId: "a" }), 0.7),
      classify(field({ id: "b" }), dec({ fieldId: "b", sensitive: true }), 0.7),
      classify(field({ id: "c", required: true }), dec({ fieldId: "c", value: null }), 0.7),
    ];
    expect(countRows(rows, new Set(["a", "b"]), new Set())).toEqual({
      filled: 2,
      review: 1,
      missing: 1,
    });
    expect(countRows(rows, new Set(["a", "b"]), new Set(["b"]))).toEqual({
      filled: 2,
      review: 0,
      missing: 1,
    });
  });
});
