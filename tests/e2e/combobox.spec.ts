import { expect, test, type Page } from "@playwright/test";
import { bundleExtractor } from "./bundle";
import { startFixtureServers } from "./static-server";

/**
 * M4 gate: the generic combobox driver against a zoo of unrelated dropdown implementations, in real
 * Chromium. Success = the page's own model holds the requested option (not merely that the driver
 * says it succeeded).
 */
let servers: Awaited<ReturnType<typeof startFixtureServers>>;
let bundle: string;
test.beforeAll(async () => {
  servers = await startFixtureServers();
  bundle = await bundleExtractor();
});
test.afterAll(() => servers.close());

async function open(page: Page) {
  await page.goto(`${servers.origin}/combobox-widgets/index.html`);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, number>;
    w.__submitClicks = 0;
    document.addEventListener(
      "click",
      (e) => {
        if ((e.target as Element)?.closest("button[type=submit]")) w.__submitClicks!++;
      },
      true,
    );
  });
}
const select = (page: Page, selector: string, value: string) =>
  page.evaluate(
    ([s, v]) =>
      (
        globalThis as unknown as {
          __jobAutofillComboSelect(s: string, v: string): Promise<unknown>;
        }
      ).__jobAutofillComboSelect(s!, v!),
    [selector, value],
  ) as Promise<{ status: string; chosen?: string; detail?: string }>;
const model = (page: Page) =>
  page.evaluate(() => (window as unknown as { __model: Record<string, string> }).__model);

const CASES: { name: string; selector: string; ask: string; key: string; want: string }[] = [
  {
    name: "React-Select style (portal, mousedown, loose case match)",
    selector: "#i1",
    ask: "united states",
    key: "country",
    want: "United States",
  },
  {
    name: "Workday style button + listbox portal",
    selector: "#b2",
    ask: "Home",
    key: "phoneType",
    want: "Home",
  },
  {
    name: "plain div dropdown with no ARIA",
    selector: "#d3",
    ask: "30 days",
    key: "notice",
    want: "30 days",
  },
  {
    name: "virtualized 300 options (needs scrolling)",
    selector: "#b4",
    ask: "Skill 0250",
    key: "skill",
    want: "Skill 0250",
  },
  {
    name: "async typeahead (no options until typed)",
    selector: "#i5",
    ask: "Bangalore",
    key: "city",
    want: "Bangalore",
  },
  {
    name: "keyboard-only combobox (ignores the mouse)",
    selector: "#k6",
    ask: "Remote",
    key: "mode",
    want: "Remote",
  },
  {
    name: "flaky widget that drops the first click (retry)",
    selector: "#b7",
    ask: "Master's degree",
    key: "education",
    want: "Master's degree",
  },
];

for (const c of CASES) {
  test(`selects: ${c.name}`, async ({ page }) => {
    await open(page);
    const r = await select(page, c.selector, c.ask);
    expect(r, JSON.stringify(r)).toMatchObject({ status: "filled", chosen: c.want });
    expect((await model(page))[c.key]).toBe(c.want);
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
    ).toBe(0);
    // Always leaves the page without an open popup behind.
    expect(await page.locator("[role=listbox]:visible, .menu:visible").count()).toBe(0);
  });
}

test("a value that is not an option fails cleanly: nothing selected, popup closed, no submit", async ({
  page,
}) => {
  await open(page);
  const r = await select(page, "#i1", "Narnia");
  expect(r.status).toBe("failed");
  expect((await model(page)).country).toBeUndefined();
  expect(await page.locator(".menu:visible").count()).toBe(0);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__submitClicks),
  ).toBe(0);
});

test("phase 1 reads options without selecting anything, including virtualized lists", async ({
  page,
}) => {
  await open(page);
  const read = (sel: string) =>
    page.evaluate(
      (s) =>
        (
          globalThis as unknown as {
            __jobAutofillComboRead(s: string): Promise<string[] | undefined>;
          }
        ).__jobAutofillComboRead(s),
      sel,
    );
  expect(await read("#b2")).toEqual(["Mobile", "Home", "Work"]);
  const skills = await read("#b4");
  expect(skills).toHaveLength(300);
  expect(skills?.[299]).toBe("Skill 0299");
  expect(await read("#i5")).toBeUndefined(); // typeahead lists can't be pre-read
  expect(await model(page)).toEqual({});
  expect(await page.locator(".menu:visible, .vlist:visible").count()).toBe(0);
});

test("success rate across the widget zoo is at least 90% (SPEC §16 M4)", async ({ page }) => {
  let ok = 0;
  for (const c of CASES) {
    await open(page);
    const r = await select(page, c.selector, c.ask);
    if (r.status === "filled" && (await model(page))[c.key] === c.want) ok++;
  }
  console.log(
    `\ncombobox driver: ${ok}/${CASES.length} widget styles (${((ok / CASES.length) * 100).toFixed(0)}%)\n`,
  );
  expect(ok / CASES.length).toBeGreaterThanOrEqual(0.9);
});
