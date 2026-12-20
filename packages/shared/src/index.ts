import { z } from "zod";

/** Single source of truth for cross-package types. Change types here first. */

const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "expected YYYY-MM");

// ── Profile (SPEC §5.1) ────────────────────────────────────────────────────────
export const ProfileSchema = z.object({
  personal: z.object({
    fullName: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    email: z.string(),
    phone: z.string(),
    city: z.string(),
    state: z.string(),
    country: z.string(),
    postalCode: z.string().optional(),
    linkedinUrl: z.string().optional(),
    portfolioUrl: z.string().optional(),
    githubUrl: z.string().optional(),
  }),
  summary: z.string(),
  experience: z.array(
    z.object({
      company: z.string(),
      title: z.string(),
      location: z.string().optional(),
      startDate: isoMonth,
      endDate: z.union([isoMonth, z.literal("present")]),
      highlights: z.array(z.string()),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      field: z.string().optional(),
      startDate: isoMonth.optional(),
      endDate: isoMonth.optional(),
      grade: z.string().optional(),
    }),
  ),
  skills: z.array(z.object({ name: z.string(), years: z.number().nonnegative().optional() })),
  certifications: z.array(
    z.object({ name: z.string(), issuer: z.string().optional(), date: isoMonth.optional() }),
  ),
  languages: z.array(z.object({ name: z.string(), proficiency: z.string().optional() })),
  resumeFile: z.object({ path: z.string(), mime: z.string(), sha256: z.string() }),
});
export type Profile = z.infer<typeof ProfileSchema>;

/**
 * Everything in a profile except the resume file, which the server owns (clients can never
 * point `resumeFile.path` at an arbitrary file). Used as the PUT /profile body and as the
 * resume-parse tool schema.
 */
export const ProfileContentSchema = ProfileSchema.omit({ resumeFile: true });
export type ProfileContent = z.infer<typeof ProfileContentSchema>;

// ── Answer bank (SPEC §5.2) ────────────────────────────────────────────────────
export const AnswerKindSchema = z.enum(["fact", "preference", "template"]);
export const AnswerSchema = z.object({
  id: z.string(),
  key: z.string().min(1),
  question: z.string(),
  aliases: z.array(z.string()),
  value: z.string(),
  kind: AnswerKindSchema,
  updatedAt: z.string(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const AnswerInputSchema = AnswerSchema.pick({
  key: true,
  question: true,
  aliases: true,
  value: true,
  kind: true,
}).extend({
  key: z.string().regex(/^[a-z0-9_]+$/, "lowercase letters, digits and underscores only"),
});
export type AnswerInput = z.infer<typeof AnswerInputSchema>;

/** Seed keys created on first run, with empty values (SPEC §5.2). */
export const SEED_ANSWER_KEYS = [
  "notice_period",
  "current_ctc",
  "expected_ctc",
  "total_experience_years",
  "willing_to_relocate",
  "work_authorization",
  "requires_sponsorship",
  "preferred_locations",
  "remote_preference",
  "gender",
  "disability",
  "veteran_status",
  "how_did_you_hear",
  "why_this_role",
  "about_me",
] as const;

/**
 * Answer keys with legal or negotiating weight. Always shown amber for explicit
 * confirmation regardless of confidence (SPEC §8.7, D-010).
 */
export const SENSITIVE_ANSWER_KEYS = [
  "work_authorization",
  "requires_sponsorship",
  "current_ctc",
  "expected_ctc",
  "notice_period",
  "gender",
  "disability",
  "veteran_status",
] as const;
export function isSensitiveAnswerKey(key: string): boolean {
  return (SENSITIVE_ANSWER_KEYS as readonly string[]).includes(key);
}

// ── FieldRecord (SPEC §5.3, §6.2.1): compact, never raw HTML ───────────────────
export const FieldTypeSchema = z.enum([
  "text",
  "email",
  "tel",
  "url",
  "number",
  "date",
  "textarea",
  "select",
  "multiselect",
  "radio",
  "checkbox",
  "checkbox_group",
  "combobox",
  "file",
  "richtext",
]);
export type FieldType = z.infer<typeof FieldTypeSchema>;

export const FieldRecordSchema = z.object({
  id: z.string(),
  frameId: z.number().int(),
  label: z.string(),
  hint: z.string().optional(),
  helper: z.string().optional(),
  name: z.string().optional(),
  htmlId: z.string().optional(),
  autocomplete: z.string().optional(),
  aria: z.record(z.string(), z.string()).optional(),
  section: z.string().optional(),
  type: FieldTypeSchema,
  options: z.array(z.string()).optional(),
  required: z.boolean(),
  maxLength: z.number().int().positive().optional(),
  currentValue: z.string().optional(),
  signature: z.string(),
});
export type FieldRecord = z.infer<typeof FieldRecordSchema>;

// ── FillPlan (SPEC §5.4) ───────────────────────────────────────────────────────
export const FillSourceSchema = z.enum(["profile", "answer_bank", "generated", "cache", "unknown"]);
export const FillDecisionSchema = z.object({
  fieldId: z.string(),
  value: z.union([z.string(), z.array(z.string()), z.boolean(), z.null()]),
  confidence: z.number().min(0).max(1),
  source: FillSourceSchema,
  sourceRef: z.string().optional(),
  note: z.string().optional(),
  /** Server-computed: legal/negotiating weight. Always amber, needs explicit confirmation (D-010). */
  sensitive: z.boolean().optional(),
});
export type FillDecision = z.infer<typeof FillDecisionSchema>;

export const FillPlanSchema = z.object({
  decisions: z.array(FillDecisionSchema),
  model: z.string(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
});
export type FillPlan = z.infer<typeof FillPlanSchema>;

/** Fields whose label/name/section mark them as sensitive or EEO, whatever the model says (SPEC §8.7). */
const EEO_RE =
  /\b(gender|sex\b|race|racial|ethnic\w*|veteran|disabilit\w*|sexual orientation|transgender|hispanic|latino|pronouns?)\b/i;
const SENSITIVE_RE =
  /authori[sz]ed to work|work (authori[sz]ation|permit|status)|right to work|legally (eligible|authori[sz]ed)|\bvisa\b|sponsor|\bsalary\b|\bctc\b|compensation|pay expectation|expected pay|remuneration|notice period|serving notice/i;
type FieldText = { label: string; name?: string | undefined; section?: string | undefined };
const textOf = (f: FieldText) => `${f.label} ${f.name ?? ""} ${f.section ?? ""}`;
export function isEeoField(f: FieldText): boolean {
  return EEO_RE.test(textOf(f));
}
export function isSensitiveField(f: FieldText): boolean {
  return isEeoField(f) || SENSITIVE_RE.test(textOf(f));
}

// ── Settings (SPEC §5.5) ───────────────────────────────────────────────────────
export const SettingsSchema = z.object({
  mappingModel: z.string().min(1),
  writingModel: z.string().min(1),
  temperature: z.number().min(0).max(1),
  confidenceThreshold: z.number().min(0).max(1),
  autoFillHighConfidence: z.boolean(),
  autoAdvanceSteps: z.boolean(),
  dryRun: z.boolean(),
  useCache: z.boolean(),
  maxFreeTextWords: z.number().int().positive(),
  fillEEO: z.enum(["skip", "decline", "answer_bank"]),
  maxTokensPerApplication: z.number().int().positive(),
  maxTokensPerDay: z.number().int().positive(),
});
export type Settings = z.infer<typeof SettingsSchema>;

/**
 * Cap defaults are provisional; tune from measured runs in task M3-05 (D-015).
 * Model IDs are injected from server config, never defaulted here (rule 6).
 */
export function defaultSettings(models: { mapping: string; writing: string }): Settings {
  return {
    mappingModel: models.mapping,
    writingModel: models.writing,
    temperature: 0,
    confidenceThreshold: 0.7,
    autoFillHighConfidence: true,
    autoAdvanceSteps: false,
    dryRun: false,
    useCache: true,
    maxFreeTextWords: 150,
    fillEEO: "decline",
    maxTokensPerApplication: 30_000,
    maxTokensPerDay: 100_000,
  };
}

// ── Job info (SPEC §6.5): scraped from the page, sent with /map ───────────────
export const JobInfoSchema = z.object({
  url: z.string(),
  title: z.string().optional(),
  company: z.string().optional(),
  description: z.string().optional(),
  pageTitle: z.string().optional(),
});
export type JobInfo = z.infer<typeof JobInfoSchema>;

// ── /map transport (SPEC §7.1) ─────────────────────────────────────────────────
export const MapRequestSchema = z.object({
  job: JobInfoSchema,
  fields: z.array(FieldRecordSchema).max(300),
  /** Reuse across re-scans of the same page so the per-application cap accumulates. */
  applicationId: z.number().int().positive().optional(),
  /** When false (default) fields that already hold a value are left out of the plan to save tokens. */
  overwrite: z.boolean().default(false),
});
export type MapRequest = z.infer<typeof MapRequestSchema>;
export const MapResponseSchema = FillPlanSchema.extend({ applicationId: z.number().int() });
export type MapResponse = z.infer<typeof MapResponseSchema>;

// ── /write: regenerate one free-text answer (SPEC §13, M5-05) ──────────────────
export const WriteRequestSchema = z.object({
  job: JobInfoSchema,
  field: FieldRecordSchema,
  applicationId: z.number().int().positive().optional(),
});
export type WriteRequest = z.infer<typeof WriteRequestSchema>;
export const WriteResponseSchema = z.object({
  decision: FillDecisionSchema,
  model: z.string(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
  applicationId: z.number().int(),
});
export type WriteResponse = z.infer<typeof WriteResponseSchema>;

// ── Learning loop (SPEC §12, M5-01/03/05) ──────────────────────────────────────
/** The owner changed a value the plan proposed. Values are kept in the local DB only. */
export const CorrectionRequestSchema = z.object({
  url: z.string(),
  applicationId: z.number().int().positive().optional(),
  signature: z.string().min(1),
  label: z.string(),
  type: z.string(),
  oldValue: z.string().nullable(),
  newValue: z.string(),
  /** From the decision being corrected, when it came from the answer bank or profile. */
  source: z.string().optional(),
  sourceRef: z.string().optional(),
});
export type CorrectionRequest = z.infer<typeof CorrectionRequestSchema>;

/** Something the owner may accept; nothing is applied until they do (DEF-02). */
export const SuggestionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("update_answer"),
    answerKey: z.string(),
    value: z.string(),
    alias: z.string(),
    signature: z.string(),
    domain: z.string(),
    sensitive: z.boolean(),
  }),
  z.object({
    kind: z.literal("new_answer"),
    answerKey: z.string(),
    question: z.string(),
    value: z.string(),
    signature: z.string(),
    domain: z.string(),
    sensitive: z.boolean(),
    timesCorrected: z.number().int().positive(),
  }),
]);
export type Suggestion = z.infer<typeof SuggestionSchema>;
export const CorrectionResponseSchema = z.object({
  id: z.number().int(),
  suggestion: SuggestionSchema.optional(),
});
export type CorrectionResponse = z.infer<typeof CorrectionResponseSchema>;

// ── Transport ──────────────────────────────────────────────────────────────────
export const AUTH_HEADER = "X-Autofill-Token";
export const DEFAULT_SERVER_URL = "http://127.0.0.1:4317";
export * from "./match";
export * from "./dates";
