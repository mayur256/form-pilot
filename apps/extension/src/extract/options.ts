import { cleanLabel, collapse } from "./text";

const PLACEHOLDER_OPTION =
  /^\s*(?:[-–—.\s]*|(?:[-–—]+\s*)?(?:please\s+)?(?:select|choose|pick)\b.*|none selected)\s*$/i;

/**
 * True for "Select…", "-- Choose --", empty entries etc. (SPEC §6.3). Most real pages write
 * `<option>Select…</option>` with no `value`, and the DOM then reports the text as the value, so a
 * value equal to the text counts as "no explicit value".
 */
export function isPlaceholderOption(text: string, value: string): boolean {
  const t = collapse(text);
  if (!t) return true;
  return (value === "" || collapse(value) === t) && PLACEHOLDER_OPTION.test(t);
}

export function selectOptions(select: HTMLSelectElement): string[] {
  return [...select.options]
    .filter((o) => !(o.disabled && o.hidden))
    .map((o) => ({ text: collapse(o.textContent ?? ""), value: o.value }))
    .filter((o) => !isPlaceholderOption(o.text, o.value))
    .map((o) => o.text);
}

export function datalistOptions(input: HTMLInputElement): string[] | undefined {
  const id = input.getAttribute("list");
  if (!id) return undefined;
  const root = input.getRootNode() as Document | ShadowRoot;
  const dl = root.getElementById?.(id);
  if (!dl) return undefined;
  const opts = [...dl.querySelectorAll("option")]
    .map((o) => collapse(o.getAttribute("label") || o.getAttribute("value") || o.textContent || ""))
    .filter(Boolean);
  return opts.length ? opts : undefined;
}

/** `[role=option]` texts of an ARIA listbox. */
export function ariaOptions(listbox: Element): string[] {
  return [...listbox.querySelectorAll("[role='option']")]
    .map((o) => cleanLabel(o.getAttribute("aria-label") || o.textContent || "").text)
    .filter(Boolean);
}

/** Listbox popup a combobox points at via aria-controls / aria-owns, if it is already in the DOM. */
export function controlledListbox(combobox: Element): Element | null {
  const root = combobox.getRootNode() as Document | ShadowRoot;
  const ids =
    `${combobox.getAttribute("aria-controls") ?? ""} ${combobox.getAttribute("aria-owns") ?? ""}`
      .split(/\s+/)
      .filter(Boolean);
  for (const id of ids) {
    const el = root.getElementById?.(id);
    if (el) return el;
  }
  return null;
}
