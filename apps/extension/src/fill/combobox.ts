import { matchOption, normalize } from "@job-autofill/shared";
import { isPlaceholderOption } from "../extract/options";
import { isVisible } from "../extract/visibility";
import { safeClick } from "./guard";
import { sleep as realSleep, typeValue } from "./setters";

/**
 * Generic combobox / dropdown driver (SPEC §8.3, D-006): open → read options → pick → verify.
 * Works on unknown sites by looking at roles and behavior, not site-specific markup. It only ever
 * picks an option whose text matches the requested value (exact → loose → fuzzy ≥ 0.85) and never
 * clicks outside the widget; failures press Escape and report, so the owner finishes by hand.
 */
export interface ComboEnv {
  sleep?: (ms: number) => Promise<void>;
  /** Disable only under happy-dom, which has no layout engine. */
  checkSize?: boolean;
  /** Time to wait for a popup after each open strategy. */
  openWaitMs?: number;
  /** Time for the widget to settle after a click or typing. */
  settleMs?: number;
}

export type ComboResult =
  { status: "filled"; chosen: string } | { status: "failed"; detail: string };

const OPTION_SEL = [
  "[role='option']",
  "[role='menuitemradio']",
  "[data-automation-id*='promptOption']",
  "[class*='__option']",
  "[class*='-option']:not([class*='-options'])",
].join(",");
const POPUP_SEL = "[role='listbox'], [role='menu'], [role='tree']";
const MAX_OPTIONS = 500;
const MAX_SCROLL_STEPS = 80;

const cfg = (env: ComboEnv) => ({
  sleep: env.sleep ?? realSleep,
  checkSize: env.checkSize ?? true,
  openWaitMs: env.openWaitMs ?? 700,
  settleMs: env.settleMs ?? 120,
});
type Cfg = ReturnType<typeof cfg>;

const collapse = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const vis = (el: Element, c: Cfg) => isVisible(el, { checkSize: c.checkSize });

function searchRoots(el: Element): ParentNode[] {
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? [el.ownerDocument, root] : [el.ownerDocument];
}

const queryAll = (el: Element, sel: string): Element[] =>
  searchRoots(el).flatMap((r) => [...r.querySelectorAll(sel)]);

/** Elements that could be (part of) an open popup, visible right now. */
function visiblePopupParts(el: Element, c: Cfg): Set<Element> {
  return new Set(queryAll(el, `${POPUP_SEL}, ${OPTION_SEL}, ul, ol`).filter((x) => vis(x, c)));
}

function controlledPopup(el: Element): Element | null {
  const ids = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`
    .split(/\s+/)
    .filter(Boolean);
  for (const id of ids) {
    for (const r of searchRoots(el)) {
      const hit = (r as Document | ShadowRoot).getElementById?.(id);
      if (hit) return hit;
    }
  }
  return null;
}

/** The popup that opened: the controlled listbox, else a newly visible listbox, else the parent of new options. */
function findPopup(el: Element, before: Set<Element>, c: Cfg): Element | null {
  const controlled = controlledPopup(el);
  if (controlled && vis(controlled, c) && optionElements(controlled, c).length > 0)
    return controlled;
  const now = visiblePopupParts(el, c);
  const fresh = [...now].filter((x) => !before.has(x));
  const listbox = fresh.find((x) => x.matches(POPUP_SEL));
  if (listbox) return listbox;
  const freshOption = fresh.find((x) => x.matches(OPTION_SEL));
  if (freshOption) return freshOption.closest(POPUP_SEL) ?? freshOption.parentElement;
  const list = fresh.find((x) => x.matches("ul, ol") && x.querySelector("li"));
  if (list) return list;
  if (el.getAttribute("aria-expanded") === "true") {
    const any = [...now].find((x) => x.matches(POPUP_SEL));
    if (any) return any;
  }
  return null;
}

interface Opt {
  el: Element;
  text: string;
}

function optionElements(popup: Element, c: Cfg): Opt[] {
  let els = [...popup.querySelectorAll(OPTION_SEL)];
  if (els.length === 0) els = [...popup.querySelectorAll("li, [role='listitem']")];
  if (els.length === 0 && popup.matches(OPTION_SEL)) els = [popup];
  return els
    .filter((o) => vis(o, c) && o.getAttribute("aria-disabled") !== "true")
    .map((o) => ({ el: o, text: collapse(o.getAttribute("aria-label") || o.textContent) }))
    .filter((o) => o.text !== "" && !isPlaceholderOption(o.text, ""));
}

const scrollable = (p: Element) => p.scrollHeight > p.clientHeight + 2;

function scrollContainer(popup: Element): Element {
  for (let n: Element | null = popup; n; n = n.parentElement) if (scrollable(n)) return n;
  return popup;
}

/** All option texts, scrolling virtualized lists. Leaves the list scrolled back to the top. */
async function readAll(popup: Element, c: Cfg): Promise<string[]> {
  const seen = new Map<string, true>();
  const take = () => {
    let added = 0;
    for (const o of optionElements(popup, c)) {
      if (!seen.has(o.text) && seen.size < MAX_OPTIONS) {
        seen.set(o.text, true);
        added++;
      }
    }
    return added;
  };
  take();
  const sc = scrollContainer(popup);
  if (scrollable(sc)) {
    let idle = 0;
    for (let i = 0; i < MAX_SCROLL_STEPS && idle < 2 && seen.size < MAX_OPTIONS; i++) {
      sc.scrollTop += Math.max(40, sc.clientHeight * 0.8);
      await c.sleep(30);
      idle = take() === 0 ? idle + 1 : 0;
    }
    sc.scrollTop = 0;
  }
  return [...seen.keys()];
}

/** Finds the live element for an option text, scrolling virtualized lists to render it. */
async function findOption(popup: Element, text: string, c: Cfg): Promise<Element | undefined> {
  const look = () => optionElements(popup, c).find((o) => o.text === text)?.el;
  const direct = look();
  if (direct) return direct;
  const sc = scrollContainer(popup);
  if (!scrollable(sc)) return undefined;
  sc.scrollTop = 0;
  for (let i = 0; i < MAX_SCROLL_STEPS; i++) {
    sc.scrollTop += Math.max(40, sc.clientHeight * 0.8);
    await c.sleep(30);
    const hit = look();
    if (hit) return hit;
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1) break;
  }
  return undefined;
}

// ── synthetic input ───────────────────────────────────────────────────────────
function mouse(el: Element, type: string): void {
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: el.ownerDocument.defaultView,
  };
  if (type.startsWith("pointer") && typeof PointerEvent !== "undefined") {
    el.dispatchEvent(new PointerEvent(type, { ...init, pointerType: "mouse", isPrimary: true }));
  } else {
    el.dispatchEvent(new MouseEvent(type, init));
  }
}

/** Many libraries open on mousedown, others on click: send the whole press, click guarded. */
function press(el: Element): void {
  mouse(el, "pointerdown");
  mouse(el, "mousedown");
  mouse(el, "pointerup");
  mouse(el, "mouseup");
  if (el instanceof HTMLElement) safeClick(el);
}

function key(el: Element, k: string): void {
  const init = {
    key: k,
    code: k === " " ? "Space" : k,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  el.dispatchEvent(new KeyboardEvent("keydown", init));
  el.dispatchEvent(new KeyboardEvent("keyup", init));
}

const CONTROL_SEL =
  "[class*='control'], [class*='select'], [class*='dropdown'], [class*='combobox'], [data-automation-id]";
const CHEVRON_SEL =
  "[class*='indicator'], [class*='arrow'], [class*='chevron'], [class*='toggle'], [class*='caret'], button";

type Strategy = (el: Element) => void;
const STRATEGIES: Strategy[] = [
  (el) => {
    if (el instanceof HTMLElement) el.focus();
    press(el);
  },
  (el) => {
    const wrap = el.closest(CONTROL_SEL) ?? el.parentElement;
    if (wrap && wrap !== el) press(wrap);
  },
  (el) => {
    const chev = [...(el.parentElement?.querySelectorAll(CHEVRON_SEL) ?? [])].find(
      (x) => x !== el && !x.contains(el),
    );
    if (chev) press(chev);
  },
  (el) => {
    if (el instanceof HTMLElement) el.focus();
    key(el, "ArrowDown");
    key(el, "Enter");
    key(el, " ");
  },
];

async function waitFor<T>(
  probe: () => T | null | undefined,
  ms: number,
  c: Cfg,
): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v) return v;
    if (Date.now() >= end) return null;
    await c.sleep(40);
  }
}

/** Tries each open strategy in turn until a popup with options appears. */
async function open(el: Element, before: Set<Element>, c: Cfg): Promise<Element | null> {
  const existing = findPopup(el, before, c);
  if (existing && el.getAttribute("aria-expanded") === "true") return existing;
  for (const strategy of STRATEGIES) {
    try {
      strategy(el);
    } catch {
      continue; // e.g. the guard refused a submit-like control: try the next way
    }
    const popup = await waitFor(
      () => {
        const p = findPopup(el, before, c);
        return p && optionElements(p, c).length > 0 ? p : null;
      },
      c.openWaitMs,
      c,
    );
    if (popup) return popup;
    // A searchable box can open empty until typed into: accept an empty open popup too.
    const empty = findPopup(el, before, c);
    if (empty) return empty;
  }
  return null;
}

/**
 * Close the popup: Escape first; if something that opened is still showing, click the trigger again
 * (a toggle). Never clicks anywhere else, since that could hit Submit.
 */
async function close(el: Element, before: Set<Element>, c: Cfg): Promise<void> {
  const stillOpen = () => [...visiblePopupParts(el, c)].some((x) => !before.has(x));
  key(el, "Escape");
  const active = el.ownerDocument.activeElement;
  if (active && active !== el) key(active, "Escape");
  await c.sleep(40);
  if (stillOpen()) {
    try {
      press(el);
    } catch {
      /* the guard refused: leave it for the owner */
    }
    await c.sleep(c.settleMs / 2);
  }
  if (el instanceof HTMLElement) el.blur();
}

function searchInput(el: Element, popup: Element | null): HTMLInputElement | undefined {
  if (el instanceof HTMLInputElement && !el.readOnly && ["text", "search", ""].includes(el.type))
    return el;
  const inside = popup?.querySelector(
    "input[type='search'], input[type='text'], input:not([type])",
  );
  if (inside instanceof HTMLInputElement) return inside;
  const near = el
    .closest(CONTROL_SEL)
    ?.querySelector("input[type='search'], input[type='text'], input:not([type])");
  return near instanceof HTMLInputElement ? near : undefined;
}

/** What the widget now displays, from narrow sources only so an open in-place list can't fool us. */
function displayed(el: Element, c: Cfg): string[] {
  const out: string[] = [];
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) out.push(el.value);
  if (!(el instanceof HTMLInputElement)) out.push(el.textContent ?? "");
  const wrap = el.closest(CONTROL_SEL) ?? el.parentElement;
  if (wrap) {
    for (const v of wrap.querySelectorAll(
      "[class*='single-value'], [class*='selected'], [class*='value'], [class*='chip'], [class*='tag']",
    )) {
      out.push(v.textContent ?? "");
    }
    for (const h of wrap.querySelectorAll("input[type='hidden']"))
      out.push((h as HTMLInputElement).value);
    if (visiblePopupParts(el, c).size === 0) out.push(wrap.textContent ?? "");
  }
  const active = el.getAttribute("aria-activedescendant");
  if (active) out.push(el.ownerDocument.getElementById(active)?.textContent ?? "");
  return out.map(collapse).filter(Boolean);
}

function verified(el: Element, chosen: string, c: Cfg): boolean {
  const want = normalize(chosen);
  return displayed(el, c).some((d) => {
    const nd = normalize(d);
    return nd === want || nd.includes(want) || matchOption(d, [chosen]) !== undefined;
  });
}

/** Phase 1 of the two-phase protocol (SPEC §6.3): open, read the options, close. Selects nothing. */
export async function readComboboxOptions(
  el: Element,
  env: ComboEnv = {},
): Promise<string[] | undefined> {
  const c = cfg(env);
  const before = visiblePopupParts(el, c);
  try {
    const popup = await open(el, before, c);
    if (!popup) return undefined;
    const options = await readAll(popup, c);
    return options.length > 0 ? options : undefined;
  } finally {
    await close(el, before, c);
  }
}

async function pickOnce(
  el: Element,
  wanted: string,
  before: Set<Element>,
  c: Cfg,
): Promise<ComboResult & { retry: boolean }> {
  const refind = (prev: Element | null) =>
    prev && prev.isConnected && vis(prev, c) ? prev : findPopup(el, before, c);
  const withOptions = () => {
    const p = findPopup(el, before, c);
    return p && optionElements(p, c).length > 0 ? p : null;
  };

  let popup = await open(el, before, c);
  let texts = popup ? await readAll(popup, c) : [];
  let best = matchOption(wanted, texts);

  if (!best) {
    // Typeahead / async lists (no options until you type): filter by typing, wait, read again.
    const box = searchInput(el, popup);
    if (box) {
      await typeValue(box, wanted, 0);
      await c.sleep(c.settleMs);
      popup = await waitFor(withOptions, c.openWaitMs * 2, c);
      texts = popup ? await readAll(popup, c) : [];
      best = matchOption(wanted, texts);
    }
  }
  if (!popup) return { status: "failed", detail: "Could not open the dropdown", retry: true };
  if (!best)
    return { status: "failed", detail: "No matching option in the dropdown", retry: false };

  const live = refind(popup);
  const target = live ? await findOption(live, best, c) : undefined;
  if (!target)
    return {
      status: "failed",
      detail: "Option disappeared before it could be picked",
      retry: true,
    };
  try {
    press(target);
  } catch {
    return {
      status: "failed",
      detail: "Refused to click an option that looks like Submit/Apply",
      retry: false,
    };
  }
  await c.sleep(c.settleMs);
  if (verified(el, best, c)) return { status: "filled", chosen: best, retry: false };
  return { status: "failed", detail: "The page did not show the chosen option", retry: true };
}

/** Phase 2: pick `wanted` (matched against the live options), verify, retry once, then flag. */
export async function selectComboboxOption(
  el: Element,
  wanted: string,
  env: ComboEnv = {},
): Promise<ComboResult> {
  const c = cfg(env);
  let last: ComboResult = { status: "failed", detail: "Dropdown not handled" };
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = visiblePopupParts(el, c);
    const r = await pickOnce(el, wanted, before, c);
    if (r.status === "filled") {
      await close(el, before, c); // selection normally closes it; this only acts if something lingers
      return { status: "filled", chosen: r.chosen };
    }
    last = { status: "failed", detail: r.detail };
    await close(el, before, c);
    if (!r.retry) break;
  }
  return last;
}
