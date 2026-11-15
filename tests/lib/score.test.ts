import { describe, expect, it } from "vitest";
import { scoreFixture, totals, type ActualField, type ExpectedFixture } from "./score";

const actual = (o: Partial<ActualField> & { label: string }): ActualField => ({
  id: "f",
  frameId: 0,
  frameOrdinal: 0,
  type: "text",
  required: false,
  signature: "s",
  ...o,
});
const fixture = (fields: ExpectedFixture["fields"], absent?: string[]): ExpectedFixture => ({
  description: "",
  origin: "synthetic",
  fields,
  ...(absent ? { absent } : {}),
});

describe("scoreFixture", () => {
  it("matches by normalized label and checks only the specified properties", () => {
    const s = scoreFixture(fixture([{ label: "First name", type: "text", required: true }]), [
      actual({ label: "first  Name", required: true, name: "whatever" }),
    ]);
    expect(s).toMatchObject({ labelMatches: 1, fullMatches: 1, missing: [], unexpected: [] });
  });
  it("counts a label match with a wrong property as a label match but not a full match", () => {
    const s = scoreFixture(fixture([{ label: "Country", type: "select", options: ["A", "B"] }]), [
      actual({ label: "Country", type: "select", options: ["A"] }),
    ]);
    expect(s.labelMatches).toBe(1);
    expect(s.fullMatches).toBe(0);
    expect(s.mismatches[0]).toContain("options");
  });
  it("reports missing, unexpected and absent-violating fields", () => {
    const s = scoreFixture(
      fixture(
        [
          { label: "A", type: "text" },
          { label: "B", type: "text" },
        ],
        ["Honeypot"],
      ),
      [actual({ label: "A" }), actual({ label: "Honeypot" }), actual({ label: "Extra" })],
    );
    expect(s.missing).toEqual(["b"]);
    expect(s.absentViolations).toEqual(["honeypot"]);
    expect(s.unexpected).toEqual(["extra"]);
  });
  it("is frame-aware and matches unlabeled fields by id or name", () => {
    const s = scoreFixture(
      fixture([
        { label: "Email", type: "email", frame: 1 },
        { label: "", type: "text", htmlId: "x1" },
      ]),
      [
        actual({ label: "Email", type: "email", frameOrdinal: 0 }),
        actual({ label: "", htmlId: "x1" }),
      ],
    );
    expect(s.missing).toEqual(["email"]); // wrong frame doesn't count
    expect(s.labelMatches).toBe(1);
  });
  it("does not let one actual field satisfy two expectations", () => {
    const s = scoreFixture(
      fixture([
        { label: "Phone", type: "tel" },
        { label: "Phone", type: "tel" },
      ]),
      [actual({ label: "Phone", type: "tel" })],
    );
    expect(s.labelMatches).toBe(1);
    expect(s.missing).toHaveLength(1);
  });
});

describe("totals", () => {
  it("aggregates accuracy across fixtures", () => {
    const t = totals([
      {
        expected: 10,
        labelMatches: 10,
        fullMatches: 9,
        missing: [],
        unexpected: [],
        absentViolations: [],
        mismatches: [],
      },
      {
        expected: 10,
        labelMatches: 9,
        fullMatches: 9,
        missing: ["x"],
        unexpected: ["y"],
        absentViolations: [],
        mismatches: [],
      },
    ]);
    expect(t).toMatchObject({
      expected: 20,
      labelAccuracy: 0.95,
      fieldAccuracy: 0.9,
      unexpected: 1,
    });
  });
});
