import { ElementRegistry, scanFrame } from "../../apps/extension/src/extract";
import { scrapeJob } from "../../apps/extension/src/jd/scrape";

// Page-world stand-in for the content script, used by the accuracy harness.
const registry = new ElementRegistry();
(globalThis as Record<string, unknown>).__jobAutofillScan = (frameId: number) => ({
  ...scanFrame({ frameId, registry }),
  url: location.href,
  job: window.top === window ? scrapeJob(document, location.href) : undefined,
});
