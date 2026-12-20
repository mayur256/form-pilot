import { describe, expect, it } from "vitest";
import { fieldSignature } from "./signature";
import { cleanLabel, deCamel, looksGenerated } from "./text";

describe("cleanLabel", () => {
  it("strips trailing stars, (required), (optional) and colons", () => {
    expect(cleanLabel("  First   name *")).toEqual({ text: "First name", requiredMark: true });
    expect(cleanLabel("Email (required)")).toEqual({ text: "Email", requiredMark: true });
    expect(cleanLabel("Phone (optional):")).toEqual({ text: "Phone", requiredMark: false });
    expect(cleanLabel("✱ City")).toEqual({ text: "City", requiredMark: true });
  });
  it("treats a star glued to a parenthetical as the required marker", () => {
    expect(cleanLabel("Upload Resume*(.PDF, .DOC Files Only)")).toEqual({
      text: "Upload Resume (.PDF, .DOC Files Only)",
      requiredMark: true,
    });
  });
  it("drops a screen-reader 'Required' glued to the label", () => {
    expect(cleanLabel("Upload CVRequired")).toEqual({ text: "Upload CV", requiredMark: true });
    expect(cleanLabel("Required")).toEqual({ text: "Required", requiredMark: false });
  });
  it("keeps asterisks in the middle", () => {
    expect(cleanLabel("Rate your *best* skill")).toEqual({
      text: "Rate your *best* skill",
      requiredMark: false,
    });
  });
});

describe("deCamel / looksGenerated", () => {
  it("humanizes attribute names", () => {
    expect(deCamel("firstName")).toBe("first name");
    expect(deCamel("applicant[last_name]")).toBe("applicant last name");
    expect(deCamel("12345")).toBe("");
  });
  it("recognizes machine ids", () => {
    for (const g of [
      ":r1:",
      "input-123",
      "3f2a9c1e-77b0-4d11-9a31-0c2b5d1e8f40",
      "react-select-2-input",
    ]) {
      expect(looksGenerated(g), g).toBe(true);
    }
    expect(looksGenerated("first_name")).toBe(false);
  });
});

describe("fieldSignature", () => {
  const base = {
    label: "Work authorization",
    type: "select" as const,
    options: ["Yes", "No"],
    name: "q_123",
  };
  it("is stable across option order, case, punctuation and per-posting digits", () => {
    const a = fieldSignature(base);
    expect(
      fieldSignature({
        ...base,
        options: ["No", "Yes"],
        label: "work authorization:",
        name: "q_999",
      }),
    ).toBe(a);
  });
  it("differs by label, type, options, autocomplete and name (D-014)", () => {
    const a = fieldSignature(base);
    expect(fieldSignature({ ...base, label: "Sponsorship" })).not.toBe(a);
    expect(fieldSignature({ ...base, type: "radio" })).not.toBe(a);
    expect(fieldSignature({ ...base, options: ["Yes"] })).not.toBe(a);
    expect(fieldSignature({ ...base, autocomplete: "country" })).not.toBe(a);
    expect(fieldSignature({ ...base, name: "visa" })).not.toBe(a);
  });
  it("separates fields whose labels are empty by name/autocomplete", () => {
    const empty = { label: "", type: "text" as const };
    expect(fieldSignature({ ...empty, name: "email" })).not.toBe(
      fieldSignature({ ...empty, name: "phone" }),
    );
  });
});
