import { textWithoutControls } from "./label";
import { truncate } from "./text";
import { isVisible, type VisibilityOptions } from "./visibility";

export interface Candidate {
  el: Element;
  /** Nearest preceding visible heading in document order. */
  heading: string;
  /** Legend of the enclosing fieldset, if any. */
  legend: string;
}

export interface WalkResult {
  candidates: Candidate[];
  /** Custom elements with an empty light DOM and no readable shadow root (probably closed). */
  unreadableShadowHosts: number;
}

const EXCLUDED_INPUT_TYPES = new Set([
  "hidden",
  "submit",
  "button",
  "image",
  "reset",
  "password",
  "color",
]);
const HEADING = "h1, h2, h3, h4, h5, h6, [role='heading']";
const CUSTOM_ROLES = new Set(["combobox", "listbox", "radiogroup", "checkbox", "textbox"]);

/** Shadow root of `el`, reading closed roots too when the extension API is available (content scripts only). */
export function shadowRootOf(el: Element): ShadowRoot | null {
  const dom = (
    globalThis as unknown as {
      chrome?: { dom?: { openOrClosedShadowRoot?: (e: HTMLElement) => ShadowRoot | null } };
    }
  ).chrome?.dom;
  return dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? el.shadowRoot ?? null;
}

/** SPEC §6.1 candidate selectors (before visibility filtering and de-duplication). */
export function isCandidateElement(el: Element): boolean {
  const tag = el.localName;
  if (tag === "input") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !EXCLUDED_INPUT_TYPES.has(type) && !(el as HTMLInputElement).disabled;
  }
  if (tag === "select" || tag === "textarea") return !(el as HTMLSelectElement).disabled;
  const ce = el.getAttribute("contenteditable");
  if (ce !== null && ce !== "false") return true;
  const role = el.getAttribute("role");
  return role !== null && CUSTOM_ROLES.has(role);
}

function visibleForField(el: Element, vis: VisibilityOptions): boolean {
  const type = el instanceof HTMLInputElement ? el.type : "";
  if (type === "file") return isVisible(el, { ...vis, ignoreSelf: true });
  if (isVisible(el, vis)) return true;
  if (type === "radio" || type === "checkbox") {
    // Custom-styled controls: the native input is invisible but its label is what the user sees.
    const label =
      el.closest("label") ??
      (el.id
        ? (el.getRootNode() as Document | ShadowRoot).querySelector(
            `label[for="${el.id.replace(/"/g, '\\"')}"]`,
          )
        : null);
    return label ? isVisible(label, vis) : false;
  }
  return false;
}

/**
 * Walks `root` in document order, descending into shadow roots, and returns visible form-field
 * candidates with the heading/legend context in effect at each one (SPEC §6.1, §6.2.1).
 */
export function walk(root: Document | ShadowRoot | Element, vis: VisibilityOptions): WalkResult {
  const candidates: Candidate[] = [];
  let heading = "";
  let unreadable = 0;
  const consumed = new Set<Element>();

  const visit = (node: Element, legend: string): void => {
    if (node.matches(HEADING) && isVisible(node, vis)) {
      const t = truncate(textWithoutControls(node));
      if (t) heading = t;
    }
    let nextLegend = legend;
    if (node.localName === "fieldset") {
      const lg = node.querySelector(":scope > legend");
      nextLegend = lg ? truncate(textWithoutControls(lg)) : legend;
    }

    if (!consumed.has(node) && isCandidateElement(node)) {
      if (node.getAttribute("role") === "combobox" && node.localName !== "input") {
        // ARIA 1.1 pattern: container with role=combobox wrapping its textbox; the container is the field.
        node.querySelectorAll("input, [role='textbox']").forEach((inner) => consumed.add(inner));
      }
      const inCombobox = node.localName === "input" && node.closest("[role='combobox']:not(input)");
      if (!inCombobox && visibleForField(node, vis))
        candidates.push({ el: node, heading, legend: nextLegend });
    }

    const shadow = shadowRootOf(node);
    if (shadow) {
      for (const child of shadow.children) visit(child, nextLegend);
    } else if (
      node.localName.includes("-") &&
      node.childNodes.length === 0 &&
      customElements.get(node.localName)
    ) {
      unreadable++;
    }
    for (const child of node.children) visit(child, nextLegend);
  };

  const start = root instanceof Element ? [root] : [...root.children];
  for (const el of start) visit(el, "");
  return { candidates, unreadableShadowHosts: unreadable };
}
