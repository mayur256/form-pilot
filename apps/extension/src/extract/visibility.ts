export interface VisibilityOptions {
  /** Treat zero-sized elements as hidden. Disabled under happy-dom, which has no layout. */
  checkSize: boolean;
}

/** Parent across shadow boundaries. */
export function parentAcrossShadow(n: Element): Element | null {
  if (n.parentElement) return n.parentElement;
  const root = n.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/**
 * Visible per SPEC §6.1: not `display:none`, not `visibility:hidden`, no `aria-hidden="true"` ancestor,
 * and (optionally) non-zero size. `ignoreSelf` skips the element's own style, for file inputs, which
 * are routinely hidden behind a styled button.
 */
export function isVisible(
  el: Element,
  opts: VisibilityOptions & { ignoreSelf?: boolean },
): boolean {
  const view = el.ownerDocument.defaultView;
  if (!view) return true;
  for (let n: Element | null = el; n; n = parentAcrossShadow(n)) {
    // `ignoreSelf` means "this control hides itself on purpose" (styled file inputs, enhanced
    // selects): its own aria-hidden/size/visibility don't count, only its ancestors'.
    if (n === el && opts.ignoreSelf) continue;
    if (n.getAttribute("aria-hidden") === "true") return false;
    const cs = view.getComputedStyle(n);
    if (cs.display === "none") return false;
    if (n === el && (cs.visibility === "hidden" || cs.visibility === "collapse")) return false;
  }
  if (opts.checkSize && !opts.ignoreSelf) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
  }
  return true;
}
