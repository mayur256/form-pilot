import { FieldRecordSchema, FieldTypeSchema, JobInfoSchema } from "@job-autofill/shared";
import { z } from "zod";

/**
 * Typed contracts between extension contexts (CLAUDE.md). Every message has a `type`; responses are
 * zod-validated by the receiver of the response, so a malformed frame can't poison the panel.
 */

// ── panel → background ───────────────────────────────────────────────────────
export const ScanRequestSchema = z.object({
  type: z.literal("scan"),
  /** Defaults to the active tab of the focused window. Lets the panel be opened in a tab for debugging. */
  tabId: z.number().int().optional(),
});
export type ScanRequest = z.infer<typeof ScanRequestSchema>;

export const BlockerKindSchema = z.enum(["captcha", "login", "account_creation"]);
export type BlockerKindMsg = z.infer<typeof BlockerKindSchema>;

export const FrameSummarySchema = z.object({
  frameId: z.number().int(),
  url: z.string(),
  fieldCount: z.number().int().nonnegative(),
  unreadableShadowHosts: z.number().int().nonnegative(),
});
export type FrameSummary = z.infer<typeof FrameSummarySchema>;

export const ScanErrorCodeSchema = z.enum(["no_tab", "no_permission", "cannot_inject", "failed"]);
export type ScanErrorCode = z.infer<typeof ScanErrorCodeSchema>;

export const ScanResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    page: z.object({ url: z.string(), title: z.string() }),
    fields: z.array(FieldRecordSchema),
    frames: z.array(FrameSummarySchema),
    job: JobInfoSchema,
    /** Pages that need the owner (sign-in, account creation, CAPTCHA): the panel pauses until handled. */
    blockers: z.array(BlockerKindSchema),
    /** The scanned tab, so the panel can ignore step-change messages from other tabs. */
    tabId: z.number().int().optional(),
    /** Human-readable problems that don't stop the scan (a frame we couldn't reach, closed shadow DOM…). */
    warnings: z.array(z.string()),
  }),
  z.object({ ok: z.literal(false), code: ScanErrorCodeSchema, message: z.string() }),
]);
export type ScanResponse = z.infer<typeof ScanResponseSchema>;

// ── background → content script (one frame) ──────────────────────────────────
export const FrameScanRequestSchema = z.object({
  type: z.literal("frame-scan"),
  frameId: z.number().int(),
});
export type FrameScanRequest = z.infer<typeof FrameScanRequestSchema>;

export const FrameScanResponseSchema = z.object({
  fields: z.array(FieldRecordSchema),
  unreadableShadowHosts: z.number().int().nonnegative(),
  blockers: z.array(BlockerKindSchema).default([]),
  url: z.string(),
  /** Present only from the top frame. */
  job: JobInfoSchema.optional(),
  title: z.string().optional(),
});
export type FrameScanResponse = z.infer<typeof FrameScanResponseSchema>;

/** Path of the on-demand content script inside the built extension. */
export const CONTENT_SCRIPT_FILE = "content-scripts/content.js";

// ── fill / flash / clear (SPEC §8, §11) ───────────────────────────────────────
export const HighlightColorSchema = z.enum(["green", "amber", "red"]);
export type HighlightColor = z.infer<typeof HighlightColorSchema>;

/** One field to act on. `apply: false` only highlights (e.g. a required field with no answer). */
export const FillItemSchema = z.object({
  fieldId: z.string(),
  frameId: z.number().int(),
  type: FieldTypeSchema,
  options: z.array(z.string()).optional(),
  /** `true` on a file field means "attach the stored resume". */
  value: z.union([z.string(), z.array(z.string()), z.boolean(), z.null()]),
  apply: z.boolean(),
  /** Overwrite a non-empty field (only when the owner asked for it). */
  overwrite: z.boolean(),
  color: HighlightColorSchema.optional(),
});
export type FillItem = z.infer<typeof FillItemSchema>;

export const ResumePayloadSchema = z.object({
  base64: z.string(),
  name: z.string(),
  mime: z.string(),
});
export type ResumePayload = z.infer<typeof ResumePayloadSchema>;

export const FillStatusSchema = z.enum([
  "filled",
  "skipped_filled",
  "unsupported",
  "failed",
  "not_found",
  "highlighted",
]);
export type FillStatus = z.infer<typeof FillStatusSchema>;

export const FillResultSchema = z.object({
  fieldId: z.string(),
  status: FillStatusSchema,
  detail: z.string().optional(),
});
export type FillResult = z.infer<typeof FillResultSchema>;

export const FillRequestSchema = z.object({
  type: z.literal("fill"),
  tabId: z.number().int().optional(),
  items: z.array(FillItemSchema),
  resume: ResumePayloadSchema.optional(),
});
export type FillRequest = z.infer<typeof FillRequestSchema>;

export const FlashRequestSchema = z.object({
  type: z.literal("flash"),
  tabId: z.number().int().optional(),
  fieldId: z.string(),
  frameId: z.number().int(),
});
export type FlashRequest = z.infer<typeof FlashRequestSchema>;

export const ClearRequestSchema = z.object({
  type: z.literal("clear-highlights"),
  tabId: z.number().int().optional(),
});
export type ClearRequest = z.infer<typeof ClearRequestSchema>;

export const FillResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), results: z.array(FillResultSchema) }),
  z.object({ ok: z.literal(false), code: ScanErrorCodeSchema, message: z.string() }),
]);
export type FillResponse = z.infer<typeof FillResponseSchema>;

// background → content script (one frame)
export const FrameFillRequestSchema = z.object({
  type: z.literal("frame-fill"),
  items: z.array(FillItemSchema),
  resume: ResumePayloadSchema.optional(),
});
export const FrameFlashRequestSchema = z.object({
  type: z.literal("frame-flash"),
  fieldId: z.string(),
});
export const FrameClearRequestSchema = z.object({ type: z.literal("frame-clear") });
export const FrameFillResponseSchema = z.object({ results: z.array(FillResultSchema) });
export type FrameFillResponse = z.infer<typeof FrameFillResponseSchema>;

// ── two-phase options (SPEC §6.3, §8.3) ───────────────────────────────────────
export const ReadOptionsRequestSchema = z.object({
  type: z.literal("read-options"),
  tabId: z.number().int().optional(),
  fields: z.array(z.object({ fieldId: z.string(), frameId: z.number().int() })),
});
export type ReadOptionsRequest = z.infer<typeof ReadOptionsRequestSchema>;

export const OptionsEntrySchema = z.object({
  fieldId: z.string(),
  /** null when the dropdown could not be read (e.g. typeahead-only); the driver still tries at fill time. */
  options: z.array(z.string()).nullable(),
});
export const ReadOptionsResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), options: z.array(OptionsEntrySchema) }),
  z.object({ ok: z.literal(false), code: ScanErrorCodeSchema, message: z.string() }),
]);
export type ReadOptionsResponse = z.infer<typeof ReadOptionsResponseSchema>;

export const FrameReadOptionsRequestSchema = z.object({
  type: z.literal("frame-read-options"),
  fieldIds: z.array(z.string()),
});
export const FrameReadOptionsResponseSchema = z.object({ options: z.array(OptionsEntrySchema) });

// ── multi-step (SPEC §9) ──────────────────────────────────────────────────────
/** content script → panel: the page moved to a different step (fields replaced). */
export const StepChangedSchema = z.object({ type: z.literal("step-changed"), url: z.string() });

export const AdvanceRequestSchema = z.object({
  type: z.literal("advance"),
  tabId: z.number().int().optional(),
});
export type AdvanceRequest = z.infer<typeof AdvanceRequestSchema>;

export const AdvanceOutcomeSchema = z.discriminatedUnion("clicked", [
  z.object({ clicked: z.literal(true), label: z.string() }),
  z.object({
    clicked: z.literal(false),
    reason: z.enum(["no_next_button", "refused_submit_like"]),
  }),
]);
export const AdvanceResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), outcome: AdvanceOutcomeSchema }),
  z.object({ ok: z.literal(false), code: ScanErrorCodeSchema, message: z.string() }),
]);
export type AdvanceResponse = z.infer<typeof AdvanceResponseSchema>;

export const FrameAdvanceRequestSchema = z.object({ type: z.literal("frame-advance") });
export const FrameAdvanceResponseSchema = z.object({ outcome: AdvanceOutcomeSchema });
