import type { ElementRegistry } from "../extract";
import type { FillItem, FillResult, ResumePayload } from "../messaging";
import { enhancedCompanion } from "../extract/enhanced";
import { isVisible } from "../extract/visibility";
import { selectComboboxOption, type ComboEnv } from "./combobox";
import { ForbiddenClickError, safeClick } from "./guard";
import { highlight } from "./highlight";
import { watchFilled } from "./reset-guard";
import {
  attachFileOrDrop,
  base64ToBytes,
  setRichText,
  setSelect,
  sleep as realSleep,
  writeText,
} from "./setters";

export interface FillContext {
  registry: ElementRegistry;
  resume?: ResumePayload | undefined;
  /** Injected so tests run instantly. */
  sleep?: (ms: number) => Promise<void>;
  /** SPEC §8.7: 50–150 ms between fields so blur-validation and re-renders can settle. */
  jitter?: () => number;
  typingDelay?: number;
  combo?: ComboEnv;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const TEXT_TYPES = new Set(["text", "email", "tel", "url", "number", "date", "textarea"]);
const result = (item: FillItem, status: FillResult["status"], detail?: string): FillResult => ({
  fieldId: item.fieldId,
  status,
  ...(detail ? { detail } : {}),
});

/** Native inputs or ARIA role=radio/checkbox widgets. */
const isChecked = (el: Element): boolean =>
  el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true";

function groupMembers(ctx: FillContext, item: FillItem, el: Element): HTMLElement[] {
  const m = ctx.registry
    .members(item.fieldId)
    .filter((x): x is HTMLElement => x instanceof HTMLElement);
  return m.length > 0 ? m : el instanceof HTMLElement ? [el] : [];
}

async function apply(item: FillItem, el: Element, ctx: FillContext): Promise<FillResult> {
  const { type, value } = item;
  const nonEmpty = (v: boolean) => v && !item.overwrite;

  if (type === "file") {
    if (!(el instanceof HTMLInputElement) || el.type !== "file")
      return result(item, "unsupported", "Not a file input");
    if (nonEmpty((el.files?.length ?? 0) > 0)) return result(item, "skipped_filled");
    if (value !== true) return result(item, "failed", "Nothing to attach");
    if (!ctx.resume) return result(item, "failed", "Resume not loaded");
    const ok = await attachFileOrDrop(
      el,
      base64ToBytes(ctx.resume.base64),
      ctx.resume.name,
      ctx.resume.mime,
      {
        inputVisible: isVisible(el, { checkSize: ctx.combo?.checkSize ?? true }),
        ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
      },
    );
    return ok ? result(item, "filled") : result(item, "failed", "Site rejected the file");
  }

  if (type === "checkbox") {
    if (!(el instanceof HTMLElement)) return result(item, "unsupported");
    const want = value === true;
    if (isChecked(el) === want) return result(item, "filled");
    if (nonEmpty(isChecked(el))) return result(item, "skipped_filled");
    safeClick(el);
    return isChecked(el) === want
      ? result(item, "filled")
      : result(item, "failed", "Did not stick");
  }

  if (type === "radio" || type === "checkbox_group") {
    const members = groupMembers(ctx, item, el);
    const options = item.options ?? [];
    if (members.length === 0) return result(item, "unsupported", "Group members not found");
    const wanted = (Array.isArray(value) ? value : [String(value)]).map(norm);
    const targets = new Set(options.flatMap((o, i) => (wanted.includes(norm(o)) ? [i] : [])));
    if (targets.size === 0) return result(item, "failed", "Value is not one of the options");
    if (nonEmpty(members.some(isChecked))) return result(item, "skipped_filled");
    for (const [i, m] of members.entries()) {
      const want = targets.has(i);
      if (type === "radio" ? want && !isChecked(m) : isChecked(m) !== want) safeClick(m);
    }
    const ok = members.every((m, i) =>
      type === "radio" ? !targets.has(i) || isChecked(m) : isChecked(m) === targets.has(i),
    );
    return ok ? result(item, "filled") : result(item, "failed", "Did not stick");
  }

  if (el instanceof HTMLSelectElement) {
    if (nonEmpty(el.selectedIndex > 0 && el.value !== "")) return result(item, "skipped_filled");
    return setSelect(el, value as string | string[])
      ? result(item, "filled")
      : result(item, "failed", "Option not found in the list");
  }

  if (type === "richtext" || (el instanceof HTMLElement && el.isContentEditable)) {
    if (!(el instanceof HTMLElement)) return result(item, "unsupported");
    if (nonEmpty((el.textContent ?? "").trim() !== "")) return result(item, "skipped_filled");
    return setRichText(el, String(value))
      ? result(item, "filled")
      : result(item, "failed", "Did not stick");
  }

  if (
    TEXT_TYPES.has(type) &&
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
  ) {
    if (el.readOnly) {
      return result(
        item,
        "unsupported",
        type === "date"
          ? "Calendar-only date field: pick the date yourself"
          : "Read-only field: fill it manually",
      );
    }
    if (nonEmpty(el.value.trim() !== "")) return result(item, "skipped_filled");
    const ok = await writeText(el, String(value), ctx.typingDelay);
    return ok ? result(item, "filled") : result(item, "failed", "The page rejected the value");
  }

  if (type === "combobox" || type === "select" || type === "multiselect") {
    if (el instanceof HTMLInputElement && el.value.trim() !== "" && !item.overwrite) {
      return result(item, "skipped_filled");
    }
    const wanted = (Array.isArray(value) ? value : [String(value)]).filter(Boolean);
    for (const w of wanted) {
      const r = await selectComboboxOption(el, w, ctx.combo);
      if (r.status === "failed")
        return result(item, "failed", `${r.detail}; choose this one manually`);
    }
    return result(item, "filled");
  }

  return result(item, "unsupported", "This kind of field is not supported yet; fill it manually");
}

export async function fillItem(item: FillItem, ctx: FillContext): Promise<FillResult> {
  const el = ctx.registry.get(item.fieldId);
  if (!el) return result(item, "not_found", "Field is gone; re-scan");
  let res: FillResult;
  if (!item.apply || item.value === null) {
    res = result(item, "highlighted");
  } else {
    try {
      res = await apply(item, el, ctx);
    } catch (e) {
      res =
        e instanceof ForbiddenClickError
          ? result(item, "failed", "Looks like a Submit/Apply control; fill manually")
          : result(item, "failed", e instanceof Error ? e.message : "Fill failed");
    }
  }
  // A site script may reset the form right after we fill it (late-initialised form plugins): repair once or twice.
  if (res.status === "filled" && item.apply && item.type !== "file")
    watchFilled(el, () => apply({ ...item, overwrite: true }, el, ctx));
  const color = res.status === "failed" || res.status === "unsupported" ? "red" : item.color;
  // For hidden-native enhanced selects, outline the widget the owner actually sees.
  if (color) highlight(enhancedCompanion(el) ?? el, color);
  return res;
}

/** Fills items in the order given (DOM order), pausing briefly after each real write. */
export async function fillItems(items: FillItem[], ctx: FillContext): Promise<FillResult[]> {
  const sleep = ctx.sleep ?? realSleep;
  const jitter = ctx.jitter ?? (() => 50 + Math.random() * 100);
  const out: FillResult[] = [];
  for (const item of items) {
    const r = await fillItem(item, ctx);
    out.push(r);
    if (r.status === "filled") await sleep(jitter());
  }
  return out;
}
