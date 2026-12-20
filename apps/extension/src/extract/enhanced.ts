/**
 * "Enhanced" selects: libraries (Select2, Chosen, Choices, Nice Select, Selectric, TomSelect…) keep
 * the native <select> as the source of truth but hide it (1×1, clipped, aria-hidden, or display:none)
 * and draw their own widget next to it. The owner sees the widget; we must treat the hidden native
 * select as the field (setting its value + `change` updates the widget) and highlight the widget.
 */
const COMPANION_SELECTORS = [
  ".select2-container",
  ".select2",
  ".chosen-container",
  ".choices",
  ".nice-select",
  ".selectric-wrapper",
  ".ts-wrapper",
  ".bootstrap-select",
  ".SumoSelect",
  ".ss-main",
].join(",");

/** The visible widget drawn for `select`, if it is one of the known enhanced-select libraries. */
export function enhancedCompanion(select: Element): Element | undefined {
  if (!(select instanceof HTMLSelectElement)) return undefined;
  for (const sib of [select.nextElementSibling, select.previousElementSibling]) {
    if (sib?.matches(COMPANION_SELECTORS)) return sib;
  }
  // Choices / bootstrap-select wrap the <select> inside their own container.
  const wrap = select.parentElement?.closest(COMPANION_SELECTORS);
  return wrap ?? undefined;
}

/**
 * True for elements that are just the *drawing* of an enhanced select (Select2's `role=combobox` /
 * `role=textbox` spans, search boxes, chevrons). The native select is the field; these would be
 * duplicates.
 */
export function isEnhancedWidgetPart(el: Element): boolean {
  const container = el.closest(COMPANION_SELECTORS);
  if (!container) return false;
  const sib = container.previousElementSibling;
  const next = container.nextElementSibling;
  return (
    sib instanceof HTMLSelectElement ||
    next instanceof HTMLSelectElement ||
    container.querySelector("select") !== null
  );
}
