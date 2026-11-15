import { isEeoField, type FieldRecord, type Settings } from "@job-autofill/shared";
import { matchOption } from "./text";
import type { RawDecision } from "./validate";

const DECLINE =
  /decline|prefer not|do not wish|don'?t wish|not to (say|disclose|answer|identify)|rather not/i;

/**
 * EEO/demographic fields (SPEC §7.3, `fillEEO`): resolved without the LLM unless the owner chose
 * "answer_bank". Saves tokens and keeps the decision deterministic.
 */
export function eeoDecision(f: FieldRecord, mode: Settings["fillEEO"]): RawDecision | undefined {
  if (!isEeoField(f) || mode === "answer_bank") return undefined;
  if (mode === "skip") {
    return {
      fieldId: f.id,
      value: null,
      confidence: 0,
      source: "unknown",
      note: "Skipped (EEO setting)",
    };
  }
  const decline = f.options?.find((o) => DECLINE.test(o));
  const exact = decline ? matchOption(decline, f.options ?? []) : undefined;
  return exact
    ? {
        fieldId: f.id,
        value: exact,
        confidence: 0.9,
        source: "profile",
        sourceRef: "settings.fillEEO",
        note: "Declined per your EEO setting",
      }
    : {
        fieldId: f.id,
        value: null,
        confidence: 0,
        source: "unknown",
        note: "No decline option; left for you (EEO setting)",
      };
}
