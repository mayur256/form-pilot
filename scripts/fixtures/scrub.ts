import * as cheerio from "cheerio";

/**
 * Turns a saved real page into a safe, static, offline fixture (rule 5): no scripts, no network
 * references, no prefilled values, no tokens, and every known real identifier replaced by the fake
 * person's. It never keeps the identifiers it scrubbed; callers pass them in at runtime.
 */
export const FAKE = {
  fullName: "Jane Q. Example",
  firstName: "Jane",
  lastName: "Example",
  email: "jane.example@example.com",
  phone: "+1 555 010 0199",
  city: "Springfield",
  url: "https://example.com/jane",
};

export interface Secret {
  value: string;
  /** What to write instead (a fake of the same kind, so surrounding text still reads naturally). */
  as: string;
}

export interface Identity {
  /** Strings to remove wherever they occur (case-insensitive): names, email, phone, city, profile URLs. */
  secrets: (string | Secret)[];
}

export interface SecretMatcher {
  re: RegExp;
  replacement: Map<string, string>;
}

function buildMatcher(secrets: (string | Secret)[]): SecretMatcher | undefined {
  const items = secrets
    .map((s) =>
      typeof s === "string"
        ? { value: s.trim(), as: FAKE.fullName }
        : { value: s.value.trim(), as: s.as },
    )
    .filter((s) => s.value.length >= 3)
    .sort((a, b) => b.value.length - a.value.length);
  if (items.length === 0) return undefined;
  return {
    re: new RegExp(items.map((s) => escapeRe(s.value)).join("|"), "gi"),
    replacement: new Map(items.map((s) => [s.value.toLowerCase(), s.as])),
  };
}

export interface ScrubReport {
  emailsReplaced: number;
  phonesReplaced: number;
  identifiersReplaced: number;
  valuesCleared: number;
  scriptsRemoved: number;
  /** Anything still suspicious after scrubbing; intake refuses to write when `leaks` is non-empty. */
  leaks: string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/**
 * Phone-like numbers, structurally (not "any long digit run", which hits job IDs, CSS z-index values,
 * framework attribute names and UUID fragments):
 *  A) international: +<digits with separators>
 *  B) formatted national: three groups joined by space / dot / dash, e.g. (555) 123-4567
 *  C) bare 10-digit mobile starting 6-9 (India), not glued to other word characters or URL punctuation
 */
const PHONE_RE =
  /(?<![\w/])\+\d[\d\s().-]{7,}\d|(?<![\w/.-])\(?\d{2,4}\)?[\s.-]\d{3,4}[\s.-]\d{3,4}(?![\w-])|(?<![\w/.:=#-])[6-9]\d{9}(?![\w-])/g;
const TOKENISH_ATTR = /token|csrf|nonce|session|auth|secret|key|signature|sig$/i;
const LONG_TOKEN = /[A-Za-z0-9_+/=-]{24,}/;
const KEEP_EMAIL_DOMAIN = /@example\.(com|org|net)$/i;
const TEXT_LIKE_INPUTS = new Set([
  "",
  "text",
  "email",
  "tel",
  "url",
  "number",
  "search",
  "password",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

const digits = (s: string) => s.replace(/\D/g, "").length;

function scrubText(
  text: string,
  secrets: SecretMatcher | undefined,
  counts: { emails: number; phones: number; ids: number },
): string {
  // Emails and phones first, so a secret that is part of an email can't leave a mangled address.
  let out = text.replace(EMAIL_RE, (m) => {
    if (KEEP_EMAIL_DOMAIN.test(m)) return m;
    counts.emails++;
    return FAKE.email;
  });
  out = out.replace(PHONE_RE, (m) => {
    if (digits(m) < 10) return m; // dates, short numbers
    if (/^\d{4}-\d{2}-\d{2}/.test(m.trim())) return m;
    counts.phones++;
    return FAKE.phone;
  });
  if (secrets) {
    out = out.replace(secrets.re, (m) => {
      counts.ids++;
      return secrets.replacement.get(m.toLowerCase()) ?? FAKE.fullName;
    });
  }
  return out;
}

export function scrubHtml(html: string, identity: Identity): { html: string; report: ScrubReport } {
  const $ = cheerio.load(html);
  const counts = { emails: 0, phones: 0, ids: 0 };
  let valuesCleared = 0;
  let scriptsRemoved = 0;

  const secretsRe = buildMatcher(identity.secrets);

  // 1. Static snapshot: nothing may execute, load, or phone home.
  // Chrome saves shadow roots as <template shadowrootmode>; they hold real fields, so keep them.
  const REMOVABLE =
    "script, noscript, template:not([shadowrootmode]):not([shadowroot]), base, object, embed";
  scriptsRemoved += $(REMOVABLE).length;
  $(REMOVABLE).remove();
  $("link").each((_, el) => {
    const rel = ($(el).attr("rel") ?? "").toLowerCase();
    if (rel !== "stylesheet") $(el).remove();
    else $(el).remove(); // intake inlines local CSS first; any leftover (remote) link is dropped
  });
  $("meta").each((_, el) => {
    const name = (
      $(el).attr("name") ??
      $(el).attr("property") ??
      $(el).attr("http-equiv") ??
      ""
    ).toLowerCase();
    if (!/^(viewport|description|og:title|og:site_name|application-name)$/.test(name))
      $(el).remove();
  });
  $("*")
    .contents()
    .each((_, node) => {
      if (node.type === "comment") $(node).remove();
    });
  $("svg").each((_, el) => {
    $(el).empty(); // icons carry no labels; their paths are only weight
  });

  // 2. Attributes.
  $("*").each((_, el) => {
    const $el = $(el);
    const attribs = { ...(el as unknown as { attribs: Record<string, string> }).attribs };
    for (const [name, value] of Object.entries(attribs)) {
      const lower = name.toLowerCase();
      if (
        lower.startsWith("on") ||
        lower === "nonce" ||
        lower === "integrity" ||
        lower === "crossorigin"
      ) {
        $el.removeAttr(name);
        continue;
      }
      if (["src", "srcset", "poster", "data-src", "data-srcset"].includes(lower)) {
        // Local iframe documents are rewritten by intake before scrubbing; everything else is dropped.
        const isFrame = String($el.prop("tagName") ?? "").toLowerCase() === "iframe";
        if (!(isFrame && !/^(https?:)?\/\//i.test(value))) $el.removeAttr(name);
        continue;
      }
      if (lower === "href" || lower === "action" || lower === "formaction") {
        $el.attr(name, value.startsWith("#") ? value : "#");
        continue;
      }
      if (lower === "style") {
        $el.attr(name, value.replace(/url\([^)]*\)/gi, "none"));
        continue;
      }
      let next = scrubText(value, secretsRe, counts);
      if (
        (TOKENISH_ATTR.test(lower) || lower === "value" || lower === "content") &&
        LONG_TOKEN.test(next)
      ) {
        next = "x";
      }
      if (next !== value) $el.attr(name, next);
    }
  });

  // 3. Prefilled values: a saved page may carry the owner's own answers.
  $("input").each((_, el) => {
    const $el = $(el);
    const type = ($el.attr("type") ?? "").toLowerCase();
    if (type === "hidden") {
      $el.attr("value", "x");
    } else if (TEXT_LIKE_INPUTS.has(type)) {
      if ($el.attr("value")) valuesCleared++;
      $el.removeAttr("value");
    }
  });
  $("textarea").each((_, el) => {
    if ($(el).text()) valuesCleared++;
    $(el).text("");
  });
  $("[contenteditable]").each((_, el) => {
    const $el = $(el);
    if ($el.attr("contenteditable") !== "false" && $el.text().trim()) {
      valuesCleared++;
      $el.empty();
    }
  });

  // 4. Text nodes.
  $("*")
    .contents()
    .each((_, node) => {
      if (node.type === "text" && node.data) {
        const next = scrubText(node.data, secretsRe, counts);
        if (next !== node.data) node.data = next;
      }
    });

  // 5. @import / url() inside <style>.
  $("style").each((_, el) => {
    const css = $(el)
      .text()
      .replace(/@import[^;]+;/gi, "")
      .replace(/url\([^)]*\)/gi, "none");
    $(el).text(css);
  });

  const out = $.html();
  const report: ScrubReport = {
    emailsReplaced: counts.emails,
    phonesReplaced: counts.phones,
    identifiersReplaced: counts.ids,
    valuesCleared,
    scriptsRemoved,
    leaks: findLeaks(out, secretsRe),
  };
  return { html: out, report };
}

/** Text a person (or a form field) could actually carry: text nodes and attribute values, minus CSS. */
function visibleStrings(html: string): string[] {
  const $ = cheerio.load(html);
  const out: string[] = [];
  $("style, script").remove();
  $("*").each((_, el) => {
    for (const [k, v] of Object.entries(
      (el as unknown as { attribs: Record<string, string> }).attribs,
    )) {
      if (k.toLowerCase() !== "style") out.push(v);
    }
  });
  $("*")
    .contents()
    .each((_, n) => {
      if (n.type === "text" && n.data) out.push(n.data);
    });
  return out;
}

/** Final audit of the scrubbed output. */
export function findLeaks(html: string, secrets: SecretMatcher | undefined): string[] {
  const leaks: string[] = [];
  if (secrets) {
    const m = html.match(secrets.re);
    if (m) leaks.push(`a known identifier still appears (${m.length}x)`);
  }
  for (const text of visibleStrings(html)) {
    for (const e of text.match(EMAIL_RE) ?? []) {
      if (!KEEP_EMAIL_DOMAIN.test(e)) leaks.push(`email-like text: ${e.replace(/^.{2}/, "**")}`);
    }
    for (const p of text.match(PHONE_RE) ?? []) {
      if (digits(p) >= 10 && !/^\d{4}-\d{2}-\d{2}/.test(p.trim()) && p.trim() !== FAKE.phone) {
        leaks.push("phone-like number");
      }
    }
  }
  return [...new Set(leaks)];
}
