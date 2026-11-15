import { cleanLabel, collapse, deCamel, looksGenerated, truncate, type CleanedLabel } from "./text";
import { isVisible, type VisibilityOptions } from "./visibility";

const CONTROL_SELECTOR =
  "input, select, textarea, button, [contenteditable='true'], [role='combobox'], [role='textbox'], [role='listbox']";

type Root = Document | ShadowRoot;
const rootOf = (el: Element): Root => el.getRootNode() as Root;

/** Text of a node excluding embedded form controls (so a wrapping label doesn't absorb option text). */
export function textWithoutControls(node: Element): string {
  const clone = node.cloneNode(true) as Element;
  clone
    .querySelectorAll(`${CONTROL_SELECTOR}, script, style, [aria-hidden='true']`)
    .forEach((n) => n.remove());
  return collapse(clone.textContent ?? "");
}

const labelIndexCache = new WeakMap<Node, Map<string, Element[]>>();

/** `label[for]` index per tree root, so label lookup is O(1) per field instead of O(labels). */
function labelsByFor(root: Root): Map<string, Element[]> {
  let idx = labelIndexCache.get(root);
  if (!idx) {
    idx = new Map();
    root.querySelectorAll("label[for]").forEach((l) => {
      const id = l.getAttribute("for") ?? "";
      idx!.set(id, [...(idx!.get(id) ?? []), l]);
    });
    labelIndexCache.set(root, idx);
  }
  return idx;
}

/** Drop cached indexes (call at the start of every scan; the DOM may have changed). */
export function resetLabelCaches(root: Root): void {
  labelIndexCache.delete(root);
}

/** Native `<label>` elements for a control: `for=` matches plus a wrapping label. */
export function labelElements(el: Element): Element[] {
  const out: Element[] = [];
  if (el.id) out.push(...(labelsByFor(rootOf(el)).get(el.id) ?? []));
  const wrap = el.closest("label");
  if (wrap && !out.includes(wrap)) out.push(wrap);
  return out;
}

function referencedText(el: Element, attr: string): string {
  const ids = (el.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean);
  const root = rootOf(el);
  const parts = ids.flatMap((id) => {
    const target = root.getElementById?.(id) ?? el.ownerDocument.getElementById(id);
    return target ? [textWithoutControls(target)] : [];
  });
  return collapse(parts.join(" "));
}

/** Step 1–3 and 5 of SPEC §6.2: explicit, author-provided naming. */
export function explicitLabel(el: Element): string {
  const labelledBy = referencedText(el, "aria-labelledby");
  if (labelledBy) return labelledBy;
  const fromLabel = collapse(labelElements(el).map(textWithoutControls).join(" "));
  if (fromLabel) return fromLabel;
  const aria = collapse(el.getAttribute("aria-label") ?? "");
  if (aria) return aria;
  return "";
}

const hasControl = (el: Element): boolean =>
  el.matches(CONTROL_SELECTOR) || el.querySelector(CONTROL_SELECTOR) !== null;

/** Step 6: closest preceding visible text, climbing at most 3 ancestors; stops at another field's block. */
export function precedingText(el: Element, vis: VisibilityOptions): string {
  let node: Element | null = el;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    for (let sib: ChildNode | null = node.previousSibling; sib; sib = sib.previousSibling) {
      if (sib.nodeType === 3) {
        const t = collapse(sib.textContent ?? "");
        if (t) return truncate(t);
      } else if (sib.nodeType === 1) {
        const s = sib as Element;
        if (hasControl(s)) break; // belongs to the previous field
        if (/^(script|style|template)$/i.test(s.localName) || !isVisible(s, vis)) continue;
        const t = textWithoutControls(s);
        if (t) return truncate(t);
      }
    }
    if (node.parentElement?.matches("form, body, html")) break;
  }
  return "";
}

/** Inline text right after a checkbox/radio (`<input type=checkbox> I agree`), when no <label> exists. */
export function followingText(el: Element): string {
  for (let sib: ChildNode | null = el.nextSibling; sib; sib = sib.nextSibling) {
    if (sib.nodeType === 3) {
      const t = collapse(sib.textContent ?? "");
      if (t) return truncate(t);
    } else if (sib.nodeType === 1) {
      const s = sib as Element;
      if (hasControl(s) || /^(br|script|style)$/i.test(s.localName)) return "";
      const t = textWithoutControls(s);
      if (t) return truncate(t);
    }
  }
  return "";
}

export interface ResolvedLabel extends CleanedLabel {
  /** Which resolution step produced it (useful in tests and for debugging weak labels). */
  source:
    | "labelledby"
    | "label"
    | "aria-label"
    | "legend"
    | "title"
    | "preceding"
    | "placeholder"
    | "name"
    | "none";
}

const done = (raw: string, source: ResolvedLabel["source"]): ResolvedLabel => ({
  ...cleanLabel(raw),
  source,
});

/** SPEC §6.2: first non-empty wins. `own` is for checkbox/radio options whose label may follow the control. */
export function resolveLabel(
  el: Element,
  vis: VisibilityOptions,
  opts: { inlineFollowing?: boolean } = {},
): ResolvedLabel {
  const labelledBy = referencedText(el, "aria-labelledby");
  if (labelledBy) return done(labelledBy, "labelledby");
  const fromLabel = collapse(labelElements(el).map(textWithoutControls).join(" "));
  if (fromLabel) return done(fromLabel, "label");
  const aria = collapse(el.getAttribute("aria-label") ?? "");
  if (aria) return done(aria, "aria-label");
  const title = collapse(el.getAttribute("title") ?? "");
  if (title) return done(title, "title");
  if (opts.inlineFollowing) {
    const after = followingText(el);
    if (after) return done(after, "preceding");
  }
  const before = precedingText(el, vis);
  if (before) return done(before, "preceding");
  const placeholder = collapse(el.getAttribute("placeholder") ?? "");
  if (placeholder) return done(placeholder, "placeholder");
  for (const raw of [el.getAttribute("name"), el.id]) {
    if (raw && !looksGenerated(raw)) {
      const t = deCamel(raw);
      if (t) return done(t, "name");
    }
  }
  return { text: "", requiredMark: false, source: "none" };
}

/** Option label for a radio/checkbox: its own label, trailing inline text, then `value`. */
export function optionLabel(el: Element): string {
  const own = explicitLabel(el) || collapse(el.getAttribute("title") ?? "") || followingText(el);
  return cleanLabel(own || el.getAttribute("value") || "").text;
}

/** Legend text of the enclosing fieldset, if any. */
export function legendOf(el: Element): string {
  const fs = el.closest("fieldset");
  const legend = fs?.querySelector(":scope > legend");
  return legend ? textWithoutControls(legend) : "";
}

/** Lowest common ancestor of several elements. */
export function commonAncestor(els: Element[]): Element | null {
  const first = els[0];
  if (!first) return null;
  for (let a: Element | null = first; a; a = a.parentElement) {
    if (els.every((e) => a!.contains(e))) return a;
  }
  return null;
}

/**
 * Label for a group of radios / checkboxes (the question, not the options): enclosing group's own
 * label, then fieldset legend, then text preceding the group, then the control name.
 */
export function groupLabel(
  members: Element[],
  vis: VisibilityOptions,
): ResolvedLabel & { fromLegend: boolean } {
  const lca = commonAncestor(members);
  for (let a: Element | null = lca; a && a !== a.ownerDocument.body; a = a.parentElement) {
    if (a.matches("[role='radiogroup'], [role='group']")) {
      const t = explicitLabel(a) || collapse(a.getAttribute("title") ?? "");
      if (t) return { ...done(t, "aria-label"), fromLegend: false };
    }
    if (a.matches("fieldset")) {
      const t = legendOf(a);
      if (t) return { ...done(t, "legend"), fromLegend: true };
    }
  }
  const legend = members[0] ? legendOf(members[0]) : "";
  if (legend) return { ...done(legend, "legend"), fromLegend: true };
  if (lca) {
    const t = precedingText(lca, vis);
    if (t) return { ...done(t, "preceding"), fromLegend: false };
  }
  const name = members[0]?.getAttribute("name");
  if (name && !looksGenerated(name)) {
    const t = deCamel(name);
    if (t) return { ...done(t, "name"), fromLegend: false };
  }
  return { text: "", requiredMark: false, source: "none", fromLegend: false };
}
