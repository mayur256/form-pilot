import { ElementRegistry, scanFrame } from "../../apps/extension/src/extract";
import { isEnhancedWidgetPart } from "../../apps/extension/src/extract/enhanced";
import { scrapeJob } from "../../apps/extension/src/jd/scrape";

// Page-world stand-in for the content script, used by the accuracy harness.
const registry = new ElementRegistry();
const CONTROL_SEL =
  "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=combobox], [role=textbox], [role=radio], [role=checkbox], [role=switch], [role=listbox], button[aria-haspopup]";
/** Review aid for fixture intake: visible controls the extractor did not turn into fields. */
(globalThis as Record<string, unknown>).__jobAutofillUnclaimed = () =>
  [...document.querySelectorAll(CONTROL_SEL)]
    .filter((el) => !registry.has(el) && !isEnhancedWidgetPart(el))
    .filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && (r.width > 0 || r.height > 0);
    })
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute("type") ?? el.getAttribute("role") ?? "",
      name: el.getAttribute("name") ?? "",
      id: el.id,
      label: el.getAttribute("aria-label") ?? "",
    }));
(globalThis as Record<string, unknown>).__jobAutofillScan = (frameId: number) => ({
  ...scanFrame({ frameId, registry }),
  url: location.href,
  job: window.top === window ? scrapeJob(document, location.href) : undefined,
});

import { readComboboxOptions, selectComboboxOption } from "../../apps/extension/src/fill/combobox";

const g = globalThis as Record<string, unknown>;
/** Drive one widget by CSS selector (the harness measures the driver independent of extraction). */
g.__jobAutofillComboSelect = (selector: string, value: string) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`no element for ${selector}`);
  return selectComboboxOption(el, value);
};
g.__jobAutofillComboRead = (selector: string) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`no element for ${selector}`);
  return readComboboxOptions(el);
};

import { attachFileOrDrop, base64ToBytes } from "../../apps/extension/src/fill/setters";
import { isVisible } from "../../apps/extension/src/extract/visibility";

g.__jobAutofillAttach = (selector: string, b64: string) => {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`no element for ${selector}`);
  return attachFileOrDrop(input, base64ToBytes(b64), "Resume.pdf", "application/pdf", {
    inputVisible: isVisible(input, { checkSize: true }),
  });
};
