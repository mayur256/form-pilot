/**
 * Some sites (WP Rocket "delay JavaScript" + Contact Form 7, many SPA hydrations) run their form script
 * late and call `form.reset()` when it initialises, wiping what we just filled. We watch for a script-
 * initiated reset shortly after a fill and re-apply the same values. It never fights the owner: a reset
 * that follows a real click or keypress (the Reset button) is left alone, and each field is repaired at
 * most twice within a limited window.
 */
const WINDOW_MS = 120_000;
const MAX_REPAIRS = 2;
const USER_GESTURE_MS = 1500;

interface Entry {
  el: Element;
  redo: () => Promise<unknown>;
  at: number;
  repairs: number;
}

const entries = new Set<Entry>();
const installed = new WeakSet<Document>();
let lastGesture = -Infinity;
let repairDelayMs = 300;

/** Test hook: shorten the wait for the page's own reset handlers to settle. */
export function setRepairDelay(ms: number): void {
  repairDelayMs = ms;
}

/** Marks a real user action (the listener below calls this for trusted events only). */
export function noteUserGesture(now = Date.now()): void {
  lastGesture = now;
}

export function clearResetGuard(): void {
  entries.clear();
  lastGesture = -Infinity;
}

function install(doc: Document): void {
  if (installed.has(doc)) return;
  installed.add(doc);
  for (const type of ["pointerdown", "click", "keydown"]) {
    doc.addEventListener(type, (e) => e.isTrusted && noteUserGesture(), true);
  }
  doc.addEventListener(
    "reset",
    (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      const byUser = Date.now() - lastGesture < USER_GESTURE_MS;
      const now = Date.now();
      for (const entry of [...entries]) {
        if (now - entry.at > WINDOW_MS || !entry.el.isConnected) {
          entries.delete(entry);
          continue;
        }
        if ((entry.el as HTMLInputElement).form !== form) continue;
        if (byUser) {
          entries.delete(entry); // the owner reset the form on purpose
          continue;
        }
        if (entry.repairs >= MAX_REPAIRS) continue;
        entry.repairs++;
        // The reset itself happens right after this event; wait for the page's own handlers too.
        setTimeout(() => void entry.redo().catch(() => undefined), repairDelayMs);
      }
    },
    true,
  );
}

/** Remember a successfully filled field so it can be re-applied if the page resets its form. */
export function watchFilled(el: Element, redo: () => Promise<unknown>): void {
  install(el.ownerDocument);
  for (const e of entries) if (e.el === el) entries.delete(e);
  entries.add({ el, redo, at: Date.now(), repairs: 0 });
}
