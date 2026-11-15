import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ScanResponseSchema } from "../../apps/extension/src/messaging";
import { scoreFixture, type ActualField, type ExpectedFixture } from "../lib/score";
import { FIXTURES_DIR, startFixtureServers } from "./static-server";

/**
 * The real extension in real Chromium: on-demand injection into all frames, per-frame messaging,
 * aggregation in the background worker, and the panel's Scan tab. Uses the E2E build, which only
 * differs from production by adding <all_urls> (Playwright can't grant activeTab).
 */
const EXTENSION_DIR = join(import.meta.dirname, "../../apps/extension/.output-e2e/chrome-mv3");

let servers: Awaited<ReturnType<typeof startFixtureServers>>;
let ctx: BrowserContext;
let extId: string;

test.beforeAll(async () => {
  execSync("pnpm --filter @job-autofill/extension build", {
    env: { ...process.env, JOB_AUTOFILL_E2E: "1" },
    stdio: "ignore",
  });
  servers = await startFixtureServers();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pw-ext-")), {
    channel: "chromium",
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      "--headless=new",
    ],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  extId = new URL(sw.url()).host;
});
test.afterAll(async () => {
  await ctx?.close();
  await servers?.close();
});

async function openFixture(name: string): Promise<Page> {
  const page = await ctx.newPage();
  await page.goto(`${servers.origin}/${name}/index.html`, { waitUntil: "load" });
  for (const f of page.frames()) await f.waitForLoadState("load");
  return page;
}

/** Opens the panel in a tab and returns the id of the tab showing `fixtureUrl`. */
async function panelFor(fixtureUrl: string): Promise<{ panel: Page; tabId: number }> {
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  const tabId = await panel.evaluate(
    async (url) => (await chrome.tabs.query({ url }))[0]?.id,
    fixtureUrl,
  );
  if (tabId === undefined) throw new Error("fixture tab not found");
  return { panel, tabId };
}

for (const name of ["iframe-embed", "closed-shadow", "plain-html"]) {
  test(`scan message returns the expected fields for ${name}`, async () => {
    const expected = JSON.parse(
      readFileSync(join(FIXTURES_DIR, name, "expected.json"), "utf8"),
    ) as ExpectedFixture;
    const target = expected.extension ?? expected;
    const fixture = await openFixture(name);
    const { panel, tabId } = await panelFor(fixture.url());

    const raw = await panel.evaluate(
      (id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }),
      tabId,
    );
    const res = ScanResponseSchema.parse(raw);
    if (!res.ok) throw new Error(`scan failed: ${res.message}`);

    const frameIds = res.frames.map((f) => f.frameId).sort((a, b) => a - b);
    const actual: ActualField[] = res.fields.map((f) => ({
      ...f,
      frameOrdinal: frameIds.indexOf(f.frameId),
    }));
    const score = scoreFixture({ ...expected, fields: target.fields }, actual);
    expect(score.missing).toEqual([]);
    expect(score.mismatches).toEqual([]);
    expect(score.unexpected).toEqual([]);
    expect(res.frames.reduce((n, f) => n + f.unreadableShadowHosts, 0)).toBe(
      target.unreadableShadowHosts ?? 0,
    );
    if (expected.job?.title) expect(res.job.title).toBe(expected.job.title);
    if (expected.job?.company) expect(res.job.company).toBe(expected.job.company);

    if (name === "iframe-embed") {
      // Cross-origin iframe + same-origin srcdoc iframe + top frame, each with its own frame id.
      expect(res.frames).toHaveLength(3);
      expect(new Set(res.fields.map((f) => f.id)).size).toBe(res.fields.length); // ids unique across frames
      expect(res.warnings).toEqual([]);
    }
    await panel.close();
    await fixture.close();
  });
}

test("re-scanning is idempotent (the content script registers once per frame)", async () => {
  const fixture = await openFixture("plain-html");
  const { panel, tabId } = await panelFor(fixture.url());
  const scan = async () =>
    ScanResponseSchema.parse(
      await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }), tabId),
    );
  const a = await scan();
  const b = await scan();
  if (!a.ok || !b.ok) throw new Error("scan failed");
  expect(b.fields.map((f) => f.signature)).toEqual(a.fields.map((f) => f.signature));
  expect(b.fields).toHaveLength(11);
  await panel.close();
  await fixture.close();
});

test("scan reports a clear error for a missing tab", async () => {
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  const res = ScanResponseSchema.parse(
    await panel.evaluate(() => chrome.runtime.sendMessage({ type: "scan", tabId: 987654 })),
  );
  expect(res).toMatchObject({ ok: false, code: "no_tab" });
  await panel.close();
});

test("scan on a browser-internal page fails with advice (Chrome gives the same error as a missing grant)", async () => {
  const internal = await ctx.newPage();
  await internal.goto("chrome://version");
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  // Without host access, the tab's url is hidden from us: that is how we find it.
  const tabId = await panel.evaluate(
    async () => (await chrome.tabs.query({})).find((t) => t.url === undefined)?.id,
  );
  expect(tabId).toBeDefined();
  const res = ScanResponseSchema.parse(
    await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }), tabId),
  );
  expect(res).toMatchObject({ ok: false, code: "no_permission" });
  if (!res.ok) expect(res.message).toContain("chrome:// pages");
  await panel.close();
  await internal.close();
});

test("Scan tab shows job, field count, frames, warnings and fields", async () => {
  const fixture = await openFixture("iframe-embed");
  const { panel, tabId } = await panelFor(fixture.url());
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText("5 fields in 3 frames").waitFor();
  await expect(panel.getByLabel("Job")).toContainText("Backend Engineer");
  await expect(panel.getByLabel("Job")).toContainText("Umbrella Corp");
  await panel.getByText("Detected fields").click(); // collapsed by default now that the review table leads
  const list = panel.getByRole("list", { name: "Fields" });
  await expect(list.getByRole("listitem")).toHaveCount(5);
  await expect(list).toContainText("What is your notice period?");
  await expect(list).toContainText("frame");
  await panel.getByRole("button", { name: "Re-scan" }).waitFor();
  await panel.screenshot({ path: join(tmpdir(), "scan-tab.png"), fullPage: true });
  await panel.close();
  await fixture.close();
});

const BLOCKER_FIXTURES: Record<string, string[]> = {
  "blockers-login": ["login"],
  "blockers-signup": ["account_creation"],
  "blockers-captcha": ["captcha"],
};
const NORMAL_FIXTURES = [
  "plain-html",
  "greenhouse-style",
  "lever-style",
  "workday-style",
  "react-widgets",
  "shadow-dom",
  "weak-labels",
  "iframe-embed",
  "closed-shadow",
  "controlled-inputs",
  "combobox-widgets",
  "upload-zones",
];

for (const [name, want] of Object.entries(BLOCKER_FIXTURES)) {
  test(`scan flags ${name} as ${want.join("+")} (rule 7: pause, never interact)`, async () => {
    const fixture = await openFixture(name);
    const { panel, tabId } = await panelFor(fixture.url());
    const res = ScanResponseSchema.parse(
      await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }), tabId),
    );
    if (!res.ok) throw new Error(res.message);
    expect([...res.blockers].sort()).toEqual([...want].sort());
    await panel.close();
    await fixture.close();
  });
}

test("a visible 'Create a password' field pauses as account creation (visibility-traps)", async () => {
  const fixture = await openFixture("visibility-traps");
  const { panel, tabId } = await panelFor(fixture.url());
  const res = ScanResponseSchema.parse(
    await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }), tabId),
  );
  if (!res.ok) throw new Error(res.message);
  expect(res.blockers).toEqual(["account_creation"]);
  await panel.close();
  await fixture.close();
});

test("no false alarms: none of the ordinary fixtures is flagged as a blocker", async () => {
  for (const name of NORMAL_FIXTURES) {
    const fixture = await openFixture(name);
    const { panel, tabId } = await panelFor(fixture.url());
    const res = ScanResponseSchema.parse(
      await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }), tabId),
    );
    if (!res.ok) throw new Error(res.message);
    expect(res.blockers, name).toEqual([]);
    await panel.close();
    await fixture.close();
  }
});
