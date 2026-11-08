import type { FieldRecord } from "@job-autofill/shared";
import { buildFields } from "./build";
import { resetLabelCaches } from "./label";
import { ElementRegistry } from "./registry";
import type { VisibilityOptions } from "./visibility";
import { resetWalkerCaches, walk } from "./walker";

export interface ScanOptions {
  frameId: number;
  registry: ElementRegistry;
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
  doc = document,
  checkSize = true,
}: ScanOptions): FrameScan {
  const vis: VisibilityOptions = { checkSize };
  registry.clear();
  resetLabelCaches(doc);
  resetWalkerCaches(doc);
  const { candidates, unreadableShadowHosts } = walk(doc, vis);
  const fields = buildFields(candidates, vis).map((b, i): FieldRecord => {
    const id = `f${frameId}_${i + 1}`;
    registry.set(id, b.el, b.members);
    return { id, frameId, ...b.core };
  });
  return { fields, unreadableShadowHosts };
}

export { ElementRegistry } from "./registry";
