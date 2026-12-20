/** Small, pure text helpers shared by the extractor. */

export const MAX_SIGNAL_CHARS = 120;

export const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

export function truncate(s: string, max = MAX_SIGNAL_CHARS): string {
  return s.length > max ? s.slice(0, max).trimEnd() : s;
}

export interface CleanedLabel {
  text: string;
  /** True when the raw label carried a required marker (`*`, "(required)"). */
  requiredMark: boolean;
}

const STAR = "[*\\u2731\\u2217\\uFF0A]"; // * ✱ ∗ ＊

/** Trim, collapse whitespace, strip trailing `*`, "(required)" and "(optional)" (SPEC §6.2). */
export function cleanLabel(raw: string): CleanedLabel {
  let t = collapse(raw);
  let requiredMark = false;
  t = t.replace(/\s*\(\s*required\s*\)\s*/gi, () => {
    requiredMark = true;
    return " ";
  });
  t = t.replace(/\s*\(\s*optional\s*\)\s*/gi, " ");
  t = collapse(t);
  const edge = new RegExp(`(^\\s*${STAR}+\\s*)|(\\s*${STAR}+\\s*$)`, "g");
  if (edge.test(t)) {
    requiredMark = true;
    t = t.replace(edge, "");
  }
  // A screen-reader-only "Required" glued to the text by adjacent inline elements ("Upload CVRequired").
  if (/(?<=[A-Za-z])Required$/.test(t)) {
    requiredMark = true;
    t = t.replace(/(?<=[A-Za-z])Required$/, "");
  }
  // "Upload Resume*(.PDF only)": a star glued to a following parenthetical is a required marker too.
  // Emphasis stars ("Rate your *best* skill") are left alone.
  const beforeParen = new RegExp(`(?<=\\w)${STAR}+\\s*(?=\\()`, "g");
  if (beforeParen.test(t)) {
    requiredMark = true;
    t = t.replace(beforeParen, " ");
  }
  t = t.replace(/\s*:\s*$/, "");
  return { text: collapse(t), requiredMark };
}

/** `firstName` / `first_name` / `first-name[0]` → "first name". Empty when nothing alphabetic remains. */
export function deCamel(s: string): string {
  const t = collapse(
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_\-.[\]]+/g, " ")
      .toLowerCase(),
  );
  return /[a-z]/.test(t) ? t : "";
}

/** Machine-generated ids (uuids, React `:r1:`, long hex) say nothing about the field. */
export function looksGenerated(s: string): boolean {
  return (
    /^[:_]?r?\d+[:_]?$/i.test(s) ||
    /^[a-f0-9-]{16,}$/i.test(s) ||
    /^:.*:$/.test(s) ||
    /^(input|field|id|react-select)[-_]?\d+/i.test(s)
  );
}

/** Lowercase letters-and-digits form used for cache signatures. */
export const normalizeForSignature = (s: string): string =>
  collapse(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " "));
