import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractResumeText, withLinks } from "./pdf-text";

describe("resume text", () => {
  it("appends deduped http(s) links and ignores mailto/other schemes", () => {
    const out = withLinks("Jane", [
      "https://www.linkedin.com/in/jane",
      "https://www.linkedin.com/in/jane",
      "mailto:jane@example.com",
      "javascript:alert(1)",
      "https://jane.dev",
    ]);
    expect(out).toContain("HYPERLINKS");
    expect(out.match(/linkedin/g)).toHaveLength(1);
    expect(out).toContain("https://jane.dev");
    expect(out).not.toMatch(/mailto|javascript/);
  });

  it("leaves text untouched when there are no links", () => {
    expect(withLinks("Jane", [])).toBe("Jane");
  });

  it("extracts the fake resume's text (no links → no hyperlink section)", async () => {
    const bytes = readFileSync(join(__dirname, "../../../../tests/fixtures/resume.fake.pdf"));
    const text = await extractResumeText(bytes);
    expect(text).toContain("fake resume");
    expect(text).not.toContain("HYPERLINKS");
  });
});
