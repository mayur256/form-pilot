import { describe, expect, it } from "vitest";
import { formatDateForField, hasDateHint, parseIso } from "./dates";

describe("date formatting", () => {
  it("parses only unambiguous ISO", () => {
    expect(parseIso("2024-08-15")).toEqual({ y: "2024", m: "08", d: "15" });
    expect(parseIso("2024-08")).toEqual({ y: "2024", m: "08" });
    expect(parseIso("08/15/2024")).toBeUndefined();
    expect(parseIso("2024-13-01")).toBeUndefined();
  });

  it.each([
    ["2024-08-15", "MM/DD/YYYY", "08/15/2024"],
    ["2024-08-15", "Format DD/MM/YYYY", "15/08/2024"],
    ["2024-08-15", "YYYY-MM-DD", "2024-08-15"],
    ["2024-08", "MM/YYYY", "08/2024"],
    ["2024-08", "Month YYYY: MMMM YYYY", "August 2024"],
    ["2024-08", "MMM YYYY", "Aug 2024"],
    ["2024-08-15", "DD-MM-YYYY", "15-08-2024"],
  ])("%s with hint %j → %s", (value, hint, want) => {
    expect(formatDateForField(value, { type: "text", hint })).toBe(want);
  });

  it("never invents a day: month-only data can't fill a day-requiring format", () => {
    expect(formatDateForField("2024-08", { type: "text", hint: "MM/DD/YYYY" })).toBeUndefined();
    expect(formatDateForField("2024-08", { type: "date" })).toBeUndefined();
  });

  it("native date inputs take ISO; the hint can come from helper text", () => {
    expect(formatDateForField("2024-08-15", { type: "date" })).toBe("2024-08-15");
    expect(formatDateForField("2024-08-15", { type: "text", helper: "Format MM/DD/YYYY" })).toBe(
      "08/15/2024",
    );
    expect(formatDateForField("2024-08-15", { type: "text", hint: "dd mmm" })).toBeUndefined();
  });

  it("recognises date hints", () => {
    expect(hasDateHint("MM/DD/YYYY")).toBe(true);
    expect(hasDateHint("Your full name")).toBe(false);
  });
});
