import type { FieldRecord } from "@job-autofill/shared";
import {
  CONTENT_SCRIPT_FILE,
  FrameScanResponseSchema,
  ScanRequestSchema,
  type FrameScanResponse,
  type BlockerKindMsg,
  type FrameSummary,
  type ScanErrorCode,
  type ScanResponse,
} from "./messaging";

export interface FrameResult {
  frameId: number;
  res?: FrameScanResponse;
  error?: string;
}

/** Maps a `chrome.scripting` failure to a code and advice the panel can show. */
export function classifyInjectionError(err: unknown): { code: ScanErrorCode; message: string } {
  const text = err instanceof Error ? err.message : String(err);
  if (
    /cannot access|missing host permission|activeTab|permission/i.test(text) &&
    !/chrome:\/\/|extensions gallery|chrome web store/i.test(text)
  ) {
    return {
      code: "no_permission",
      message:
        "No access to this tab. Click the extension icon (or press Alt+Shift+F) while this tab is active, then scan again. Chrome never allows extensions on chrome:// pages or the Chrome Web Store.",
    };
  }
  if (
    /chrome:\/\/|extensions gallery|chrome web store|cannot be scripted|about:|devtools|pdf/i.test(
      text,
    )
  ) {
    return {
      code: "cannot_inject",
      message:
        "Chrome doesn't allow extensions on this kind of page. Open the job application page and scan there.",
    };
  }
  return { code: "failed", message: text || "Scan failed." };
}

/** Pure: merges per-frame results (top frame first) into one panel response. */
export function aggregate(
  page: { url: string; title: string },
  results: FrameResult[],
  injectionWarnings: string[] = [],
  tabId?: number,
): ScanResponse {
  const ordered = [...results].sort((a, b) => a.frameId - b.frameId);
  const warnings = [...injectionWarnings];
  const fields: FieldRecord[] = [];
  const frames: FrameSummary[] = [];
  const blockers = new Set<BlockerKindMsg>();
  let top: FrameScanResponse | undefined;

  for (const r of ordered) {
    if (!r.res) {
      warnings.push(
        `Frame ${r.frameId} could not be scanned${r.error ? ` (${r.error})` : ""}. Fill its fields manually.`,
      );
      continue;
    }
    if (r.frameId === 0) top = r.res;
    fields.push(...r.res.fields);
    for (const b of r.res.blockers) blockers.add(b);
    frames.push({
      frameId: r.frameId,
      url: r.res.url,
      fieldCount: r.res.fields.length,
      unreadableShadowHosts: r.res.unreadableShadowHosts,
    });
    if (r.res.unreadableShadowHosts > 0) {
      warnings.push(
        `${r.res.unreadableShadowHosts} element(s) in frame ${r.frameId} hide fields in closed shadow DOM that can't be read. Fill those manually.`,
      );
    }
  }

  return {
    ok: true,
    page: { url: page.url, title: top?.title ?? page.title },
    fields,
    frames,
    job: top?.job ?? { url: page.url },
    blockers: [...blockers],
    ...(tabId !== undefined ? { tabId } : {}),
    warnings,
  };
}

export const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms)),
  ]);

export async function resolveTab(tabId: number | undefined): Promise<chrome.tabs.Tab | undefined> {
  if (tabId !== undefined) return chrome.tabs.get(tabId).catch(() => undefined);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** Injects the content script into every frame (re-injection is a no-op); falls back to the top frame. */
export async function injectContent(
  tabId: number,
): Promise<
  | { ok: true; frameIds: number[]; warnings: string[] }
  | { ok: false; code: ScanErrorCode; message: string }
> {
  try {
    const injected = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: [CONTENT_SCRIPT_FILE],
    });
    return { ok: true, frameIds: injected.map((r) => r.frameId), warnings: [] };
  } catch (allFramesError) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_FILE] });
      return {
        ok: true,
        frameIds: [0],
        warnings: [
          "Only the top frame could be scanned; embedded frames need access too. Click the extension icon on this tab and scan again.",
        ],
      };
    } catch {
      return { ok: false, ...classifyInjectionError(allFramesError) };
    }
  }
}

export async function runScan(tabId?: number): Promise<ScanResponse> {
  const tab = await resolveTab(tabId);
  if (tab?.id === undefined)
    return { ok: false, code: "no_tab", message: "No active tab to scan." };
  const id = tab.id;

  const injection = await injectContent(id);
  if (!injection.ok) return injection;
  const { frameIds, warnings } = injection;

  const results = await Promise.all(
    frameIds.map(async (frameId): Promise<FrameResult> => {
      try {
        const raw: unknown = await withTimeout(
          chrome.tabs.sendMessage(id, { type: "frame-scan", frameId }, { frameId }),
          8000,
        );
        const parsed = FrameScanResponseSchema.safeParse(raw);
        return parsed.success
          ? { frameId, res: parsed.data }
          : { frameId, error: "invalid response" };
      } catch (e) {
        return { frameId, error: e instanceof Error ? e.message : "no response" };
      }
    }),
  );
  return aggregate({ url: tab.url ?? "", title: tab.title ?? "" }, results, warnings, id);
}

export function registerScanHandler(): void {
  chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const req = ScanRequestSchema.safeParse(raw);
    if (!req.success) return false;
    runScan(req.data.tabId).then(sendResponse, (e: unknown) =>
      sendResponse({
        ok: false,
        code: "failed",
        message: e instanceof Error ? e.message : "Scan failed.",
      } satisfies ScanResponse),
    );
    return true; // async response
  });
}
