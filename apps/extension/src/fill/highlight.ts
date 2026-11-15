import type { HighlightColor } from "../messaging";

const COLORS: Record<HighlightColor, string> = {
  green: "#16a34a",
  amber: "#d97706",
  red: "#dc2626",
};
const ATTR = "data-job-autofill-highlight";
const PREV_OUTLINE = "data-job-autofill-prev-outline";
const PREV_OFFSET = "data-job-autofill-prev-offset";

/** Outline-only (no layout shift). The previous inline outline is saved so cleanup restores it. */
export function highlight(el: Element, color: HighlightColor): void {
  if (!(el instanceof HTMLElement)) return;
  if (!el.hasAttribute(ATTR)) {
    el.setAttribute(PREV_OUTLINE, el.style.outline);
    el.setAttribute(PREV_OFFSET, el.style.outlineOffset);
  }
  el.setAttribute(ATTR, color);
  el.style.outline = `2px solid ${COLORS[color]}`;
  el.style.outlineOffset = "1px";
}

export function clearHighlights(root: ParentNode = document): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(`[${ATTR}]`))) {
    el.style.outline = el.getAttribute(PREV_OUTLINE) ?? "";
    el.style.outlineOffset = el.getAttribute(PREV_OFFSET) ?? "";
    el.removeAttribute(ATTR);
    el.removeAttribute(PREV_OUTLINE);
    el.removeAttribute(PREV_OFFSET);
  }
}

/** Scroll into view and pulse briefly so the owner can find the field a review row points at. */
export function flash(el: Element): void {
  if (!(el instanceof HTMLElement)) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  const prev = el.style.boxShadow;
  el.style.boxShadow = "0 0 0 4px rgba(59,130,246,.55)";
  setTimeout(() => {
    el.style.boxShadow = prev;
  }, 900);
}
