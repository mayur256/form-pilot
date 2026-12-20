import type { FieldRecord } from "@job-autofill/shared";
import { buildFields } from "./build";
import { resetLabelCaches } from "./label";
import { ElementRegistry } from "./registry";
import type { VisibilityOptions } from "./visibility";
import { resetWalkerCaches, walk } from "./walker";
import { dropzoneFileInput } from "./dropzone";

export interface ScanOptions {
  frameId: number;
  registry: ElementRegistry;
  /**
   * Prepended to every field id. The content script passes a per-scan epoch so an id from an older
   * scan can never resolve to a different element in a newer one (stale plans must miss, not misfill).
   */
  idPrefix?: string;
  doc?: Document;
  /** Disable only under happy-dom, which has no layout engine. */
  checkSize?: boolean;
}

export interface FrameScan {
  fields: FieldRecord[];
  /** Custom elements whose (closed) shadow DOM could not be read; their fields need manual entry. */
  unreadableShadowHosts: number;
}

/** Extracts every fillable field in one frame and registers the live elements under ephemeral ids. */
export function scanFrame({
  frameId,
  registry,
  idPrefix = "",
  doc = document,
  checkSize = true,
}: ScanOptions): FrameScan {
  const vis: VisibilityOptions = { checkSize };
  registry.clear();
  resetLabelCaches(doc);
  resetWalkerCaches(doc);
  const { candidates, unreadableShadowHosts } = walk(doc, vis);
  const fields = buildFields(candidates, vis).map((b, i): FieldRecord => {
    const id = `${idPrefix}f${frameId}_${i + 1}`;
    registry.set(id, dropzoneFileInput(b.el) ?? b.el, b.members);
    return { id, frameId, ...b.core };
  });
  return { fields, unreadableShadowHosts };
}

export { ElementRegistry } from "./registry";
