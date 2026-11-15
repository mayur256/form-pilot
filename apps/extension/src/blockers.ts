import { isVisible } from "./extract/visibility";

/**
 * Hard rule 7 / SPEC §1, §18: pages that need the owner (sign-in, account creation, CAPTCHA) pause
 * the flow. We only *detect* them; nothing here ever interacts with, solves or evades them.
 */
export type BlockerKind = "captcha" | "login" | "account_creation";

const CAPTCHA_SEL = [
  "iframe[src*='recaptcha' i]",
  "iframe[src*='hcaptcha' i]",
  "iframe[src*='turnstile' i]",
  "iframe[src*='captcha' i]",
  "iframe[title*='captcha' i]",
  ".g-recaptcha",
  ".h-captcha",
  ".cf-turnstile",
  "[data-sitekey]",
  "[id*='captcha' i]",
].join(",");

/** reCAPTCHA v3 / invisible badges are always present and don't ask anything of the user. */
const PASSIVE = ".grecaptcha-badge, .grecaptcha-logo, [class*='badge' i]";

/** A password field that is being *created* (sign-up), not entered (sign-in). */
const CREATING_RE =
  /confirm|re-?enter|repeat|verify|retype|create (a )?password|choose (a )?password|new password|set (a |your )?password/i;

function labelText(el: Element): string {
  const doc = el.ownerDocument;
  const id = el.getAttribute("id");
  const byFor = id ? doc.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : "";
  const labelled = el
    .getAttribute("aria-labelledby")
    ?.split(/\s+/)
    .map((i) => doc.getElementById(i)?.textContent ?? "")
    .join(" ");
  return [
    byFor,
    el.closest("label")?.textContent,
    labelled,
    el.getAttribute("aria-label"),
    el.getAttribute("placeholder"),
    el.getAttribute("name"),
    id,
  ]
    .filter(Boolean)
    .join(" ");
}

export function detectBlockers(
  doc: Document,
  opts: { checkSize: boolean } = { checkSize: true },
): BlockerKind[] {
  const found = new Set<BlockerKind>();
  const visible = (el: Element) => isVisible(el, { checkSize: opts.checkSize });

  for (const el of doc.querySelectorAll(CAPTCHA_SEL)) {
    if (el instanceof HTMLInputElement && el.type === "hidden") continue;
    if (el instanceof HTMLTextAreaElement) continue; // g-recaptcha-response is hidden plumbing
    if (el.closest(PASSIVE)) continue;
    if (visible(el)) {
      found.add("captcha");
      break;
    }
  }

  const passwords = [...doc.querySelectorAll<HTMLInputElement>("input[type='password']")].filter(
    (p) => !p.readOnly && !p.disabled && visible(p),
  );
  if (passwords.length >= 2) {
    found.add("account_creation");
  } else if (passwords.length === 1) {
    const p = passwords[0]!;
    const creating = p.autocomplete === "new-password" || CREATING_RE.test(labelText(p));
    found.add(creating ? "account_creation" : "login");
  }
  return [...found];
}

export const BLOCKER_ADVICE: Record<BlockerKind, string> = {
  captcha:
    "A CAPTCHA is on this page. Solve it yourself (Job Autofill never does), then press Re-scan.",
  login: "This page asks you to sign in. Sign in yourself, then press Re-scan.",
  account_creation:
    "This page asks you to create an account. Do that yourself, then press Re-scan.",
};
