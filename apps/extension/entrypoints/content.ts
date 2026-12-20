import { detectBlockers } from "../src/blockers";
import { ElementRegistry, scanFrame } from "../src/extract";
import { scrapeJob } from "../src/jd/scrape";
import { clearHighlights, flash } from "../src/fill/highlight";
import { advanceStep } from "../src/steps/advance";
import { createStepWatcher } from "../src/steps/watcher";
import { readComboboxOptions } from "../src/fill/combobox";
import { fillItems } from "../src/fill/filler";
import {
  FrameAdvanceRequestSchema,
  FrameClearRequestSchema,
  FrameFillRequestSchema,
  FrameFlashRequestSchema,
  FrameReadOptionsRequestSchema,
  FrameScanRequestSchema,
  type FrameFillResponse,
  type FrameScanResponse,
} from "../src/messaging";

const LOADED = "__jobAutofillLoaded";

/**
 * Injected on demand (activeTab + scripting) into every frame of the tab the user activated. It
 * registers once per frame; re-injecting on re-scan is a no-op.
 */
export default defineContentScript({
  matches: [],
  registration: "runtime",
  main() {
    const g = globalThis as Record<string, unknown>;
    if (g[LOADED]) return;
    g[LOADED] = true;

    const registry = new ElementRegistry();
    let watcherFrameId = 0;
    let epoch = 0;
    // Started on the first scan (the owner activated the extension on this tab), never at load.
    const watcher = createStepWatcher({
      doc: document,
      win: window,
      // A throwaway registry keeps the live element ids valid while we compare field signatures.
      collect: () =>
        scanFrame({ frameId: watcherFrameId, registry: new ElementRegistry() }).fields.map(
          (f) => f.signature,
        ),
      notify: (url) => {
        chrome.runtime.sendMessage({ type: "step-changed", url }).catch(() => undefined);
      },
    });
    let watching = false;
    chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
      const scan = FrameScanRequestSchema.safeParse(raw);
      if (scan.success) {
        epoch++;
        const { fields, unreadableShadowHosts } = scanFrame({
          frameId: scan.data.frameId,
          registry,
          idPrefix: `s${epoch}.`,
        });
        watcherFrameId = scan.data.frameId;
        const signatures = fields.map((f) => f.signature);
        if (watching) watcher.rebase(signatures);
        else {
          watcher.start(signatures);
          watching = true;
        }
        const response: FrameScanResponse = {
          fields,
          unreadableShadowHosts,
          blockers: detectBlockers(document),
          url: location.href,
          ...(window.top === window
            ? { job: scrapeJob(document, location.href), title: document.title }
            : {}),
        };
        sendResponse(response);
        return false;
      }
      const fill = FrameFillRequestSchema.safeParse(raw);
      if (fill.success) {
        void fillItems(fill.data.items, { registry, resume: fill.data.resume }).then((results) => {
          sendResponse({ results } satisfies FrameFillResponse);
        });
        return true; // async
      }
      if (FrameAdvanceRequestSchema.safeParse(raw).success) {
        sendResponse({ outcome: advanceStep(document) });
        return false;
      }
      const read = FrameReadOptionsRequestSchema.safeParse(raw);
      if (read.success) {
        void (async () => {
          const options = [];
          // One dropdown at a time: opening several popups at once confuses both pages and the driver.
          for (const fieldId of read.data.fieldIds) {
            const el = registry.get(fieldId);
            options.push({
              fieldId,
              options: el ? ((await readComboboxOptions(el)) ?? null) : null,
            });
          }
          sendResponse({ options });
        })();
        return true;
      }
      const flashReq = FrameFlashRequestSchema.safeParse(raw);
      if (flashReq.success) {
        const el = registry.get(flashReq.data.fieldId);
        if (el) flash(el);
        sendResponse({ ok: true });
        return false;
      }
      if (FrameClearRequestSchema.safeParse(raw).success) {
        clearHighlights();
        sendResponse({ ok: true });
        return false;
      }
      return false;
    });
  },
});
