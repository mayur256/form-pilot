/**
 * Date formatting for form fields (SPEC §8.4). Only unambiguous ISO input is converted, and a
 * missing day is never invented (rule 2): month-only data can't fill a day-requiring format.
 */
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export interface IsoParts {
  y: string;
  m: string;
  d?: string;
}

export function parseIso(value: string): IsoParts | undefined {
  const m = /^(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.exec(value.trim());
  return m ? { y: m[1]!, m: m[2]!, ...(m[3] ? { d: m[3] } : {}) } : undefined;
}

/** Order matters: longer / more specific patterns first. */
const PATTERNS: { re: RegExp; fmt: (p: IsoParts) => string | undefined }[] = [
  { re: /dd\s*\/\s*mm\s*\/\s*y{2,4}/i, fmt: (p) => (p.d ? `${p.d}/${p.m}/${p.y}` : undefined) },
  { re: /mm\s*\/\s*dd\s*\/\s*y{2,4}/i, fmt: (p) => (p.d ? `${p.m}/${p.d}/${p.y}` : undefined) },
  { re: /dd\s*-\s*mm\s*-\s*y{2,4}/i, fmt: (p) => (p.d ? `${p.d}-${p.m}-${p.y}` : undefined) },
  { re: /y{4}\s*-\s*mm\s*-\s*dd/i, fmt: (p) => (p.d ? `${p.y}-${p.m}-${p.d}` : undefined) },
  { re: /y{4}\s*\/\s*mm\s*\/\s*dd/i, fmt: (p) => (p.d ? `${p.y}/${p.m}/${p.d}` : undefined) },
  { re: /mmmm\s+y{4}/i, fmt: (p) => `${MONTHS[Number(p.m) - 1]} ${p.y}` },
  { re: /mmm\s+y{4}/i, fmt: (p) => `${MONTHS[Number(p.m) - 1]!.slice(0, 3)} ${p.y}` },
  { re: /mm\s*\/\s*y{4}/i, fmt: (p) => `${p.m}/${p.y}` },
  { re: /mm\s*-\s*y{4}/i, fmt: (p) => `${p.m}-${p.y}` },
  { re: /y{4}\s*-\s*mm/i, fmt: (p) => `${p.y}-${p.m}` },
];

/** True when the hint text names a date format we know. */
export function hasDateHint(hint: string | undefined): boolean {
  return hint !== undefined && PATTERNS.some((p) => p.re.test(hint));
}

/**
 * `value` (ISO) rendered in the format `hint` asks for. Native `type=date` inputs always take
 * YYYY-MM-DD. Returns undefined when the value or hint can't produce a faithful result.
 */
export function formatDateForField(
  value: string,
  field: { type: string; hint?: string | undefined; helper?: string | undefined },
): string | undefined {
  const iso = parseIso(value);
  if (!iso) return undefined;
  if (field.type === "date") return iso.d ? `${iso.y}-${iso.m}-${iso.d}` : undefined;
  const text = `${field.hint ?? ""} ${field.helper ?? ""}`;
  for (const p of PATTERNS) if (p.re.test(text)) return p.fmt(iso);
  return undefined;
}
