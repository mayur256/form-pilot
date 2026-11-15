import { isVisible } from "../extract/visibility";
import {
  FORBIDDEN_CLICK,
  ForbiddenClickError,
  isForbiddenClickTarget,
  safeClick,
} from "../fill/guard";

/**
 * `autoAdvanceSteps` (SPEC §9): click the step's Next/Continue, never Submit (rule 1). Everything
 * goes through `safeClick`, so a button that is (or may be) a submit control is refused: the owner
 * clicks it themselves.
 */
const NEXT_RE = /^\s*(next|continue|save\s*(and|&)\s*continue|next step|proceed)\b/i;
const CANDIDATES = "button, input[type='button'], [role='button'], a[role='button']";

const textOf = (el: Element): string =>
  (el.getAttribute("aria-label") || el.getAttribute("value") || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();

export type AdvanceResult =
  | { clicked: true; label: string }
  | { clicked: false; reason: "no_next_button" | "refused_submit_like" };

export function findNextButton(doc: Document, checkSize = true): HTMLElement | undefined {
  const matches = [...doc.querySelectorAll<HTMLElement>(CANDIDATES)].filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
    if (!isVisible(el, { checkSize })) return false;
    const t = textOf(el);
    return NEXT_RE.test(t) && !FORBIDDEN_CLICK.test(t);
  });
  // Prefer an explicit "next" automation hook, then the first in DOM order.
  return (
    matches.find((el) => /next/i.test(el.getAttribute("data-automation-id") ?? "")) ?? matches[0]
  );
}

export function advanceStep(doc: Document, checkSize = true): AdvanceResult {
  const btn = findNextButton(doc, checkSize);
  if (!btn) return { clicked: false, reason: "no_next_button" };
  if (isForbiddenClickTarget(btn)) return { clicked: false, reason: "refused_submit_like" };
  try {
    safeClick(btn);
  } catch (e) {
    if (e instanceof ForbiddenClickError) return { clicked: false, reason: "refused_submit_like" };
    throw e;
  }
  return { clicked: true, label: textOf(btn) };
}
