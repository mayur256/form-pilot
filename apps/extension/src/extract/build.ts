import type { FieldRecord, FieldType } from "@job-autofill/shared";
import { groupLabel, legendOf, optionLabel, resolveLabel } from "./label";
import {
  ariaOptions,
  controlledListbox,
  datalistOptions,
  isPlaceholderOption,
  selectOptions,
} from "./options";
import { fieldSignature } from "./signature";
import { cleanLabel, collapse, truncate, MAX_SIGNAL_CHARS } from "./text";
import type { VisibilityOptions } from "./visibility";
import type { Candidate } from "./walker";
import { isDropzoneProxy } from "./dropzone";

type FieldCore = Omit<FieldRecord, "id" | "frameId">;

export interface BuiltField {
  core: FieldCore;
  el: Element;
  /** Radio / checkbox group members, aligned with `core.options`. */
  members?: Element[];
}

const ARIA_ALLOW = [
  "role",
  "aria-label",
  "aria-description",
  "aria-haspopup",
  "aria-autocomplete",
  "aria-multiselectable",
] as const;

const isInput = (el: Element): el is HTMLInputElement => el.localName === "input";
const inputType = (el: Element) => (isInput(el) ? (el.type || "text").toLowerCase() : "");

export function fieldTypeOf(el: Element): FieldType {
  const role = el.getAttribute("role");
  if (isInput(el)) {
    if (isDropzoneProxy(el)) return "file";
    if (role === "combobox" || el.hasAttribute("list")) return "combobox";
    switch (inputType(el)) {
      case "email":
        return "email";
      case "tel":
        return "tel";
      case "url":
        return "url";
      case "number":
      case "range":
        return "number";
      case "date":
      case "datetime-local":
      case "month":
      case "week":
        return "date";
      case "checkbox":
        return "checkbox";
      case "radio":
        return "radio";
      case "file":
        return "file";
      default:
        return "text";
    }
  }
  if (el.localName === "button" || el.getAttribute("aria-haspopup") === "listbox")
    return "combobox";
  if (el.localName === "select")
    return (el as HTMLSelectElement).multiple ? "multiselect" : "select";
  if (el.localName === "textarea") return "textarea";
  if (role === "combobox") return "combobox";
  if (role === "listbox")
    return el.getAttribute("aria-multiselectable") === "true" ? "multiselect" : "select";
  if (role === "radiogroup") return "radio";
  if (role === "checkbox") return "checkbox";
  return "richtext"; // contenteditable or role=textbox
}

function helperText(el: Element): string | undefined {
  const root = el.getRootNode() as Document | ShadowRoot;
  const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const described = collapse(
    ids.map((id) => root.getElementById?.(id)?.textContent ?? "").join(" "),
  );
  if (described) return truncate(described);
  const next = el.nextElementSibling ?? el.parentElement?.nextElementSibling ?? null;
  if (
    next?.matches(
      "small, .help, .hint, .help-text, .helper, .description, [class*='help'], [class*='hint'], [class*='description']",
    ) &&
    !next.querySelector("input, select, textarea")
  ) {
    const t = collapse(next.textContent ?? "");
    if (t) return truncate(t);
  }
  return undefined;
}

function ariaSignals(el: Element): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const name of ARIA_ALLOW) {
    const v = el.getAttribute(name);
    if (v) out[name] = truncate(collapse(v));
  }
  return Object.keys(out).length ? out : undefined;
}

function currentValueOf(el: Element, type: FieldType, options?: string[]): string | undefined {
  let v = "";
  if (isInput(el) && (type === "checkbox" || type === "radio")) v = el.checked ? "true" : "";
  else if (el.localName === "select") {
    const sel = el as HTMLSelectElement;
    v = [...sel.selectedOptions]
      .filter((o) => o.value !== "")
      .map((o) => collapse(o.textContent ?? ""))
      .filter((t) => !options || options.includes(t))
      .join(", ");
  } else if (type === "file") v = "";
  else if (el.localName === "button")
    v = isPlaceholderOption(el.textContent ?? "", "") ? "" : (el.textContent ?? "");
  else if (isInput(el) || el.localName === "textarea") v = (el as HTMLInputElement).value;
  else v = el.textContent ?? "";
  v = collapse(v);
  return v ? v.slice(0, 200) : undefined;
}

const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : undefined);

/** Builds a record for one non-grouped control. */
function buildSingle(c: Candidate, vis: VisibilityOptions): BuiltField {
  const el = c.el;
  const type = fieldTypeOf(el);
  const isToggle = type === "checkbox";
  const resolved = resolveLabel(el, vis, { inlineFollowing: isToggle });
  let options: string[] | undefined;
  if (el.localName === "select") options = selectOptions(el as HTMLSelectElement);
  else if (type === "combobox") {
    options = isInput(el) ? datalistOptions(el) : undefined;
    const lb = controlledListbox(el);
    const fromListbox = lb ? ariaOptions(lb) : [];
    if (fromListbox.length) options = fromListbox;
  } else if (el.getAttribute("role") === "listbox") options = ariaOptions(el);
  const groupRequired =
    el.closest("[aria-required='true']") !== null && el.getAttribute("role") === "radiogroup";

  const placeholder = collapse(el.getAttribute("placeholder") ?? "");
  const core: FieldCore = {
    label: resolved.text,
    type,
    required:
      (el as HTMLInputElement).required === true ||
      el.getAttribute("aria-required") === "true" ||
      resolved.requiredMark ||
      groupRequired,
    signature: "",
    ...(placeholder ? { hint: truncate(placeholder) } : {}),
    ...opt("helper", helperText(el)),
    ...opt("name", attr(el, "name")),
    ...opt("htmlId", attr(el, "id")),
    ...opt("autocomplete", autocompleteOf(el)),
    ...opt("aria", ariaSignals(el)),
    ...opt("section", sectionFor(c, "")),
    ...(options && options.length ? { options } : {}),
    ...opt("maxLength", positive((el as HTMLInputElement).maxLength)),
    ...opt("currentValue", currentValueOf(el, type, options)),
  };
  return { core, el };
}

function attr(el: Element, name: string): string | undefined {
  const v = el.getAttribute(name);
  return v ? truncate(collapse(v), MAX_SIGNAL_CHARS) : undefined;
}
function opt<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;
}
function autocompleteOf(el: Element): string | undefined {
  const v = (el.getAttribute("autocomplete") ?? "").trim().toLowerCase();
  if (!v || v === "on" || v === "off" || v === "nope" || v === "false") return undefined;
  return v.split(/\s+/).pop(); // drop "section-x shipping" prefixes, keep the field token
}
/** Innermost fieldset legend that isn't the field's own label, else the nearest heading. */
function sectionFor(c: Candidate, labelLegend: string): string | undefined {
  const legend = [...c.legends].reverse().find((l) => l !== labelLegend);
  return legend || c.heading || undefined;
}

function buildGroup(
  members: Candidate[],
  vis: VisibilityOptions,
  kind: "radio" | "checkbox_group",
): BuiltField {
  const els = members.map((m) => m.el);
  const first = members[0]!;
  const g = groupLabel(els, vis);
  const options = els.map((e) => optionLabel(e));
  const required =
    els.some(
      (e) => (e as HTMLInputElement).required || e.getAttribute("aria-required") === "true",
    ) ||
    g.requiredMark ||
    els[0]!.closest("[aria-required='true']") !== null;
  const core: FieldCore = {
    label: g.text,
    type: kind,
    required,
    signature: "",
    ...opt("helper", helperText(els[0]!)),
    ...opt("name", attr(els[0]!, "name")),
    ...opt("htmlId", undefined),
    ...opt("aria", ariaSignals(els[0]!.closest("[role='radiogroup'], [role='group']") ?? els[0]!)),
    ...opt("section", sectionFor(first, g.fromLegend ? legendOf(els[0]!) : "")),
    options,
    ...opt("currentValue", currentGroupValue(els, options)),
  };
  return { core, el: els[0]!, members: els };
}

function currentGroupValue(els: Element[], options: string[]): string | undefined {
  const checked = els.flatMap((e, i) =>
    (e as HTMLInputElement).checked ? [options[i] ?? ""] : [],
  );
  return checked.length ? checked.join(", ").slice(0, 200) : undefined;
}

/** Custom `role=radiogroup` with `role=radio` children. */
function buildAriaRadiogroup(c: Candidate, vis: VisibilityOptions): BuiltField {
  const base = buildSingle(c, vis);
  const radios = [...c.el.querySelectorAll("[role='radio']")];
  const options = radios.map(
    (r) => cleanLabel(r.getAttribute("aria-label") || r.textContent || "").text,
  );
  const checked = radios.flatMap((r, i) =>
    r.getAttribute("aria-checked") === "true" ? [options[i] ?? ""] : [],
  );
  base.core.options = options;
  if (checked.length) base.core.currentValue = checked.join(", ");
  return { ...base, members: radios };
}

/** Groups native radios/checkboxes, builds records, and returns them in document order. */
export function buildFields(cands: Candidate[], vis: VisibilityOptions): BuiltField[] {
  const out: { index: number; built: BuiltField }[] = [];
  const buckets = new Map<
    string,
    { index: number; members: Candidate[]; kind: "radio" | "checkbox" }
  >();

  cands.forEach((c, index) => {
    const el = c.el;
    const t = inputType(el);
    if ((t === "radio" || t === "checkbox") && isInput(el)) {
      const scope = el.form ?? el.getRootNode();
      const key = el.name ? `${t}|${el.name}` : `${t}|#${index}`;
      const perScope = scopeId(scope);
      const k = `${perScope}|${key}`;
      const b = buckets.get(k);
      if (b) b.members.push(c);
      else buckets.set(k, { index, members: [c], kind: t });
    } else if (el.getAttribute("role") === "radiogroup") {
      out.push({ index, built: buildAriaRadiogroup(c, vis) });
    } else {
      out.push({ index, built: buildSingle(c, vis) });
    }
  });

  // Same-name radios are one question; same-name checkboxes are a group; lone checkboxes stay single,
  // except ≥2 checkboxes sharing a fieldset with a legend, which read as one "select all" question.
  const looseCheckboxes = new Map<Element, { index: number; members: Candidate[] }>();
  for (const b of buckets.values()) {
    if (b.kind === "radio")
      out.push({ index: b.index, built: buildGroup(b.members, vis, "radio") });
    else if (b.members.length > 1)
      out.push({ index: b.index, built: buildGroup(b.members, vis, "checkbox_group") });
    else {
      const fs = b.members[0]!.el.closest("fieldset");
      if (fs && fs.querySelector(":scope > legend")) {
        const g = looseCheckboxes.get(fs) ?? { index: b.index, members: [] };
        g.members.push(b.members[0]!);
        g.index = Math.min(g.index, b.index);
        looseCheckboxes.set(fs, g);
      } else out.push({ index: b.index, built: buildSingle(b.members[0]!, vis) });
    }
  }
  for (const g of looseCheckboxes.values()) {
    out.push({
      index: g.index,
      built:
        g.members.length > 1
          ? buildGroup(g.members, vis, "checkbox_group")
          : buildSingle(g.members[0]!, vis),
    });
  }

  const ordered = out.sort((a, b) => a.index - b.index).map(({ built }) => built);
  refineLabels(ordered);
  return ordered.map((built) => {
    built.core.signature = fieldSignature({
      label: built.core.label,
      type: built.core.type,
      options: built.core.options,
      autocomplete: built.core.autocomplete,
      name: built.core.name,
    });
    return built;
  });
}

const SUBLABEL = /^(first|last|middle|given|family|sur)$/i;
const FILE_BOILERPLATE =
  /choose\s+files?|no\s+files?\s+(chosen|selected)|select\s+files?|drop\s+files?\s+here/gi;

/**
 * Post-pass over finished fields, fixing two patterns real pages produce:
 *  1. A file input's label is the browser's own widget text ("Choose FileNo file chosen", "Browse").
 *  2. One visible group label ("Your Name", "Address") covers several inputs that only differ by
 *     placeholder ("First Name", "Last Name" / "City", "State"); each input gets its placeholder as
 *     its label and the group label is kept as its section, so nothing is lost.
 */
export function refineLabels(fields: BuiltField[]): void {
  for (const { core } of fields) {
    if (core.type !== "file") continue;
    const cleaned = core.label.replace(FILE_BOILERPLATE, " ").replace(/\s+/g, " ").trim();
    core.label = /^browse\.{0,3}$/i.test(cleaned) ? "" : cleaned;
  }

  // "First" / "Last" under a "Name" group (Gravity Forms, WPForms, Formidable…) are sub-labels.
  for (const { core } of fields) {
    if (SUBLABEL.test(core.label) && /\bname\b/i.test(core.section ?? ""))
      core.label = `${core.label} Name`;
  }

  const groups = new Map<string, FieldCore[]>();
  for (const { core } of fields) {
    if (!core.label || core.type === "radio" || core.type === "checkbox_group") continue;
    const key = `${core.section ?? ""}|${core.label.toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), core]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const hints = group.map((c) => c.hint?.trim().toLowerCase() ?? "");
    const distinct = new Set(hints.filter(Boolean));
    // Only when the placeholders genuinely tell the controls apart.
    if (distinct.size < 2) continue;
    for (const c of group) {
      const hint = c.hint?.trim();
      if (!hint || hints.filter((h) => h === hint.toLowerCase()).length > 1) continue;
      if (hint.toLowerCase() === c.label.toLowerCase()) continue;
      if (!c.section) c.section = c.label;
      c.label = hint;
    }
  }
}

const scopeIds = new WeakMap<object, number>();
let nextScope = 0;
function scopeId(scope: object): number {
  let id = scopeIds.get(scope);
  if (id === undefined) scopeIds.set(scope, (id = nextScope++));
  return id;
}
