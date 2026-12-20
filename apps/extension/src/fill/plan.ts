import type { FieldRecord, FillDecision } from "@job-autofill/shared";
import type { FillItem, HighlightColor } from "../messaging";

/** How a row is treated, from the decision alone (SPEC §8.7, D-010). */
export type RowState =
  | "auto" // value, confident, not sensitive → green
  | "confirm" // value but low confidence or sensitive → amber until the owner confirms
  | "writing" // needs a written answer (M5) → amber, no value
  | "missing" // no answer and required → red
  | "none"; // no answer, optional → untouched

export interface Row {
  field: FieldRecord;
  decision: FillDecision;
  state: RowState;
  color: HighlightColor | undefined;
}

export function classify(field: FieldRecord, decision: FillDecision, threshold: number): Row {
  const base = { field, decision };
  if (decision.value === null) {
    if (decision.source === "generated" && (decision.note ?? "").startsWith("needs_writing")) {
      return { ...base, state: "writing", color: "amber" };
    }
    return field.required
      ? { ...base, state: "missing", color: "red" }
      : { ...base, state: "none", color: undefined };
  }
  // Drafted text is always reviewed, whatever the threshold (SPEC §7.5).
  const needsReview =
    decision.sensitive === true ||
    decision.source === "generated" ||
    decision.confidence < threshold;
  return needsReview
    ? { ...base, state: "confirm", color: "amber" }
    : { ...base, state: "auto", color: "green" };
}

export function buildRows(
  fields: FieldRecord[],
  decisions: FillDecision[],
  threshold: number,
): Row[] {
  const byId = new Map(decisions.map((d) => [d.fieldId, d]));
  return fields.flatMap((f) => {
    const d = byId.get(f.id);
    return d ? [classify(f, d, threshold)] : [];
  });
}

/** Everything with a value is written (amber rows too: D-010). Rows without one are only highlighted. */
export function toFillItem(
  row: Row,
  opts: { overwrite: boolean; confirmed?: boolean; valueOverride?: FillDecision["value"] },
): FillItem {
  const value = opts.valueOverride !== undefined ? opts.valueOverride : row.decision.value;
  const color = opts.confirmed ? "green" : row.color;
  return {
    fieldId: row.field.id,
    frameId: row.field.frameId,
    type: row.field.type,
    ...(row.field.options ? { options: row.field.options } : {}),
    value,
    apply: value !== null,
    overwrite: opts.overwrite,
    ...(color ? { color } : {}),
  };
}

export interface Counts {
  filled: number;
  review: number;
  missing: number;
}

/** Panel progress line: filled (written), review (amber, unconfirmed), missing (required, empty). */
export function countRows(rows: Row[], filledIds: Set<string>, confirmed: Set<string>): Counts {
  let filled = 0;
  let review = 0;
  let missing = 0;
  for (const r of rows) {
    if (r.state === "missing") missing++;
    else if (r.state === "writing") review++;
    else if (filledIds.has(r.field.id)) {
      filled++;
      if (r.state === "confirm" && !confirmed.has(r.field.id)) review++;
    }
  }
  return { filled, review, missing };
}

export type AdvanceDecision = { ok: true } | { ok: false; reason: string };

/**
 * `autoAdvanceSteps` gate (SPEC §9): only when every required field on the step is answered and
 * written, nothing failed, and nothing is waiting for the owner's confirmation.
 */
export function canAdvance(
  rows: Row[],
  results: Record<string, { status: string }>,
  confirmed: Set<string>,
): AdvanceDecision {
  if (rows.some((r) => r.state === "missing")) {
    return { ok: false, reason: "a required field has no answer" };
  }
  if (rows.some((r) => r.state === "writing")) {
    return { ok: false, reason: "an answer still needs writing" };
  }
  const bad = Object.values(results).find((r) =>
    ["failed", "unsupported", "not_found"].includes(r.status),
  );
  if (bad) return { ok: false, reason: "a field could not be filled" };
  if (rows.some((r) => r.state === "confirm" && !confirmed.has(r.field.id))) {
    return { ok: false, reason: "review and confirm the amber fields first" };
  }
  if (rows.some((r) => r.decision.value !== null && !results[r.field.id])) {
    return { ok: false, reason: "not everything has been filled yet" };
  }
  return { ok: true };
}
