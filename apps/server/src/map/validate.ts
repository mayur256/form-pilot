import {
  formatDateForField,
  hasDateHint,
  isSensitiveAnswerKey,
  isSensitiveField,
  type FieldRecord,
  type FillDecision,
} from "@job-autofill/shared";
import { matchOption } from "./text";

/** What the model may return before validation (numbers are coerced, nothing else is trusted). */
export interface RawDecision {
  fieldId: string;
  value: string | number | boolean | string[] | null;
  confidence: number;
  source: FillDecision["source"];
  sourceRef?: string | undefined;
  note?: string | undefined;
}

const OPTION_TYPES = new Set(["select", "radio", "combobox", "multiselect", "checkbox_group"]);
const MULTI_TYPES = new Set(["multiselect", "checkbox_group"]);

const nullDecision = (f: FieldRecord, d: RawDecision, note: string): FillDecision => ({
  fieldId: f.id,
  value: null,
  confidence: 0,
  source:
    d.source === "generated" && (d.note ?? "").startsWith("needs_writing")
      ? "generated"
      : "unknown",
  note,
});

function yesNo(b: boolean, options: readonly string[]): string | undefined {
  return matchOption(b ? "Yes" : "No", options);
}

/**
 * SPEC §7.4, rule 2: deterministic post-validation. Option fields only ever carry an exact provided
 * option; anything unmatched becomes null with a note. Sensitivity is recomputed here, never trusted
 * from the model.
 */
export function validateDecision(f: FieldRecord, d: RawDecision): FillDecision {
  let value: FillDecision["value"] = null;
  let note = d.note;
  const sensitive =
    isSensitiveField(f) ||
    (d.source === "answer_bank" && d.sourceRef !== undefined && isSensitiveAnswerKey(d.sourceRef));

  const raw = d.value;
  if (raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0)) {
    value = null;
  } else if (f.type === "file") {
    value = raw === true ? true : null;
  } else if (f.type === "checkbox") {
    if (typeof raw === "boolean") value = raw;
    else if (typeof raw === "string" && /^(true|yes|checked|y)$/i.test(raw.trim())) value = true;
    else if (typeof raw === "string" && /^(false|no|unchecked|n)$/i.test(raw.trim())) value = false;
  } else if (OPTION_TYPES.has(f.type)) {
    const options = f.options ?? [];
    if (MULTI_TYPES.has(f.type)) {
      const items = Array.isArray(raw) ? raw : [String(raw)];
      const matched = [...new Set(items.flatMap((i) => matchOption(String(i), options) ?? []))];
      if (matched.length > 0) value = matched;
      if (matched.length < items.length) {
        note = [note, `Dropped ${items.length - matched.length} value(s) that are not options`]
          .filter(Boolean)
          .join("; ");
      }
    } else {
      const single = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : undefined) : raw;
      const hit =
        typeof single === "boolean"
          ? yesNo(single, options)
          : single === undefined
            ? undefined
            : matchOption(String(single), options);
      if (hit !== undefined) value = hit;
      else note = [note, "Answer did not match any available option"].filter(Boolean).join("; ");
    }
  } else if (typeof raw === "string") {
    value = raw;
    if (f.type === "date" || hasDateHint(`${f.hint ?? ""} ${f.helper ?? ""}`)) {
      // ISO from the profile is rewritten to the field's format; a missing day is never invented.
      const formatted = formatDateForField(raw, f);
      if (formatted) value = formatted;
      else if (f.type === "date") {
        value = null;
        note = [note, "Needs a full date (day missing or unrecognised)"].filter(Boolean).join("; ");
      }
    }
  } else if (typeof raw === "number") {
    value = String(raw);
  }

  if (typeof value === "string" && f.maxLength !== undefined && value.length > f.maxLength) {
    value = value.slice(0, f.maxLength);
    note = [note, `Truncated to ${f.maxLength} characters`].filter(Boolean).join("; ");
  }

  if (value === null) {
    const base = nullDecision(
      f,
      d,
      note ?? (f.required ? "Required: needs your answer" : "No data to answer this"),
    );
    return { ...base, ...(sensitive ? { sensitive: true } : {}) };
  }
  return {
    fieldId: f.id,
    value,
    confidence: Math.min(1, Math.max(0, d.confidence)),
    source: d.source === "unknown" ? "profile" : d.source,
    ...(d.sourceRef ? { sourceRef: d.sourceRef } : {}),
    ...(note ? { note } : {}),
    ...(sensitive ? { sensitive: true } : {}),
  };
}
