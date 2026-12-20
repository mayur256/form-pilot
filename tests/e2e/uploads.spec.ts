import { expect, test } from "@playwright/test";
import { bundleExtractor } from "./bundle";
import { startFixtureServers } from "./static-server";

/** M4-04 in real Chromium: real DragEvent / DataTransfer against two drop-zone styles. */
let servers: Awaited<ReturnType<typeof startFixtureServers>>;
let bundle: string;
test.beforeAll(async () => {
  servers = await startFixtureServers();
  bundle = await bundleExtractor();
});
test.afterAll(() => servers.close());

const B64 = Buffer.from("%PDF-1.4 test").toString("base64");

test("a change-driven zone gets exactly one upload (no extra drop)", async ({ page }) => {
  await page.goto(`${servers.origin}/upload-zones/index.html`);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(
    (b) =>
      (
        globalThis as unknown as { __jobAutofillAttach(s: string, b: string): Promise<boolean> }
      ).__jobAutofillAttach("#fileA", b),
    B64,
  );
  const uploads = await page.evaluate(
    () => (window as unknown as { __uploads: Record<string, string[]> }).__uploads,
  );
  expect(uploads.A).toEqual(["Resume.pdf"]);
  await expect(page.locator("#msgA")).toHaveText("Resume.pdf");
});

test("a drop-only zone receives the file by drag-and-drop", async ({ page }) => {
  await page.goto(`${servers.origin}/upload-zones/index.html`);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(
    (b) =>
      (
        globalThis as unknown as { __jobAutofillAttach(s: string, b: string): Promise<boolean> }
      ).__jobAutofillAttach("#fileB", b),
    B64,
  );
  const uploads = await page.evaluate(
    () => (window as unknown as { __uploads: Record<string, string[]> }).__uploads,
  );
  expect(uploads.B).toEqual(["Resume.pdf"]);
  await expect(page.locator("#msgB")).toHaveText("Resume.pdf");
  expect(
    await page.evaluate(() => (window as unknown as { __submits?: number }).__submits ?? 0),
  ).toBe(0);
});
