import {
  ClearRequestSchema,
  FillRequestSchema,
  FlashRequestSchema,
  AdvanceRequestSchema,
  FrameAdvanceResponseSchema,
  FrameFillResponseSchema,
  FrameReadOptionsResponseSchema,
  ReadOptionsRequestSchema,
  type ReadOptionsRequest,
  type ReadOptionsResponse,
  type AdvanceRequest,
  type AdvanceResponse,
  type FillItem,
  type FillRequest,
  type FillResponse,
  type FillResult,
} from "./messaging";
import { injectContent, resolveTab, withTimeout } from "./scan-background";

/** Pure: items grouped by frame, DOM order preserved within each frame. */
export function groupByFrame(items: FillItem[]): Map<number, FillItem[]> {
  const out = new Map<number, FillItem[]>();
  for (const it of items) out.set(it.frameId, [...(out.get(it.frameId) ?? []), it]);
  return out;
}

const FILL_TIMEOUT_MS = 60_000;

export async function runFill(req: FillRequest): Promise<FillResponse> {
  const tab = await resolveTab(req.tabId);
  if (tab?.id === undefined) return { ok: false, code: "no_tab", message: "No active tab." };
  const id = tab.id;
  // Re-inject (no-op when present) so a fill still works after the service worker restarted.
  const injection = await injectContent(id);
  if (!injection.ok) return injection;

  const results: FillResult[] = [];
  await Promise.all(
    [...groupByFrame(req.items)].map(async ([frameId, items]) => {
      try {
        const raw: unknown = await withTimeout(
          chrome.tabs.sendMessage(
            id,
            { type: "frame-fill", items, ...(req.resume ? { resume: req.resume } : {}) },
            { frameId },
          ),
          FILL_TIMEOUT_MS,
        );
        const parsed = FrameFillResponseSchema.safeParse(raw);
        if (!parsed.success) throw new Error("invalid response");
        results.push(...parsed.data.results);
      } catch (e) {
        const detail = `Frame ${frameId} not reachable (${e instanceof Error ? e.message : "no response"}); re-scan`;
        for (const it of items) results.push({ fieldId: it.fieldId, status: "failed", detail });
      }
    }),
  );
  return { ok: true, results };
}

async function sendToFrame(tabId: number | undefined, frameId: number, msg: object): Promise<void> {
  const tab = await resolveTab(tabId);
  if (tab?.id === undefined) return;
  await chrome.tabs.sendMessage(tab.id, msg, { frameId }).catch(() => undefined);
}

export async function runClear(tabId?: number): Promise<void> {
  const tab = await resolveTab(tabId);
  if (tab?.id === undefined) return;
  const injection = await injectContent(tab.id);
  if (!injection.ok) return;
  await Promise.all(injection.frameIds.map((f) => sendToFrame(tab.id, f, { type: "frame-clear" })));
}

/** Click the step's Next/Continue in whichever frame has one (never Submit: the guard refuses it). */
export async function runAdvance(req: AdvanceRequest): Promise<AdvanceResponse> {
  const tab = await resolveTab(req.tabId);
  if (tab?.id === undefined) return { ok: false, code: "no_tab", message: "No active tab." };
  const id = tab.id;
  const injection = await injectContent(id);
  if (!injection.ok) return injection;
  let refused = false;
  for (const frameId of [...injection.frameIds].sort((a, b) => a - b)) {
    try {
      const raw: unknown = await withTimeout(
        chrome.tabs.sendMessage(id, { type: "frame-advance" }, { frameId }),
        4000,
      );
      const parsed = FrameAdvanceResponseSchema.safeParse(raw);
      if (!parsed.success) continue;
      if (parsed.data.outcome.clicked) return { ok: true, outcome: parsed.data.outcome };
      if (parsed.data.outcome.reason === "refused_submit_like") refused = true;
    } catch {
      /* frame not reachable: try the next one */
    }
  }
  return {
    ok: true,
    outcome: { clicked: false, reason: refused ? "refused_submit_like" : "no_next_button" },
  };
}

export async function runReadOptions(req: ReadOptionsRequest): Promise<ReadOptionsResponse> {
  const tab = await resolveTab(req.tabId);
  if (tab?.id === undefined) return { ok: false, code: "no_tab", message: "No active tab." };
  const id = tab.id;
  const injection = await injectContent(id);
  if (!injection.ok) return injection;
  const byFrame = new Map<number, string[]>();
  for (const f of req.fields)
    byFrame.set(f.frameId, [...(byFrame.get(f.frameId) ?? []), f.fieldId]);
  const options: { fieldId: string; options: string[] | null }[] = [];
  await Promise.all(
    [...byFrame].map(async ([frameId, fieldIds]) => {
      try {
        const raw: unknown = await withTimeout(
          chrome.tabs.sendMessage(id, { type: "frame-read-options", fieldIds }, { frameId }),
          fieldIds.length * 6000 + 2000,
        );
        const parsed = FrameReadOptionsResponseSchema.safeParse(raw);
        if (!parsed.success) throw new Error("invalid response");
        options.push(...parsed.data.options);
      } catch {
        for (const fieldId of fieldIds) options.push({ fieldId, options: null });
      }
    }),
  );
  return { ok: true, options };
}

export function registerFillHandler(): void {
  chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const fill = FillRequestSchema.safeParse(raw);
    if (fill.success) {
      runFill(fill.data).then(sendResponse, (e: unknown) =>
        sendResponse({
          ok: false,
          code: "failed",
          message: e instanceof Error ? e.message : "Fill failed.",
        } satisfies FillResponse),
      );
      return true;
    }
    const adv = AdvanceRequestSchema.safeParse(raw);
    if (adv.success) {
      runAdvance(adv.data).then(sendResponse, (e: unknown) =>
        sendResponse({
          ok: false,
          code: "failed",
          message: e instanceof Error ? e.message : "Advance failed.",
        } satisfies AdvanceResponse),
      );
      return true;
    }
    const readOpts = ReadOptionsRequestSchema.safeParse(raw);
    if (readOpts.success) {
      runReadOptions(readOpts.data).then(sendResponse, (e: unknown) =>
        sendResponse({
          ok: false,
          code: "failed",
          message: e instanceof Error ? e.message : "Reading options failed.",
        } satisfies ReadOptionsResponse),
      );
      return true;
    }
    const flash = FlashRequestSchema.safeParse(raw);
    if (flash.success) {
      void sendToFrame(flash.data.tabId, flash.data.frameId, {
        type: "frame-flash",
        fieldId: flash.data.fieldId,
      }).then(() => sendResponse({ ok: true }));
      return true;
    }
    const clear = ClearRequestSchema.safeParse(raw);
    if (clear.success) {
      void runClear(clear.data.tabId).then(() => sendResponse({ ok: true }));
      return true;
    }
    return false;
  });
}
