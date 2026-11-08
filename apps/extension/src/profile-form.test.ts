import { describe, expect, it } from "vitest";
import {
  formatCertifications,
  formatLanguages,
  formatSkills,
  isIsoMonth,
  linesToList,
  parseCertifications,
  parseLanguages,
  parseSkills,
  toContent,
} from "./profile-form";

describe("profile form helpers", () => {
  it("round-trips skills with and without years", () => {
    const skills = [
      { name: "TypeScript", years: 6 },
      { name: "React" },
      { name: "C++ (embedded)", years: 2.5 },
    ];
    expect(parseSkills(formatSkills(skills))).toEqual(skills);
    expect(parseSkills("  Go  \n\nRust (3y)")).toEqual([
      { name: "Go" },
      { name: "Rust", years: 3 },
    ]);
  });

  it("round-trips certifications and omits empty optional parts", () => {
    const certs = [
      { name: "A", issuer: "I", date: "2022-09" },
      { name: "B" },
      { name: "C", issuer: "X" },
    ];
    expect(parseCertifications(formatCertifications(certs))).toEqual(certs);
    expect(formatCertifications([{ name: "B" }])).toBe("B");
  });

  it("round-trips languages", () => {
    const langs = [{ name: "English", proficiency: "Native" }, { name: "Hindi" }];
    expect(parseLanguages(formatLanguages(langs))).toEqual(langs);
  });

  it("splits highlight lines and drops blanks", () => {
    expect(linesToList(" a \n\n b\n")).toEqual(["a", "b"]);
  });

  it("validates ISO months", () => {
    expect(isIsoMonth("2021-03")).toBe(true);
    expect(isIsoMonth("2021-13")).toBe(false);
    expect(isIsoMonth("March 2021")).toBe(false);
  });

  it("strips the server-owned resume reference", () => {
    const profile = { summary: "s", resumeFile: { path: "p", mime: "m", sha256: "x" } } as never;
    expect(toContent(profile)).toEqual({ summary: "s" });
  });
});
