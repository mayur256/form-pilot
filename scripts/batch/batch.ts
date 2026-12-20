import { chromium, type BrowserContext, type Page } from "@playwright/test";

/**
 * M7 batch runner (SPEC §16, DEF-10). Drives the real extension panel for each URL in turn:
 * scan → map & fill → report. It stops there: it never clicks Submit/Apply/Next (the panel's own
 * guard and `autoAdvanceSteps` off see to that), it does not touch CAPTCHA/login pages (rule 7),
 * and it leaves each page open for the owner to review and submit by hand.
 */
export type BatchStatus = "filled" | "paused" | "no_fields" | "error";

export interface BatchResult {
  url: string;
  status: BatchStatus;
  fields: number;
  filled: number;
  review: number;
  missing: number;
  tokens: number;
  /** Why it paused or failed; never any field values. */
  note?: string;
}

export interface BatchOptions {
  urls: string[];
  /** Unpacked extension built with `JOB_AUTOFILL_E2E=1` (it carries the host permission a headless run needs). */
  extensionDir: string;
  serverUrl: string;
  token: string;
  userDataDir: string;
  headless?: boolean;
  /** Pause between pages so a list of URLs is not hammered (ms). */
  delayMs?: number;
  /** Close each page after it was reported. Off for real use: the owner reviews the open pages. */
  closePages?: boolean;
  /** Called with the job page just before it would be closed or left open (used by tests). */
  onPage?: (page: Page, result: BatchResult) => Promise<void> | void;
  log?: (line: string) => void;
}

const num = (s: string | undefined): number => Number((s ?? "0").replace(/,/g, ""));

async function authSettings(
  serverUrl: string,
  token: string,
): Promise<{ autoAdvanceSteps: boolean }> {
  const res = await fetch(new URL("/settings", serverUrl), {
    headers: { "X-Autofill-Token": token },
  });
  if (!res.ok) throw new Error(`Server refused /settings (HTTP ${res.status}); check the token.`);
  return (await res.json()) as { autoAdvanceSteps: boolean };
}

export async function runBatch(opts: BatchOptions): Promise<BatchResult[]> {
  const log = opts.log ?? (() => undefined);
  const settings = await authSettings(opts.serverUrl, opts.token);
  if (settings.autoAdvanceSteps) {
    throw new Error(
      "Turn off “Click Next when a step is complete” (autoAdvanceSteps) before a batch run: a batch must never move through a form on its own.",
    );
  }

  const ctx: BrowserContext = await chromium.launchPersistentContext(opts.userDataDir, {
    channel: "chromium",
    args: [
      `--disable-extensions-except=${opts.extensionDir}`,
      `--load-extension=${opts.extensionDir}`,
      ...(opts.headless === false ? [] : ["--headless=new"]),
    ],
  });
  const results: BatchResult[] = [];
  try {
    let [sw] = ctx.serviceWorkers();
    sw ??= await ctx.waitForEvent("serviceworker");
    const extId = new URL(sw.url()).host;

    for (const [i, url] of opts.urls.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, opts.delayMs ?? 1500));
      const page = await ctx.newPage();
      const result = await one(ctx, page, extId, url, opts);
      results.push(result);
      log(
        `${result.status.padEnd(9)} ${url}  ${result.fields} fields, ${result.filled} filled, ${result.review} review, ${result.missing} missing, ${result.tokens} tokens${result.note ? `  (${result.note})` : ""}`,
      );
      await opts.onPage?.(page, result);
      if (opts.closePages) await page.close();
    }
  } finally {
    if (opts.closePages !== false) await ctx.close();
    else (globalThis as { __batchContext?: BrowserContext }).__batchContext = ctx;
  }
  return results;
}

async function one(
  ctx: BrowserContext,
  page: Page,
  extId: string,
  url: string,
  opts: BatchOptions,
): Promise<BatchResult> {
  const empty = (status: BatchStatus, note?: string): BatchResult => ({
    url,
    status,
    fields: 0,
    filled: 0,
    review: 0,
    missing: 0,
    tokens: 0,
    ...(note ? { note } : {}),
  });
  let panel: Page | undefined;
  try {
    await page.goto(url, { waitUntil: "load", timeout: 45_000 });
    panel = await ctx.newPage();
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
    const tabId = await panel.evaluate(
      async (u) => (await chrome.tabs.query({ url: u }))[0]?.id,
      page.url().split("#")[0]!, // match patterns ignore fragments
    );
    if (tabId === undefined) return empty("error", "could not find the page's tab");
    await panel.evaluate(
      async (s) => chrome.storage.local.set({ serverUrl: s.serverUrl, token: s.token }),
      { serverUrl: opts.serverUrl, token: opts.token },
    );
    await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
    await panel.getByText("Server connected").waitFor({ timeout: 15_000 });

    await panel.getByRole("button", { name: "Scan page" }).click();
    const scanned = panel.getByText(/^\d+ fields? in/);
    const failed = panel.getByRole("alert").first();
    await scanned.or(failed).first().waitFor({ timeout: 30_000 });
    if (!(await scanned.isVisible()))
      return empty("error", (await failed.innerText()).slice(0, 200));
    const fields = num((await scanned.innerText()).match(/^(\d+)/)?.[1]);

    const paused = panel.getByText(/^Paused:/);
    if ((await paused.count()) > 0) {
      const why = (await paused.allInnerTexts()).join(" ").replace(/\s+/g, " ").slice(0, 200);
      return { ...empty("paused", why), fields };
    }
    if (fields === 0) return empty("no_fields");

    await panel.getByRole("button", { name: /Map/ }).click();
    const summary = panel.getByText(/\d+ filled · \d+ to review · \d+ missing/);
    const mapError = panel.getByRole("alert").first();
    await summary.or(mapError).first().waitFor({ timeout: 120_000 });
    if (!(await summary.isVisible()))
      return { ...empty("error", (await mapError.innerText()).slice(0, 200)), fields };
    // The line shows up when mapping ends; the fill results land a moment later. Wait for it to settle.
    let text = await summary.innerText();
    for (let stable = 0; stable < 4;) {
      await panel.waitForTimeout(400);
      const now = await summary.innerText();
      stable = now === text ? stable + 1 : 0;
      text = now;
    }
    const m = text.match(/(\d+) filled · (\d+) to review · (\d+) missing · (\d+) tokens/);
    return {
      url,
      status: "filled",
      fields,
      filled: num(m?.[1]),
      review: num(m?.[2]),
      missing: num(m?.[3]),
      tokens: num(m?.[4]),
    };
  } catch (e) {
    return empty(
      "error",
      (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 200),
    );
  } finally {
    await panel?.close().catch(() => undefined);
  }
}
