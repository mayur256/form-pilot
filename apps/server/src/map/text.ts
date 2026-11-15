/** Lowercase, strip accents and punctuation, collapse spaces: for forgiving option comparison. */
export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (cur[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

export const similarity = (a: string, b: string): number => {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
};

export const FUZZY_THRESHOLD = 0.85;

/** SPEC §7.4: exact → case/punctuation-insensitive → fuzzy ≥ 0.85 → undefined. Never invents an option. */
export function matchOption(value: string, options: readonly string[]): string | undefined {
  const exact = options.find((o) => o === value);
  if (exact !== undefined) return exact;
  const nv = normalize(value);
  if (!nv) return undefined;
  const loose = options.find((o) => normalize(o) === nv);
  if (loose !== undefined) return loose;
  let best: { option: string; score: number } | undefined;
  for (const o of options) {
    const score = similarity(nv, normalize(o));
    if (score >= FUZZY_THRESHOLD && (!best || score > best.score)) best = { option: o, score };
  }
  return best?.option;
}
