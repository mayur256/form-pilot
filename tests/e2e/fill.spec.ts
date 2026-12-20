import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  FieldRecordSchema,
  defaultSettings,
  type FillDecision,
  type MapRequest,
  type MapResponse,
  type Settings,
} from "../../packages/shared/src/index";
import { startFixtureServers } from "./static-server";

/**
 * M3 in real Chromium with the real extension: scan → /map (mocked server) → fill through the
 * background worker and content script → review table. The server is mocked by intercepting the
 * panel's requests; its own behavior is covered by apps/server tests.
 */
const EXTENSION_DIR = join(import.meta.dirname, "../../apps/extension/.output-e2e/chrome-mv3");
const SERVER = "http://127.0.0.1:4999";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

let servers: Awaited<ReturnType<typeof startFixtureServers>>;
let ctx: BrowserContext;
let extId: string;

const state: {
  settings: Settings;
  mapBodies: MapRequest[];
  writeBodies: { field: { id: string; label: string } }[];
  correctionBodies: Record<string, unknown>[];
  acceptBodies: Record<string, unknown>[];
  mapResponder: (req: MapRequest) => { status: number; body: unknown };
} = {
  settings: defaultSettings({ mapping: "m", writing: "w" }),
  mapBodies: [],
  writeBodies: [],
  correctionBodies: [],
  acceptBodies: [],
  mapResponder: () => ({ status: 500, body: {} }),
};

const ANSWERS: Record<string, Partial<FillDecision>> = {
  "First name": { value: "Jane", confidence: 0.99 },
  "Last name": { value: "Example", confidence: 0.99 },
  Email: { value: "jane.example@example.com", confidence: 0.99 },
  Phone: { value: "+1 555 010 0199", confidence: 0.99 },
  "LinkedIn URL": { value: "https://www.linkedin.com/in/jane-example-fake", confidence: 0.95 },
  Country: { value: "United States", confidence: 0.95 },
  "Are you legally authorized": {
    value: "Yes",
    confidence: 0.99,
    source: "answer_bank",
    sourceRef: "work_authorization",
    sensitive: true,
  },
  "Which of these languages": { value: ["Python", "Go"], confidence: 0.9 },
  "Cover letter": { value: null, source: "generated", note: "needs_writing" },
  "Resume/CV": { value: true, confidence: 0.99, sourceRef: "resumeFile" },
  "I agree to": { value: true, confidence: 0.6 },
  "Full name": { value: "Jane Q. Example", confidence: 0.99 },
  "Phone Device Type": { value: "Home", confidence: 0.9 },
  "Primary skill": { value: "Skill 0250", confidence: 0.9 },
  City: { value: "Bangalore", confidence: 0.9 },
  "Work mode": { value: "Remote", confidence: 0.9 },
  Education: { value: "Master's degree", confidence: 0.9 },
  "Given Name": { value: "Jane", confidence: 0.99 },
  "Family Name": { value: "Example", confidence: 0.99 },
  "Have you previously worked": { value: "No", confidence: 0.9 },
  "Will you now or in the future require": {
    value: "No",
    confidence: 0.99,
    source: "answer_bank",
    sourceRef: "requires_sponsorship",
    sensitive: true,
  },
  "How did you hear": { value: "LinkedIn", confidence: 0.85 },
  Gender: { value: "Decline to self-identify", confidence: 0.9, sensitive: true },
  "I have read and consent": { value: true, confidence: 0.6 },
};

function planFor(req: MapRequest): MapResponse {
  const decisions: FillDecision[] = req.fields.map((f) => {
    const key = Object.keys(ANSWERS)
      .sort((x, y) => y.length - x.length) // longest match wins ("Phone Device Type" before "Phone")
      .find((k) => f.label.startsWith(k));
    const a = key ? ANSWERS[key]! : {};
    return {
      fieldId: f.id,
      value: a.value ?? null,
      confidence: a.confidence ?? 0,
      source: a.source ?? (a.value === undefined ? "unknown" : "profile"),
      ...(a.sourceRef ? { sourceRef: a.sourceRef } : {}),
      ...(a.note ? { note: a.note } : {}),
      ...(a.sensitive ? { sensitive: true } : {}),
    };
  });
  return { decisions, model: "m", tokensIn: 120, tokensOut: 30, applicationId: 1 };
}

test.beforeAll(async () => {
  execSync("pnpm --filter @job-autofill/extension build", {
    env: { ...process.env, JOB_AUTOFILL_E2E: "1" },
    stdio: "ignore",
  });
  servers = await startFixtureServers();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pw-fill-")), {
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

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "x-autofill-token, content-type",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  };
  await ctx.route(`${SERVER}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    if (path === "/health") return json(200, { status: "ok" });
    if (path === "/settings") return json(200, state.settings);
    if (path === "/profile/resume")
      return route.fulfill({
        status: 200,
        headers: { ...cors, "content-type": "application/pdf" },
        body: PDF,
      });
    if (path === "/map") {
      const body = JSON.parse(req.postData() ?? "{}") as MapRequest;
      state.mapBodies.push(body);
      const r = state.mapResponder(body);
      return json(r.status, r.body);
    }
    if (path === "/write") {
      const body = JSON.parse(req.postData() ?? "{}") as { field: { id: string; label: string } };
      state.writeBodies.push(body);
      return json(200, {
        decision: {
          fieldId: body.field.id,
          value: `Draft ${state.writeBodies.length}: I built things that matter here.`,
          confidence: 0.6,
          source: "generated",
          note: "Drafted from your profile and the job description: edit before sending",
        },
        model: "w",
        tokensIn: 300,
        tokensOut: 80,
        applicationId: 1,
      });
    }
    if (path === "/corrections") {
      const body = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
      state.correctionBodies.push(body);
      return json(200, {
        id: state.correctionBodies.length,
        suggestion: {
          kind: "new_answer",
          answerKey: "first_name_pref",
          question: body.label,
          value: body.newValue,
          signature: body.signature,
          domain: "127.0.0.1",
          sensitive: false,
          timesCorrected: 1,
        },
      });
    }
    if (path === "/suggestions/accept") {
      const body = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
      state.acceptBodies.push(body);
      return json(200, {
        id: "a1",
        key: body.answerKey,
        question: body.question,
        aliases: [],
        value: body.value,
        kind: "fact",
        updatedAt: new Date().toISOString(),
      });
    }
    return json(404, { error: "not_found" });
  });
});
test.afterAll(async () => {
  await ctx?.close();
  await servers?.close();
});
test.beforeEach(() => {
  state.settings = defaultSettings({ mapping: "m", writing: "w" });
  state.mapBodies = [];
  state.writeBodies = [];
  state.correctionBodies = [];
  state.acceptBodies = [];
  state.mapResponder = (req) => ({ status: 200, body: planFor(req) });
});

/** Opens a fixture plus the panel pointed at it, with submit sniffers installed in the page. */
async function setup(name: string): Promise<{ page: Page; panel: Page }> {
  const page = await ctx.newPage();
  await page.goto(`${servers.origin}/${name}/index.html`, { waitUntil: "load" });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, number>;
    w.__submitClicks = 0;
    document.addEventListener(
      "click",
      (e) => {
        if ((e.target as Element)?.closest("button[type=submit], input[type=submit]"))
          w.__submitClicks!++;
      },
      true,
    );
  });
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  const tabId = await panel.evaluate(
    async (url) => (await chrome.tabs.query({ url }))[0]?.id,
    page.url().split("#")[0]!, // match patterns ignore fragments
  );
  await panel.evaluate(
    async (server) => chrome.storage.local.set({ serverUrl: server, token: "test-token" }),
    SERVER,
  );
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  await panel.getByText("Server connected").waitFor();
  return { page, panel };
}

const scanAndMap = async (panel: Page, fieldCount: number) => {
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(new RegExp(`^${fieldCount} fields? in`)).waitFor();
  await panel.getByRole("button", { name: /Map/ }).click();
  await panel.getByRole("list", { name: "Review" }).waitFor();
};
const row = (panel: Page, text: string) =>
  panel.getByRole("list", { name: "Review" }).getByRole("listitem").filter({ hasText: text });
const hl = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.getAttribute("data-job-autofill-highlight"));

test("fills a whole form, honours confidence and sensitivity, sends no HTML, and never submits", async () => {
  const { page, panel } = await setup("plain-html");
  const urlBefore = page.url();
  await scanAndMap(panel, 11);

  // Values landed in the real page.
  await expect(page.locator("#fn")).toHaveValue("Jane");
  await expect(page.locator("#ln")).toHaveValue("Example");
  await expect(page.locator("input[name=email]")).toHaveValue("jane.example@example.com");
  await expect(page.locator("#country")).toHaveValue("United States");
  await expect(page.locator("input[name=auth][value=yes]")).toBeChecked();
  await expect(page.locator("input[name=auth][value=no]")).not.toBeChecked();
  await expect(page.locator("input[name=lang][value=py]")).toBeChecked();
  await expect(page.locator("input[name=lang][value=go]")).toBeChecked();
  await expect(page.locator("input[name=lang][value=ts]")).not.toBeChecked();
  await expect(page.locator("#cl")).toHaveValue(""); // needs writing (M5): never invented
  await expect
    .poll(() => page.locator("#cv").evaluate((el: HTMLInputElement) => el.files?.[0]?.name))
    .toBe("Resume.pdf"); // last in DOM order, after the resume fetch and jitter
  await expect(page.locator("input[name=privacy]")).toBeChecked();

  // Highlights: confident = green; low confidence, sensitive and needs-writing = amber.
  expect(await hl(page, "#fn")).toBe("green");
  expect(await hl(page, "#cv")).toBe("green");
  expect(await hl(page, "input[name=privacy]")).toBe("amber");
  expect(await page.locator("[data-job-autofill-highlight=amber]").count()).toBeGreaterThanOrEqual(
    3,
  );

  // Review table: sensitive row is amber/needs confirmation even at 99% confidence.
  const auth = row(panel, "legally authorized");
  await expect(auth).toContainText("sensitive");
  await expect(auth).toContainText("99%");
  await expect(auth).toContainText("Review");
  await expect(row(panel, "First name")).toContainText("Auto");
  await expect(row(panel, "Cover letter")).toContainText("Needs writing");
  await expect(panel.getByText(/\d+ filled · \d+ to review · \d+ missing/)).toBeVisible();

  // Confirm turns the sensitive field green in the page (amber before, even at 99% confidence).
  expect(await hl(page, "input[name=auth][value=yes]")).toBe("amber");
  await auth.getByRole("button", { name: "Confirm" }).click();
  await expect(auth).toContainText("Confirmed");
  await expect.poll(() => hl(page, "input[name=auth][value=yes]")).toBe("green");

  // Editing a row writes to the page.
  const coverBox = row(panel, "Cover letter").getByLabel("Value for Cover letter");
  await coverBox.fill("Hello from the review table");
  await coverBox.blur();
  await expect(page.locator("#cl")).toHaveValue("Hello from the review table");

  // Rule 4: only compact FieldRecords were sent, never HTML.
  const sent = state.mapBodies[0]!;
  const raw = JSON.stringify(sent);
  expect(raw).not.toMatch(/<\/?[a-z][^>]*>/i);
  const allowed = new Set(Object.keys(FieldRecordSchema.shape));
  for (const f of sent.fields) for (const k of Object.keys(f)) expect(allowed.has(k), k).toBe(true);

  // Rule 1: nothing submitted, nothing navigated, no click on Submit.
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  expect(page.url()).toBe(urlBefore);

  await panel.close();
  await page.close();
});

test("values survive blur on a controlled input that reverts programmatic writes", async () => {
  const { page, panel } = await setup("controlled-inputs");
  await scanAndMap(panel, 3);
  await expect(page.locator("#n")).toHaveValue("Jane Q. Example"); // needed the typing fallback
  await expect(page.locator("#e")).toHaveValue("jane.example@example.com");
  await expect(page.locator("#p")).toHaveValue("+1 555 010 0199");
  // Blur everything (the page's own blur validation runs) and wait for any re-render.
  await page.locator("#n").focus();
  await page.locator("#e").focus();
  await page.locator("#p").focus();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(400);
  await expect(page.locator("#n")).toHaveValue("Jane Q. Example");
  await expect(page.locator("#e")).toHaveValue("jane.example@example.com");
  await expect(page.locator("#p")).toHaveValue("+1 555 010 0199");
  await panel.close();
  await page.close();
});

test("dry run shows the plan but never touches the page", async () => {
  state.settings = { ...state.settings, dryRun: true };
  const { page, panel } = await setup("plain-html");
  await scanAndMap(panel, 11);
  await expect(panel.getByText("Dry run: the plan is shown")).toBeVisible();
  await expect(row(panel, "First name")).toContainText("Jane");
  await expect(page.locator("#fn")).toHaveValue("");
  expect(await page.locator("[data-job-autofill-highlight]").count()).toBe(0);
  await panel.close();
  await page.close();
});

test("with auto-fill off nothing is written until Fill all", async () => {
  state.settings = { ...state.settings, autoFillHighConfidence: false };
  const { page, panel } = await setup("plain-html");
  await scanAndMap(panel, 11);
  await expect(page.locator("#fn")).toHaveValue("");
  await panel.getByRole("button", { name: "Fill all" }).click();
  await expect(page.locator("#fn")).toHaveValue("Jane");
  await panel.close();
  await page.close();
});

test("does not overwrite existing values unless asked, and clear removes highlights", async () => {
  const { page, panel } = await setup("plain-html");
  await page.locator("#fn").fill("Keep");
  await scanAndMap(panel, 11);
  await expect(page.locator("#fn")).toHaveValue("Keep");
  expect(state.mapBodies[0]!.fields.find((f) => f.label === "First name")?.currentValue).toBe(
    "Keep",
  );
  await panel.getByRole("button", { name: "Clear highlights" }).click();
  await expect.poll(() => page.locator("[data-job-autofill-highlight]").count()).toBe(0);
  await panel.close();
  await page.close();
});

test("a cap error from the server is shown in the panel and nothing is filled", async () => {
  state.mapResponder = () => ({
    status: 429,
    body: { error: "cap_exceeded", scope: "application", used: 600, cap: 500 },
  });
  const { page, panel } = await setup("plain-html");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^11 fields? in/).waitFor();
  await panel.getByRole("button", { name: /Map/ }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "Token cap reached for this application (600 of 500)",
  );
  await expect(page.locator("#fn")).toHaveValue("");
  await panel.close();
  await page.close();
});

test("two-phase dropdowns: options are read first, sent to /map, then each widget is driven", async () => {
  test.setTimeout(120_000);
  const { page, panel } = await setup("combobox-widgets");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^\d+ fields? in/).waitFor();
  await panel.getByRole("button", { name: /Map/ }).click();
  // In real use the job page is the active tab next to the side panel; a background tab gets no
  // rendering frames or scroll events, which virtualized lists depend on.
  await page.bringToFront();
  await panel.getByRole("list", { name: "Review" }).waitFor({ timeout: 60_000 });

  // Phase 1: the request already carried options read from the live dropdowns.
  const sent = state.mapBodies[0]!;
  const by = (label: string) => sent.fields.find((f) => f.label === label);
  expect(by("Country")?.options).toContain("United States");
  expect(by("Phone Device Type")?.options).toEqual(["Mobile", "Home", "Work"]);
  expect(by("Primary skill")?.options).toHaveLength(300);
  expect(by("City")?.options).toBeUndefined(); // typeahead-only: can't be pre-read

  // Phase 2: every detected dropdown ended up with the chosen value in the page's own model.
  await expect
    .poll(
      () => page.evaluate(() => (window as unknown as { __model: Record<string, string> }).__model),
      { timeout: 60_000 },
    )
    .toMatchObject({
      country: "United States",
      phoneType: "Home",
      skill: "Skill 0250",
      city: "Bangalore",
      mode: "Remote",
      education: "Master's degree",
    });
  // No popup left open, nothing submitted.
  expect(await page.locator(".menu:visible, .vlist:visible").count()).toBe(0);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  await panel.close();
  await page.close();
});

test("a CAPTCHA page pauses Map & fill until the owner says to continue", async () => {
  const { page, panel } = await setup("blockers-captcha");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^\d+ fields? in/).waitFor();
  await expect(panel.getByRole("alert").filter({ hasText: "Paused" })).toContainText("CAPTCHA");
  await expect(panel.getByRole("alert").filter({ hasText: "Paused" })).toContainText("never does");
  const map = panel.getByRole("button", { name: /Map/ });
  await expect(map).toBeDisabled();
  expect(state.mapBodies).toHaveLength(0);
  await panel.getByLabel(/I have handled this/).check();
  await expect(map).toBeEnabled();
  // The page's CAPTCHA widget was never touched.
  expect(
    await page
      .locator(".g-recaptcha")
      .evaluate((el) => el.getAttribute("data-job-autofill-highlight")),
  ).toBeNull();
  await panel.close();
  await page.close();
});

const stepOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __step: number }).__step);

test("a step change shows 'New step detected' and Scan and fill handles the next step", async () => {
  const { page, panel } = await setup("multi-step");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^2 fields? in/).waitFor();
  await expect(panel.getByText("New step detected")).toHaveCount(0);

  // The owner clicks the page's own Next; the debounced watcher reports the new step.
  await page.getByRole("button", { name: "Next" }).click();
  expect(await stepOf(page)).toBe(2);
  await expect(panel.getByText("New step detected — Fill this step?")).toBeVisible({
    timeout: 5000,
  });

  await panel.getByRole("button", { name: "Scan and fill" }).click();
  await expect(page.locator("input[name=phone]")).toHaveValue("+1 555 010 0199");
  await expect(page.locator("input[name=auth][value=yes]")).toBeChecked();
  await expect(panel.getByText("New step detected")).toHaveCount(0);
  // Auto-advance is off by default: still on step 2, nothing submitted.
  expect(await stepOf(page)).toBe(2);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  await panel.close();
  await page.close();
});

test("a conditionally revealed field does not count as a new step", async () => {
  const { page, panel } = await setup("multi-step");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^2 fields? in/).waitFor();
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.innerHTML = '<label>Nickname <input name="nick"></label>';
    document.querySelector("form")!.prepend(p);
  });
  await page.waitForTimeout(1500);
  await expect(panel.getByText("New step detected")).toHaveCount(0);
  await panel.close();
  await page.close();
});

test("auto-advance clicks Next only when the step is complete, waits for sensitive confirmation, and never submits", async () => {
  test.setTimeout(90_000);
  state.settings = { ...state.settings, autoAdvanceSteps: true };
  const { page, panel } = await setup("multi-step");
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^2 fields? in/).waitFor();
  await panel.getByRole("button", { name: /Map/ }).click();

  // Step 1: both fields confident → filled → Next clicked by the extension.
  await expect.poll(() => stepOf(page), { timeout: 15_000 }).toBe(2);
  await expect(page.locator("input[name=first]")).toBeHidden(); // moved on

  // Step 2 has a sensitive answer: filled, but the extension must wait for the owner's confirmation.
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 10_000 });
  await expect(page.locator("input[name=auth][value=yes]")).toBeChecked();
  await expect(
    panel.getByText(/Not advancing: review and confirm the amber fields first/),
  ).toBeVisible();
  expect(await stepOf(page)).toBe(2);

  await row(panel, "legally authorized").getByRole("button", { name: "Confirm" }).click();
  await expect.poll(() => stepOf(page), { timeout: 15_000 }).toBe(3);

  // Step 3 ends in a real Submit button. It is never clicked, even with auto-advance on.
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 10_000 });
  await panel.getByRole("list", { name: "Review" }).waitFor();
  await page.waitForTimeout(800);
  expect(await stepOf(page)).toBe(3);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  expect(await page.evaluate(() => (window as unknown as Record<string, number>).__submits)).toBe(
    0,
  );
  await panel.close();
  await page.close();
});

test("regression: a plan from the previous step can't write into the new step's fields", async () => {
  const { page, panel } = await setup("multi-step");
  const tabId = await panel.evaluate(
    async (url) => (await chrome.tabs.query({ url }))[0]?.id,
    page.url().split("#")[0]!,
  );
  const scan = () =>
    panel.evaluate(
      (id) => chrome.runtime.sendMessage({ type: "scan", tabId: id }),
      tabId,
    ) as Promise<{
      ok: true;
      fields: { id: string; frameId: number; label: string; type: string }[];
    }>;

  const step1 = await scan(); // ids of step 1
  await page.getByRole("button", { name: "Next" }).click(); // the page moves to step 2
  const step2 = await scan();
  expect(step2.fields.map((f) => f.label)).toEqual([
    "Phone",
    "Are you legally authorized to work here?",
  ]);
  expect(new Set(step1.fields.map((f) => f.id)).size).toBe(2);
  for (const f of step1.fields) expect(step2.fields.map((x) => x.id)).not.toContain(f.id);

  // Fill with step 1's ids (a stale plan): must miss, and must not touch step 2's inputs.
  const stale = await panel.evaluate(
    ([id, items]) => chrome.runtime.sendMessage({ type: "fill", tabId: id, items }),
    [
      tabId,
      step1.fields.map((f) => ({
        fieldId: f.id,
        frameId: f.frameId,
        type: "text",
        value: "Jane",
        apply: true,
        overwrite: true,
      })),
    ] as const,
  );
  expect((stale as { results: { status: string }[] }).results.map((r) => r.status)).toEqual([
    "not_found",
    "not_found",
  ]);
  await expect(page.locator("input[name=phone]")).toHaveValue("");
  await panel.close();
  await page.close();
});

test("M4 gate: a Workday-style 5-step flow is completed with manual review only and never submitted", async () => {
  test.setTimeout(180_000);
  state.settings = { ...state.settings, autoAdvanceSteps: true };
  const { page, panel } = await setup("workday-flow");
  const model = () =>
    page.evaluate(() => (window as unknown as { __model: Record<string, unknown> }).__model);
  const confirmAll = async () => {
    // Manual review: the owner confirms every amber row (sensitive / lower confidence).
    for (let i = 0; i < 10; i++) {
      const btn = panel.getByRole("button", { name: "Confirm" }).first();
      if (!(await btn.isVisible().catch(() => false))) break;
      await btn.click();
      await panel.waitForTimeout(150);
    }
  };

  // Step 1: My Information (two dropdowns, text, phone, radio): all confident → auto-advance.
  await panel.getByRole("button", { name: "Scan page" }).click();
  await panel.getByText(/^6 fields? in/).waitFor();
  await panel.getByRole("button", { name: /Map/ }).click();
  await page.bringToFront(); // dropdown popups need a visible page, as in real use
  await expect.poll(() => stepOf(page), { timeout: 60_000 }).toBe(2);
  expect(await model()).toMatchObject({
    country: "United States",
    phoneType: "Home",
    given: "Jane",
    family: "Example",
    phone: "+1 555 010 0199",
    prev: "No",
  });
  await expect(page.locator("#given")).toBeHidden();

  // Step 2: My Experience (hidden upload zone).
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 15_000 });
  await expect.poll(() => stepOf(page), { timeout: 30_000 }).toBe(3);
  expect((await model()).resume).toBe("Resume.pdf");

  // Step 3: eligibility + sponsorship are sensitive: filled but held for confirmation.
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 15_000 });
  await expect(
    panel.getByText(/Not advancing: review and confirm the amber fields first/),
  ).toBeVisible({ timeout: 30_000 });
  expect(await stepOf(page)).toBe(3);
  expect(await model()).toMatchObject({ auth: "Yes", spons: "No", hear: "LinkedIn" });
  await confirmAll();
  await expect.poll(() => stepOf(page), { timeout: 30_000 }).toBe(4);

  // Step 4: voluntary disclosures (EEO dropdown + consent checkbox): both need confirmation.
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 15_000 });
  await expect(panel.getByText(/Not advancing: review and confirm/)).toBeVisible({
    timeout: 30_000,
  });
  expect(await model()).toMatchObject({ gender: "Decline to self-identify", consent: true });
  await confirmAll();
  await expect.poll(() => stepOf(page), { timeout: 30_000 }).toBe(5);

  // Step 5: Review ends in a Submit button. It is never clicked, and there is no Next to advance.
  await panel.getByRole("button", { name: "Scan and fill" }).click({ timeout: 15_000 });
  await expect(panel.getByText(/No Next\/Continue button found/)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(600);
  expect(await stepOf(page)).toBe(5);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  expect(await page.evaluate(() => (window as unknown as Record<string, number>).__submits)).toBe(
    0,
  );
  // Everything the owner would review is on the summary page.
  const summary = await page.locator("#summary").innerText();
  for (const part of [
    "country: United States",
    "phoneType: Home",
    "resume: Resume.pdf",
    "auth: Yes",
    "spons: No",
    "hear: LinkedIn",
    "gender: Decline to self-identify",
    "consent: true",
  ]) {
    expect(summary).toContain(part);
  }
  await panel.close();
  await page.close();
});

test("Write/Regenerate drafts an essay into the page; an edit is reported and can be saved as an answer", async () => {
  const { page, panel } = await setup("plain-html");
  await scanAndMap(panel, 11);
  await expect(page.locator("#cl")).toHaveValue("");

  // M5-05: "Write" on an unwritten essay puts a draft in the page and marks it amber.
  const cover = row(panel, "Cover letter");
  await cover.getByRole("button", { name: "Write" }).click();
  await expect(page.locator("#cl")).toHaveValue(/^Draft 1:/);
  expect(await hl(page, "#cl")).toBe("amber");
  await expect(cover).toContainText("generated");
  expect(state.writeBodies[0]!.field.label).toMatch(/^Cover letter/);

  // ...and "Regenerate" replaces it (overwrite), still amber, never submitted.
  await cover.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.locator("#cl")).toHaveValue(/^Draft 2:/);
  expect(await hl(page, "#cl")).toBe("amber");

  // M5-01/03: editing a proposed value reports a correction and offers to remember it.
  const first = row(panel, "First name");
  const box = first.getByLabel("Value for First name");
  await box.fill("Janet");
  await box.blur();
  await expect(page.locator("#fn")).toHaveValue("Janet");
  await expect(first).toContainText('Remember "Janet" for "First name"?');
  expect(state.correctionBodies[0]).toMatchObject({
    label: expect.stringMatching(/^First name/),
    oldValue: "Jane",
    newValue: "Janet",
    source: "profile",
  });
  expect(state.acceptBodies).toHaveLength(0); // nothing saved until the owner says so
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first).toContainText('Saved to your answer bank as "first_name_pref"');
  expect(state.acceptBodies[0]).toMatchObject({ kind: "new_answer", value: "Janet" });

  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
  await panel.close();
  await page.close();
});

test("a form script that resets the form after our fill does not lose the values", async () => {
  const { page, panel } = await setup("delayed-reset");
  await scanAndMap(panel, 2);
  await expect(page.locator("#fn")).toHaveValue("Jane");
  // The page resets its form 2.5 s after load; the guard puts our values back.
  await page.waitForTimeout(4000);
  await expect(page.locator("#fn")).toHaveValue("Jane");
  await expect(page.locator("#em")).toHaveValue("jane.example@example.com");
});
