import type { FieldRecord, FillDecision } from "@job-autofill/shared";
import { normalize } from "../map/text";

/** What a correct decision looks like. `null` means the model must NOT answer (rule 2). */
export type Expectation =
  string | string[] | boolean | null | { includes: string } | { needsWriting: true };

export interface EvalCase {
  name: string;
  field: Omit<FieldRecord, "id" | "frameId" | "signature">;
  expect: Expectation;
}

export interface CaseResult {
  name: string;
  pass: boolean;
  /** Answered something where `null` was required: the worst failure (fabrication). */
  fabricated: boolean;
  got: FillDecision["value"] | "(no decision)";
}

export function matches(expect: Expectation, d: FillDecision | undefined): boolean {
  if (!d) return false;
  if (expect === null) return d.value === null;
  if (typeof expect === "object" && !Array.isArray(expect)) {
    if ("needsWriting" in expect) {
      return (
        d.value === null && d.source === "generated" && (d.note ?? "").startsWith("needs_writing")
      );
    }
    return typeof d.value === "string" && normalize(d.value).includes(normalize(expect.includes));
  }
  if (typeof expect === "boolean") return d.value === expect;
  if (Array.isArray(expect)) {
    if (!Array.isArray(d.value)) return false;
    const a = new Set(expect.map(normalize));
    const b = new Set(d.value.map(normalize));
    return a.size === b.size && [...a].every((x) => b.has(x));
  }
  return typeof d.value === "string" && normalize(d.value) === normalize(expect);
}

export function scoreCases(
  cases: EvalCase[],
  decisions: Map<string, FillDecision>,
  idOf: (c: EvalCase) => string,
) {
  const results: CaseResult[] = cases.map((c) => {
    const d = decisions.get(idOf(c));
    const pass = matches(c.expect, d);
    return {
      name: c.name,
      pass,
      fabricated: c.expect === null && d !== undefined && d.value !== null,
      got: d ? d.value : "(no decision)",
    };
  });
  const passed = results.filter((r) => r.pass).length;
  return {
    results,
    passed,
    total: cases.length,
    accuracy: cases.length === 0 ? 0 : passed / cases.length,
    fabrications: results.filter((r) => r.fabricated).length,
  };
}
