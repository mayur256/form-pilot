import type { FieldRecord, FillDecision } from "@job-autofill/shared";
import { describe, expect, it } from "vitest";
import { buildRows, canAdvance, classify, countRows, toFillItem } from "./plan";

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

describe("classify: written answers", () => {
  it("drafted text is always amber, even above the threshold", () => {
    const drafted = dec({ source: "generated", confidence: 0.95, value: "I built X." });
    expect(classify(field({ type: "textarea" }), drafted, 0.5)).toMatchObject({
      state: "confirm",
      color: "amber",
    });
  });
  it("an unwritten essay stays 'writing' whatever reason follows needs_writing", () => {
    const d = dec({ source: "generated", value: null, note: "needs_writing: token cap reached" });
    expect(classify(field({ type: "textarea" }), d, 0.7)).toMatchObject({
      state: "writing",
      color: "amber",
    });
  });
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

describe("canAdvance (autoAdvanceSteps gate)", () => {
  const mk = (id: string, over: Partial<FillDecision> = {}, f: Partial<FieldRecord> = {}) =>
    classify(field({ id, ...f }), dec({ fieldId: id, ...over }), 0.7);
  const filled = (...ids: string[]) =>
    Object.fromEntries(ids.map((i) => [i, { status: "filled" }]));

  it("advances when everything is answered, written and nothing needs the owner", () => {
    expect(canAdvance([mk("a"), mk("b")], filled("a", "b"), new Set())).toEqual({ ok: true });
  });
  it("never advances past a required field with no answer", () => {
    const rows = [mk("a"), mk("c", { value: null }, { required: true })];
    expect(canAdvance(rows, filled("a"), new Set())).toMatchObject({ ok: false });
  });
  it("waits for sensitive / low-confidence rows to be confirmed", () => {
    const rows = [mk("a", { sensitive: true })];
    expect(canAdvance(rows, filled("a"), new Set())).toMatchObject({
      ok: false,
      reason: expect.stringContaining("confirm"),
    });
    expect(canAdvance(rows, filled("a"), new Set(["a"]))).toEqual({ ok: true });
  });
  it("stops on any failed, unsupported or missing-element fill", () => {
    for (const status of ["failed", "unsupported", "not_found"]) {
      expect(canAdvance([mk("a")], { a: { status } }, new Set())).toMatchObject({ ok: false });
    }
  });
  it("does not advance while answers are still unwritten", () => {
    expect(canAdvance([mk("a")], {}, new Set())).toMatchObject({ ok: false });
    expect(
      canAdvance(
        [mk("w", { value: null, source: "generated", note: "needs_writing" })],
        {},
        new Set(),
      ),
    ).toMatchObject({ ok: false });
  });
});
