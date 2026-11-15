import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  workers: 1, // extension tests share one persistent browser profile
  reporter: [["list"]],
  use: { headless: true },
});
