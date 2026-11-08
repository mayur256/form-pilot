import type { FieldType } from "@job-autofill/shared";
import { normalizeForSignature } from "./text";

/** cyrb53: small, fast, deterministic 53-bit string hash (sync, no crypto needed in the content script). */
function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

export interface SignatureInput {
  label: string;
  type: FieldType;
  options?: string[] | undefined;
  autocomplete?: string | undefined;
  name?: string | undefined;
}

/**
 * hash(normalizedLabel + type + sortedOptions + autocomplete + name) (D-014). Digits are dropped from
 * `name` so per-posting ids (`question_12345`) don't defeat cross-posting cache hits.
 */
export function fieldSignature(f: SignatureInput): string {
  const options = [...(f.options ?? [])].map(normalizeForSignature).sort();
  const name = normalizeForSignature((f.name ?? "").replace(/\d+/g, " "));
  const parts = [
    normalizeForSignature(f.label),
    f.type,
    options.join("|"),
    (f.autocomplete ?? "").toLowerCase(),
    name,
  ];
  return cyrb53(parts.join("␟"));
}
