import { ElementRegistry, scanFrame } from "../src/extract";
import { scrapeJob } from "../src/jd/scrape";
import { FrameScanRequestSchema, type FrameScanResponse } from "../src/messaging";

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
    chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
      const msg = FrameScanRequestSchema.safeParse(raw);
      if (!msg.success) return false;
      const { fields, unreadableShadowHosts } = scanFrame({ frameId: msg.data.frameId, registry });
      const response: FrameScanResponse = {
        fields,
        unreadableShadowHosts,
        url: location.href,
        ...(window.top === window
          ? { job: scrapeJob(document, location.href), title: document.title }
          : {}),
      };
      sendResponse(response);
      return false;
    });
  },
});
