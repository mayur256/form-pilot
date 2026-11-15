/**
 * Multi-step detection (SPEC §9). Watches the page the owner activated for a *step change*: some
 * fields disappeared and new ones appeared (or the URL changed along with the fields). A single
 * conditionally revealed field is not a new step. It only notifies; it never scans into the live
 * registry, fills, or clicks anything.
 */

/** Multiset difference of field signatures. */
export function diffSignatures(prev: readonly string[], next: readonly string[]) {
  const count = (xs: readonly string[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return m;
  };
  const a = count(prev);
  const b = count(next);
  let added = 0;
  let removed = 0;
  for (const [k, n] of b) added += Math.max(0, n - (a.get(k) ?? 0));
  for (const [k, n] of a) removed += Math.max(0, n - (b.get(k) ?? 0));
  return { added, removed };
}

export function isNewStep(
  prev: readonly string[],
  next: readonly string[],
  urlChanged: boolean,
): boolean {
  const { added, removed } = diffSignatures(prev, next);
  if (added > 0 && removed > 0) return true;
  return urlChanged && (added > 0 || removed > 0);
}

export interface WatcherEnv {
  doc: Document;
  win: Window;
  /** Current field signatures, computed without touching the live element registry. */
  collect: () => string[];
  notify: (url: string) => void;
  debounceMs?: number;
}

export interface StepWatcher {
  start(baseline: string[]): void;
  /** The owner re-scanned or filled this step: treat its fields as the new baseline. */
  rebase(signatures: string[]): void;
  stop(): void;
}

const HIGHLIGHT_ATTR = "data-job-autofill-highlight";

export function createStepWatcher(env: WatcherEnv): StepWatcher {
  const { doc, win } = env;
  const debounceMs = env.debounceMs ?? 500;
  let baseline: string[] = [];
  let baselineUrl = win.location.href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  let running = false;
  const cleanups: (() => void)[] = [];

  const evaluate = () => {
    timer = undefined;
    const next = env.collect();
    const urlChanged = win.location.href !== baselineUrl;
    if (isNewStep(baseline, next, urlChanged)) {
      baseline = next;
      baselineUrl = win.location.href;
      env.notify(win.location.href);
    }
  };
  const schedule = () => {
    if (!running) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(evaluate, debounceMs);
  };

  return {
    start(initial) {
      if (running) return;
      running = true;
      baseline = initial;
      baselineUrl = win.location.href;

      observer = new MutationObserver((records) => {
        // Our own highlighting changes `style`; that is not the page moving on.
        const relevant = records.some(
          (r) =>
            !(
              r.type === "attributes" &&
              r.target instanceof Element &&
              r.target.hasAttribute(HIGHLIGHT_ATTR)
            ),
        );
        if (relevant) schedule();
      });
      observer.observe(doc.body ?? doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["hidden", "aria-hidden", "class", "style"],
      });

      // SPA navigation. A patch only sees calls from this JS world; content scripts live in an
      // isolated one, so the Navigation API and DOM events are the real signals (the patch covers
      // same-world callers and tests).
      const history = win.history;
      const origPush = history.pushState;
      const origReplace = history.replaceState;
      const push = origPush.bind(history);
      const replace = origReplace.bind(history);
      history.pushState = (...a: Parameters<History["pushState"]>) => {
        push(...a);
        schedule();
      };
      history.replaceState = (...a: Parameters<History["replaceState"]>) => {
        replace(...a);
        schedule();
      };
      cleanups.push(() => {
        history.pushState = origPush;
        history.replaceState = origReplace;
      });
      for (const type of ["popstate", "hashchange"] as const) {
        win.addEventListener(type, schedule);
        cleanups.push(() => win.removeEventListener(type, schedule));
      }
      const nav = (win as unknown as { navigation?: EventTarget }).navigation;
      if (nav) {
        nav.addEventListener("currententrychange", schedule);
        cleanups.push(() => nav.removeEventListener("currententrychange", schedule));
      }
    },
    rebase(signatures) {
      baseline = signatures;
      baselineUrl = win.location.href;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
    stop() {
      running = false;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      observer?.disconnect();
      for (const c of cleanups.splice(0)) c();
    },
  };
}
