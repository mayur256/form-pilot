/**
 * Hard rule 1: the extension never submits. Every programmatic click in `src/fill/` goes through
 * `safeClick`, which refuses submit-type controls and anything whose own text looks like a submit
 * action. A refusal is not an error: the field is flagged for manual entry.
 */
export const FORBIDDEN_CLICK = /submit|apply|send application/i;

const SUBMIT_INPUT_TYPES = new Set(["submit", "image", "button", "reset"]);

function ownText(el: Element): string {
  const parts: (string | null | undefined)[] = [
    el.getAttribute("aria-label"),
    el.getAttribute("title"),
    el.getAttribute("alt"),
    el.getAttribute("value"),
  ];
  if (el instanceof HTMLInputElement) {
    for (const l of Array.from(el.labels ?? [])) parts.push(l.textContent);
  } else {
    parts.push(el.textContent);
  }
  return parts.filter(Boolean).join(" ").slice(0, 300);
}

/** True when clicking `el` could submit a form or applies an application. */
export function isForbiddenClickTarget(el: Element): boolean {
  if (el instanceof HTMLInputElement && SUBMIT_INPUT_TYPES.has(el.type)) return true;
  if (el instanceof HTMLButtonElement && el.type !== "button") return true; // submit (default) / reset
  return FORBIDDEN_CLICK.test(ownText(el));
}

export class ForbiddenClickError extends Error {
  constructor() {
    super("Refused to click a control that looks like Submit/Apply.");
    this.name = "ForbiddenClickError";
  }
}

/** The only way fill code may click. Throws instead of clicking a forbidden target. */
export function safeClick(el: HTMLElement): void {
  if (isForbiddenClickTarget(el)) throw new ForbiddenClickError();
  el.click();
}
