import { FieldRecordSchema, JobInfoSchema } from "@job-autofill/shared";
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
  url: z.string(),
  /** Present only from the top frame. */
  job: JobInfoSchema.optional(),
  title: z.string().optional(),
});
export type FrameScanResponse = z.infer<typeof FrameScanResponseSchema>;

/** Path of the on-demand content script inside the built extension. */
export const CONTENT_SCRIPT_FILE = "content-scripts/content.js";
