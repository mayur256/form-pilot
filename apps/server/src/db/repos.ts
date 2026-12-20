import { randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import {
  AnswerSchema,
  ProfileSchema,
  SEED_ANSWER_KEYS,
  SettingsSchema,
  type Answer,
  type AnswerInput,
  type Profile,
  type Settings,
} from "@job-autofill/shared";
import type { Db } from "./client";
import { SEED_DEFINITIONS } from "./seed";
import * as t from "./schema";

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time

// ── profile (single row) ─────────────────────────────────────────────────────
export function getProfile(db: Db): Profile | undefined {
  const row = db.select().from(t.profile).where(eq(t.profile.id, 1)).get();
  return row ? ProfileSchema.parse(JSON.parse(row.json)) : undefined;
}

export function saveProfile(db: Db, profile: Profile): void {
  const json = JSON.stringify(ProfileSchema.parse(profile));
  db.insert(t.profile)
    .values({ id: 1, json, updatedAt: now() })
    .onConflictDoUpdate({ target: t.profile.id, set: { json, updatedAt: now() } })
    .run();
}

// ── settings (single row) ────────────────────────────────────────────────────
export function getSettings(db: Db, defaults: Settings): Settings {
  const row = db.select().from(t.settings).where(eq(t.settings.id, 1)).get();
  if (!row) return defaults;
  // Defaults fill any field added after the row was written.
  return SettingsSchema.parse({ ...defaults, ...JSON.parse(row.json) });
}

export function saveSettings(db: Db, settings: Settings): void {
  const json = JSON.stringify(SettingsSchema.parse(settings));
  db.insert(t.settings)
    .values({ id: 1, json, updatedAt: now() })
    .onConflictDoUpdate({ target: t.settings.id, set: { json, updatedAt: now() } })
    .run();
}

// ── answers ──────────────────────────────────────────────────────────────────
type AnswerRow = typeof t.answers.$inferSelect;
const toAnswer = (r: AnswerRow): Answer =>
  AnswerSchema.parse({ ...r, aliases: JSON.parse(r.aliases) as unknown });

export function listAnswers(db: Db): Answer[] {
  return db.select().from(t.answers).orderBy(t.answers.key).all().map(toAnswer);
}

export function getAnswer(db: Db, id: string): Answer | undefined {
  const row = db.select().from(t.answers).where(eq(t.answers.id, id)).get();
  return row ? toAnswer(row) : undefined;
}

export function answerKeyExists(db: Db, key: string, exceptId?: string): boolean {
  const rows = db.select({ id: t.answers.id }).from(t.answers).where(eq(t.answers.key, key)).all();
  return rows.some((r) => r.id !== exceptId);
}

export function createAnswer(db: Db, input: AnswerInput): Answer {
  const row = {
    id: randomUUID(),
    ...input,
    aliases: JSON.stringify(input.aliases),
    updatedAt: now(),
  };
  db.insert(t.answers).values(row).run();
  return toAnswer(row);
}

export function updateAnswer(db: Db, id: string, input: AnswerInput): Answer | undefined {
  const res = db
    .update(t.answers)
    .set({ ...input, aliases: JSON.stringify(input.aliases), updatedAt: now() })
    .where(eq(t.answers.id, id))
    .run();
  return res.changes ? getAnswer(db, id) : undefined;
}

export function deleteAnswer(db: Db, id: string): boolean {
  return db.delete(t.answers).where(eq(t.answers.id, id)).run().changes > 0;
}

/** First-run seed (SPEC §5.2): only when the table is empty, so deleted seeds stay deleted. */
export function seedAnswersIfEmpty(db: Db): number {
  const [{ n } = { n: 0 }] = db.select({ n: count() }).from(t.answers).all();
  if (n > 0) return 0;
  for (const key of SEED_ANSWER_KEYS) {
    const def = SEED_DEFINITIONS[key];
    createAnswer(db, { key, question: def.question, aliases: [], value: "", kind: def.kind });
  }
  return SEED_ANSWER_KEYS.length;
}

// ── LLM usage ledger (caps, D-011/D-021) ─────────────────────────────────────
export interface UsageEntry {
  applicationId?: number | undefined;
  purpose: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
}

export function recordUsage(db: Db, e: UsageEntry): void {
  db.insert(t.llmUsage)
    .values({
      applicationId: e.applicationId ?? null,
      purpose: e.purpose,
      model: e.model,
      tokensIn: e.tokensIn,
      tokensOut: e.tokensOut,
      day: today(),
      createdAt: now(),
    })
    .run();
}

const total = sql<number>`coalesce(sum(${t.llmUsage.tokensIn} + ${t.llmUsage.tokensOut}), 0)`;

export function tokensUsedToday(db: Db): number {
  const [r] = db.select({ n: total }).from(t.llmUsage).where(eq(t.llmUsage.day, today())).all();
  return r?.n ?? 0;
}

export function tokensUsedByApplication(db: Db, applicationId: number): number {
  const [r] = db
    .select({ n: total })
    .from(t.llmUsage)
    .where(eq(t.llmUsage.applicationId, applicationId))
    .all();
  return r?.n ?? 0;
}

// ── applications (SPEC §5.6) ─────────────────────────────────────────────────
export interface ApplicationInput {
  url: string;
  domain: string;
  company?: string | undefined;
  role?: string | undefined;
}

export function createApplication(db: Db, a: ApplicationInput): number {
  const row = db
    .insert(t.applications)
    .values({
      url: a.url,
      domain: a.domain,
      company: a.company ?? null,
      role: a.role ?? null,
      startedAt: now(),
    })
    .returning({ id: t.applications.id })
    .get();
  return row.id;
}

export function applicationExists(db: Db, id: number): boolean {
  return (
    db.select({ id: t.applications.id }).from(t.applications).where(eq(t.applications.id, id)).all()
      .length > 0
  );
}

export function updateApplicationStats(
  db: Db,
  id: number,
  s: { fieldsTotal: number; fieldsFilled: number },
): void {
  db.update(t.applications)
    .set({
      fieldsTotal: s.fieldsTotal,
      fieldsFilled: s.fieldsFilled,
      tokens: tokensUsedByApplication(db, id),
    })
    .where(eq(t.applications.id, id))
    .run();
}

// ── mapping cache (SPEC §5.6, §12) ───────────────────────────────────────────
const cacheKey = (domain: string, signature: string) =>
  and(eq(t.mappingCache.domain, domain), eq(t.mappingCache.signature, signature));

export function getCacheEntry(db: Db, domain: string, signature: string): string | undefined {
  return db.select().from(t.mappingCache).where(cacheKey(domain, signature)).get()?.decisionJson;
}

export function bumpCacheHit(db: Db, domain: string, signature: string): void {
  db.update(t.mappingCache)
    .set({ hits: sql`${t.mappingCache.hits} + 1` })
    .where(cacheKey(domain, signature))
    .run();
}

export function upsertCacheEntry(db: Db, domain: string, signature: string, json: string): void {
  db.insert(t.mappingCache)
    .values({ domain, signature, decisionJson: json, hits: 0, updatedAt: now() })
    .onConflictDoUpdate({
      target: [t.mappingCache.domain, t.mappingCache.signature],
      set: { decisionJson: json, updatedAt: now() },
    })
    .run();
}

export function deleteCacheEntries(db: Db, signature: string, domains: string[]): void {
  for (const d of domains) db.delete(t.mappingCache).where(cacheKey(d, signature)).run();
}

// ── corrections (SPEC §12) ───────────────────────────────────────────────────
export interface CorrectionRow {
  domain: string;
  signature: string;
  label: string;
  oldValue: string | null;
  newValue: string;
}

export function insertCorrection(db: Db, c: CorrectionRow, applicationId?: number): number {
  const row = db
    .insert(t.corrections)
    .values({ ...c, createdAt: now() })
    .returning({ id: t.corrections.id })
    .get();
  if (applicationId !== undefined) {
    db.update(t.applications)
      .set({ fieldsCorrected: sql`${t.applications.fieldsCorrected} + 1` })
      .where(eq(t.applications.id, applicationId))
      .run();
  }
  return row.id;
}

export function countCorrections(db: Db, signature: string): number {
  const [r] = db
    .select({ n: count() })
    .from(t.corrections)
    .where(eq(t.corrections.signature, signature))
    .all();
  return r?.n ?? 0;
}

export function listCorrections(db: Db, limit = 100) {
  return db
    .select()
    .from(t.corrections)
    .orderBy(sql`${t.corrections.id} desc`)
    .limit(limit)
    .all();
}

// ── dashboard stats (M6) ─────────────────────────────────────────────────────
export interface ApplicationRow {
  id: number;
  url: string;
  domain: string;
  company: string | null;
  role: string | null;
  startedAt: string;
  fieldsTotal: number;
  fieldsFilled: number;
  fieldsCorrected: number;
  tokensIn: number;
  tokensOut: number;
}

export function listApplications(db: Db, limit = 100): ApplicationRow[] {
  const usage = db
    .select({
      applicationId: t.llmUsage.applicationId,
      tin: sql<number>`coalesce(sum(${t.llmUsage.tokensIn}), 0)`.as("tin"),
      tout: sql<number>`coalesce(sum(${t.llmUsage.tokensOut}), 0)`.as("tout"),
    })
    .from(t.llmUsage)
    .groupBy(t.llmUsage.applicationId)
    .as("u");
  return db
    .select({
      id: t.applications.id,
      url: t.applications.url,
      domain: t.applications.domain,
      company: t.applications.company,
      role: t.applications.role,
      startedAt: t.applications.startedAt,
      fieldsTotal: t.applications.fieldsTotal,
      fieldsFilled: t.applications.fieldsFilled,
      fieldsCorrected: t.applications.fieldsCorrected,
      tokensIn: sql<number>`coalesce(${usage.tin}, 0)`,
      tokensOut: sql<number>`coalesce(${usage.tout}, 0)`,
    })
    .from(t.applications)
    .leftJoin(usage, eq(usage.applicationId, t.applications.id))
    .orderBy(sql`${t.applications.id} desc`)
    .limit(limit)
    .all();
}

export function usageByDay(db: Db, days = 14) {
  return db
    .select({
      day: t.llmUsage.day,
      tokensIn: sql<number>`sum(${t.llmUsage.tokensIn})`,
      tokensOut: sql<number>`sum(${t.llmUsage.tokensOut})`,
      calls: sql<number>`count(*)`,
    })
    .from(t.llmUsage)
    .groupBy(t.llmUsage.day)
    .orderBy(sql`${t.llmUsage.day} desc`)
    .limit(days)
    .all();
}

export function usageByPurpose(db: Db) {
  return db
    .select({
      purpose: t.llmUsage.purpose,
      model: t.llmUsage.model,
      tokensIn: sql<number>`sum(${t.llmUsage.tokensIn})`,
      tokensOut: sql<number>`sum(${t.llmUsage.tokensOut})`,
      calls: sql<number>`count(*)`,
    })
    .from(t.llmUsage)
    .groupBy(t.llmUsage.purpose, t.llmUsage.model)
    .all();
}

export function cacheStats(db: Db): { entries: number; hits: number } {
  const [r] = db
    .select({
      entries: count(),
      hits: sql<number>`coalesce(sum(${t.mappingCache.hits}), 0)`,
    })
    .from(t.mappingCache)
    .all();
  return { entries: r?.entries ?? 0, hits: r?.hits ?? 0 };
}

export function correctionCount(db: Db): number {
  const [r] = db.select({ n: count() }).from(t.corrections).all();
  return r?.n ?? 0;
}
