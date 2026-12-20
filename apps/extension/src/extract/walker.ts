import { textWithoutControls } from "./label";
import { truncate } from "./text";
import { enhancedCompanion, isEnhancedWidgetPart } from "./enhanced";
import { isVisible, type VisibilityOptions } from "./visibility";
import { isDropzoneHiddenInput } from "./dropzone";
import { isSiteLanguageSwitcher } from "./site-chrome";

export interface Candidate {
  el: Element;
  /** Nearest preceding visible heading in document order. */
  heading: string;
  /** Legends of enclosing fieldsets, outermost first. */
  legends: string[];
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
  try {
    return dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? el.shadowRoot ?? null;
  } catch {
    // The API only accepts HTML elements and throws for others (SVG icons, MathML, …); one such
    // element must not abort the whole scan.
    return el.shadowRoot ?? null;
  }
}

/** SPEC §6.1 candidate selectors (before visibility filtering and de-duplication). */
export function isCandidateElement(el: Element): boolean {
  const tag = el.localName;
  if (isSiteLanguageSwitcher(el) || isDropzoneHiddenInput(el)) return false;
  if (tag !== "select" && isEnhancedWidgetPart(el)) return false;
  if (tag === "input") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !EXCLUDED_INPUT_TYPES.has(type) && !(el as HTMLInputElement).disabled;
  }
  if (tag === "select" || tag === "textarea") return !(el as HTMLSelectElement).disabled;
  const ce = el.getAttribute("contenteditable");
  if (ce !== null && ce !== "false") return true;
  const role = el.getAttribute("role");
  if (role === "radiogroup")
    return (
      el.querySelector("[role='radio']") !== null ||
      el.querySelector("input[type='radio']") === null
    );
  if (role !== null && CUSTOM_ROLES.has(role)) return role !== "listbox" || !isControlledPopup(el);
  // Dropdown triggers that are plain buttons (Workday and similar): <button aria-haspopup="listbox">
  return (
    el.getAttribute("aria-haspopup") === "listbox" &&
    (el.localName === "button" || role === "button")
  );
}

const controlledIdsCache = new WeakMap<Node, Set<string>>();

/** A listbox that some combobox/trigger points at via aria-controls/aria-owns is its popup, not a field. */
function isControlledPopup(listbox: Element): boolean {
  const root = listbox.getRootNode();
  let ids = controlledIdsCache.get(root);
  if (!ids) {
    ids = new Set();
    (root as Document | ShadowRoot)
      .querySelectorAll("[aria-controls], [aria-owns]")
      .forEach((n) => {
        for (const v of [n.getAttribute("aria-controls"), n.getAttribute("aria-owns")])
          v?.split(/\s+/).forEach((id) => id && ids!.add(id));
      });
    controlledIdsCache.set(root, ids);
  }
  return listbox.id !== "" && ids.has(listbox.id);
}

/** Drop cached lookups at the start of every scan. */
export function resetWalkerCaches(root: Node): void {
  controlledIdsCache.delete(root);
}

function visibleForField(el: Element, vis: VisibilityOptions): boolean {
  const type = el instanceof HTMLInputElement ? el.type : "";
  if (type === "file") return isVisible(el, { ...vis, ignoreSelf: true });
  const companion = enhancedCompanion(el);
  if (companion) {
    // Select2 & co: the native select is hidden on purpose; the widget beside it is what's shown.
    return isVisible(companion, vis) && isVisible(el, { ...vis, ignoreSelf: true });
  }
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

  const visit = (node: Element, legends: string[]): void => {
    if (node.matches(HEADING) && isVisible(node, vis)) {
      const t = truncate(textWithoutControls(node));
      if (t) heading = t;
    }
    let nextLegends = legends;
    if (node.localName === "fieldset") {
      const lg = node.querySelector(":scope > legend");
      const text = lg ? truncate(textWithoutControls(lg)) : "";
      if (text) nextLegends = [...legends, text];
    }

    if (!consumed.has(node) && isCandidateElement(node)) {
      if (node.getAttribute("role") === "combobox" && node.localName !== "input") {
        // ARIA 1.1 pattern: container with role=combobox wrapping its textbox; the container is the field.
        node.querySelectorAll("input, [role='textbox']").forEach((inner) => consumed.add(inner));
      }
      const inCombobox = node.localName === "input" && node.closest("[role='combobox']:not(input)");
      if (!inCombobox && visibleForField(node, vis))
        candidates.push({ el: node, heading, legends: nextLegends });
    }

    const shadow = shadowRootOf(node);
    if (shadow) {
      for (const child of shadow.children) visit(child, nextLegends);
    } else if (
      node.localName.includes("-") &&
      node.childNodes.length === 0 &&
      customElements.get(node.localName)
    ) {
      unreadable++;
    }
    for (const child of node.children) visit(child, nextLegends);
  };

  const start = root instanceof Element ? [root] : [...root.children];
  for (const el of start) visit(el, []);
  return { candidates, unreadableShadowHosts: unreadable };
}
