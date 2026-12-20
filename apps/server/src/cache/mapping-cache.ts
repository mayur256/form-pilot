import {
  isSensitiveField,
  type Answer,
  type FieldRecord,
  type FillDecision,
  type Profile,
} from "@job-autofill/shared";
import type { Db } from "../db/client";
import { bumpCacheHit, getCacheEntry, upsertCacheEntry } from "../db/repos";
import { validateDecision, type RawDecision } from "../map/validate";

/**
 * Mapping cache (SPEC §7.1 step 2, §12). It remembers *where an answer came from* for a field
 * signature (an answer-bank key or a profile path), never the answer text, so edits to the profile
 * or answer bank flow through and nothing personal is stored (rule 5). Generated text is never cached.
 */
export interface CachedMapping {
  source: "profile" | "answer_bank";
  sourceRef: string;
  confidence: number;
}

export interface MappingCache {
  lookup(f: FieldRecord): CachedMapping | undefined;
  save(f: FieldRecord, m: CachedMapping): void;
}

/** Hits are trusted a little less than the original decision and never reach auto-green certainty. */
const MAX_CACHED_CONFIDENCE = 0.95;
/** Domain-independent entries are only written for confident, non-sensitive mappings. */
const GLOBAL_MIN_CONFIDENCE = 0.85;

function getPath(root: unknown, path: string): string | undefined {
  let cur: unknown = root;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (cur === null || typeof cur !== "object" || part === "") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  if (typeof cur === "number") return String(cur);
  return typeof cur === "string" && cur.trim() !== "" ? cur : undefined;
}

/** Rebuilds a decision from today's profile/answer bank; undefined when the source no longer has a value. */
export function resolveCached(
  fieldId: string,
  m: CachedMapping,
  profile: Profile,
  answers: Answer[],
): RawDecision | undefined {
  const value =
    m.source === "answer_bank"
      ? answers.find((a) => a.key === m.sourceRef)?.value.trim() || undefined
      : getPath(profile, m.sourceRef);
  if (!value) return undefined;
  return {
    fieldId,
    value,
    confidence: Math.min(m.confidence, MAX_CACHED_CONFIDENCE),
    source: m.source,
    sourceRef: m.sourceRef,
    note: "From your saved mapping",
  };
}

/**
 * A fresh LLM decision is cacheable only if re-resolving it from the same source reproduces the
 * very same final value. Answers the model rewrote (e.g. "Open to relocation" → "Yes") are not.
 */
export function cacheableMapping(
  f: FieldRecord,
  d: FillDecision,
  profile: Profile,
  answers: Answer[],
  minConfidence: number,
): CachedMapping | undefined {
  if (d.value === null || !d.sourceRef) return undefined;
  if (d.source !== "profile" && d.source !== "answer_bank") return undefined;
  if (d.confidence < minConfidence) return undefined;
  const m: CachedMapping = { source: d.source, sourceRef: d.sourceRef, confidence: d.confidence };
  const again = resolveCached(f.id, m, profile, answers);
  if (!again) return undefined;
  const check = validateDecision(f, again);
  return JSON.stringify(check.value) === JSON.stringify(d.value) ? m : undefined;
}

export function isGlobalCacheable(f: FieldRecord, m: CachedMapping): boolean {
  return m.confidence >= GLOBAL_MIN_CONFIDENCE && !isSensitiveField(f);
}

function parse(json: string): CachedMapping | undefined {
  try {
    const v = JSON.parse(json) as Partial<CachedMapping>;
    return (v.source === "profile" || v.source === "answer_bank") &&
      typeof v.sourceRef === "string" &&
      typeof v.confidence === "number"
      ? { source: v.source, sourceRef: v.sourceRef, confidence: v.confidence }
      : undefined;
  } catch {
    return undefined;
  }
}

/** SQLite-backed cache for one request: `(domain, signature)` first, then `("*", signature)`. */
export function dbMappingCache(db: Db, domain: string): MappingCache {
  return {
    lookup(f) {
      for (const d of [domain, "*"]) {
        const raw = getCacheEntry(db, d, f.signature);
        const m = raw === undefined ? undefined : parse(raw);
        if (m) {
          bumpCacheHit(db, d, f.signature);
          return m;
        }
      }
      return undefined;
    },
    save(f, m) {
      const json = JSON.stringify(m);
      upsertCacheEntry(db, domain, f.signature, json);
      if (isGlobalCacheable(f, m)) upsertCacheEntry(db, "*", f.signature, json);
    },
  };
}

/** Writes a mapping the owner has just confirmed (accepted suggestion): this domain, and `*` unless sensitive. */
export function rememberMapping(
  db: Db,
  domain: string,
  signature: string,
  m: CachedMapping,
  sensitive: boolean,
): void {
  const json = JSON.stringify(m);
  upsertCacheEntry(db, domain, signature, json);
  if (!sensitive) upsertCacheEntry(db, "*", signature, json);
}
