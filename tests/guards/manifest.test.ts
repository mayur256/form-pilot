import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// SPEC §14: minimal permissions; no always-on content scripts. Runs against the built production
// manifest when present (`pnpm build`); the E2E build is a separate output and may add <all_urls>.
const manifestPath = join(
  import.meta.dirname,
  "../../apps/extension/.output/chrome-mv3/manifest.json",
);

describe.skipIf(!existsSync(manifestPath))("production manifest", () => {
  const manifest = () => JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;

  it("requests only the minimal permissions", () => {
    expect([...(manifest().permissions as string[])].sort()).toEqual([
      "activeTab",
      "scripting",
      "sidePanel",
      "storage",
    ]);
  });
  it("has loopback-only host permissions and no <all_urls>", () => {
    expect(manifest().host_permissions).toEqual(["http://127.0.0.1/*"]);
  });
  it("declares no static content scripts (injection is on demand)", () => {
    expect(manifest().content_scripts).toBeUndefined();
  });
});
