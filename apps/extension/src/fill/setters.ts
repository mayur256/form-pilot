/** Low-level value setters. DOM access is isolated here so the rest of fill/ stays testable. */

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** React/Vue/Angular-safe text write: native setter + input/change/blur (SPEC §8.1). */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  el.focus();
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
}

/** Fallback when a framework reverted the write: per-character key + input events. */
export async function typeValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  delay = 8,
): Promise<void> {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  el.focus();
  const write = (v: string) => (setter ? setter.call(el, v) : (el.value = v));
  write("");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  let acc = "";
  for (const ch of value) {
    acc += ch;
    el.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keypress", { key: ch, bubbles: true }));
    write(acc);
    el.dispatchEvent(new InputEvent("input", { data: ch, inputType: "insertText", bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
    if (delay) await sleep(delay);
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
}

/** Writes text and reads it back; retries with simulated typing if the value did not stick. */
export async function writeText(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  typingDelay = 8,
): Promise<boolean> {
  setNativeValue(el, value);
  if (norm(el.value) === norm(value)) return true;
  await typeValue(el, value, typingDelay);
  return norm(el.value) === norm(value);
}

/** Native <select>: pick by option text or value, set through the native setter, fire change. */
export function setSelect(el: HTMLSelectElement, wanted: string | string[]): boolean {
  const wants = (Array.isArray(wanted) ? wanted : [wanted]).map(norm);
  const matches = Array.from(el.options).filter(
    (o) => wants.includes(norm(o.text)) || wants.includes(norm(o.value)),
  );
  if (matches.length === 0) return false;
  el.focus();
  if (el.multiple) {
    for (const o of Array.from(el.options)) o.selected = matches.includes(o);
  } else {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    const v = matches[0]!.value;
    if (setter) setter.call(el, v);
    else el.value = v;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
  return matches.every((o) => o.selected);
}

/** contenteditable / rich text (SPEC §8.6). */
export function setRichText(el: HTMLElement, value: string): boolean {
  el.focus();
  const sel = el.ownerDocument.getSelection();
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  sel?.removeAllRanges();
  sel?.addRange(range);
  const ok = el.ownerDocument.execCommand?.("insertText", false, value) ?? false;
  if (!ok || norm(el.textContent ?? "") !== norm(value)) el.textContent = value;
  el.dispatchEvent(
    new InputEvent("input", { data: value, inputType: "insertText", bubbles: true }),
  );
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return norm(el.textContent ?? "") === norm(value);
}

/** File input via DataTransfer (SPEC §8.5). */
export function attachFile(
  input: HTMLInputElement,
  bytes: Uint8Array,
  name: string,
  mime: string,
): boolean {
  const dt = new DataTransfer();
  dt.items.add(new File([bytes as BlobPart], name, { type: mime }));
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return (input.files?.length ?? 0) > 0;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ZONE_SEL =
  "[class*='drop' i], [class*='upload' i], [data-dropzone], [data-testid*='upload' i], [role='button'], label";

/** The element a drag-and-drop upload UI wraps around a (usually hidden) file input. */
export function dropZoneFor(input: HTMLInputElement): HTMLElement | null {
  return input.closest<HTMLElement>(ZONE_SEL) ?? input.parentElement;
}

/** dragenter → dragover → drop with the file, as a user dragging it onto the zone would. */
export function dropFile(zone: Element, file: File): void {
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ["dragenter", "dragover", "drop"]) {
    const init = { bubbles: true, cancelable: true, composed: true, dataTransfer: dt };
    const ev =
      typeof DragEvent !== "undefined"
        ? new DragEvent(type, init)
        : Object.assign(new Event(type, init), { dataTransfer: dt });
    // Some DOM implementations ignore `dataTransfer` in the init dictionary.
    if (!(ev as DragEvent).dataTransfer) Object.defineProperty(ev, "dataTransfer", { value: dt });
    zone.dispatchEvent(ev);
  }
}

/**
 * Attach a file the way the page expects (SPEC §8.5). The input's `change` event is tried first; if the
 * input is hidden behind a drop zone and the zone shows no reaction, the same file is dropped on it.
 */
export async function attachFileOrDrop(
  input: HTMLInputElement,
  bytes: Uint8Array,
  name: string,
  mime: string,
  opts: { inputVisible: boolean; sleep?: (ms: number) => Promise<void>; waitMs?: number },
): Promise<boolean> {
  const zone = opts.inputVisible ? null : dropZoneFor(input);
  let reacted = false;
  const observer = zone
    ? new MutationObserver(() => {
        reacted = true;
      })
    : undefined;
  observer?.observe(zone!, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  const file = new File([bytes as BlobPart], name, { type: mime });
  const attached = attachFile(input, bytes, name, mime);
  if (!zone) return attached;
  await (opts.sleep ?? sleep)(opts.waitMs ?? 300);
  observer?.disconnect();
  if (!attached || !reacted) dropFile(zone, file);
  return true;
}
