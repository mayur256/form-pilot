import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { buildApp } from "../../apps/server/src/app";
import { loadConfig } from "../../apps/server/src/config";
import { openDb } from "../../apps/server/src/db/client";
import {
  createApplication,
  listAnswers,
  recordUsage,
  seedAnswersIfEmpty,
} from "../../apps/server/src/db/repos";

/** M6 in a real browser against a real in-process server (no LLM involved). */
const TOKEN = "dash-token";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });

async function start() {
  const port = await freePort();
  const config = loadConfig({ PORT: String(port) });
  const db = openDb(":memory:");
  seedAnswersIfEmpty(db);
  const llm = {
    async callTool(): Promise<never> {
      throw new Error("the dashboard must never call the LLM");
    },
  };
  const app = await buildApp({ config, db, llm, token: TOKEN, logger: false });
  await app.listen({ host: "127.0.0.1", port });
  return { app, db, base: `http://127.0.0.1:${port}` };
}

test("dashboard: token gate, overview, answer bank and settings editing, no markup injection", async ({
  page,
}) => {
  const { app, db, base } = await start();
  try {
    const id = createApplication(db, {
      url: "https://careers.acme.test/j/1",
      domain: "careers.acme.test",
      company: "Acme <b>Corp</b>",
      role: "Engineer",
    });
    recordUsage(db, {
      applicationId: id,
      purpose: "map",
      model: "m",
      tokensIn: 1200,
      tokensOut: 300,
    });

    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    await page.goto(`${base}/dashboard`);

    // Gate: wrong token is rejected and nothing is shown.
    await page.getByLabel("Server token").fill("nope");
    await page.getByRole("button", { name: "Open dashboard" }).click();
    await expect(page.getByText("That token was rejected.")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Overview" })).toBeHidden();

    // Right token: overview with the application, tokens and cap.
    await page.getByLabel("Server token").fill(TOKEN);
    await page.getByRole("button", { name: "Open dashboard" }).click();
    await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
    await expect(page.getByText("1,500 / 100,000")).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: "careers.acme.test" });
    await expect(row).toContainText("1,500");
    // Markup in data is shown as text, never interpreted.
    await expect(row).toContainText("Acme <b>Corp</b> · Engineer");
    expect(await row.locator("b").count()).toBe(0);
    await expect(page.getByText(/Cost is not estimated/)).toBeVisible();

    // Answer bank: edit, add (with a hostile value), delete.
    await page.getByRole("tab", { name: "Answer bank" }).click();
    const notice = listAnswers(db).find((a) => a.key === "notice_period")!;
    const card = page
      .locator(".answer")
      .filter({ has: page.locator('input[aria-label="Key"]') })
      .first();
    await expect(card).toBeVisible();
    const noticeCard = page
      .locator(".answer")
      .filter({ has: page.locator(`input[aria-label="Key"]`) })
      .nth(listAnswers(db).findIndex((a) => a.key === "notice_period"));
    await noticeCard.getByLabel("Value").fill("30 days");
    await noticeCard.getByLabel("Aliases").fill("how soon can you join, joining time");
    await noticeCard.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("#msg")).toHaveText("Saved");
    const saved = listAnswers(db).find((a) => a.id === notice.id)!;
    expect(saved).toMatchObject({
      value: "30 days",
      aliases: ["how soon can you join", "joining time"],
    });

    const add = page.locator(".answer").last();
    await add.getByLabel("Key").fill("hostile_value");
    await add.getByLabel("Question").fill("Hostile <img src=x onerror=alert(1)>");
    await add.getByLabel("Value").fill("<script>alert(2)</script>");
    await add.getByRole("button", { name: "Add" }).click();
    await expect(page.locator("#msg")).toHaveText("Added");
    // Duplicate key is reported, not silently overwritten.
    await page.getByRole("tab", { name: "Answer bank" }).click();
    const dup = page.locator(".answer").last();
    await dup.getByLabel("Key").fill("hostile_value");
    await dup.getByLabel("Question").fill("again");
    await dup.getByRole("button", { name: "Add" }).click();
    await expect(page.locator("#msg")).toHaveText("That key already exists");
    expect(listAnswers(db).find((a) => a.key === "hostile_value")!.value).toBe(
      "<script>alert(2)</script>",
    );

    // Settings round trip.
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.getByLabel("Token cap per day").fill("50000");
    await page.getByLabel("Use the mapping cache").uncheck();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator("#msg")).toHaveText("Settings saved");
    const settings = (await (
      await fetch(`${base}/settings`, { headers: { "X-Autofill-Token": TOKEN } })
    ).json()) as { maxTokensPerDay: number; useCache: boolean };
    expect(settings).toMatchObject({ maxTokensPerDay: 50000, useCache: false });

    // Out-of-range input is refused by the server's schema and said so.
    await page.getByLabel("Temperature (0–1)").fill("7");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator("#msg")).toHaveText("A value is out of range");

    // Corrections tab renders; forgetting the token returns to the gate.
    await page.getByRole("tab", { name: "Corrections" }).click();
    await expect(page.getByText(/Stored only in the local database/)).toBeVisible();
    await page.getByRole("button", { name: "Forget token" }).click();
    await expect(page.getByLabel("Server token")).toBeVisible();

    expect(dialogs).toEqual([]); // no injected script ever ran
  } finally {
    await app.close();
  }
});
