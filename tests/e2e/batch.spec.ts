import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  defaultSettings,
  type FillDecision,
  type MapRequest,
  type MapResponse,
} from "../../packages/shared/src/index";
import { runBatch } from "../../scripts/batch/batch";
import { startFixtureServers } from "./static-server";

/**
 * M7 batch runner against real fixtures, a real Chromium + extension, and a stand-in server.
 * Proves: pages are filled and reported; a CAPTCHA page is paused and never mapped; a dead URL is
 * reported without stopping the run; nothing is ever submitted; and a run refuses to start when
 * "click Next automatically" is on.
 */
const EXTENSION_DIR = join(import.meta.dirname, "../../apps/extension/.output-e2e/chrome-mv3");
const TOKEN = "batch-token";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "x-autofill-token, content-type",
  "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
};

function startMockServer(state: { autoAdvance: boolean; mapCalls: MapRequest[] }): Promise<{
  url: string;
  server: Server;
}> {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { ...cors, "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    if (req.headers["x-autofill-token"] !== TOKEN && req.url !== "/health")
      return send(401, { error: "unauthorized" });
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/health") return send(200, { status: "ok" });
    if (path === "/settings")
      return send(200, {
        ...defaultSettings({ mapping: "m", writing: "w" }),
        autoAdvanceSteps: state.autoAdvance,
      });
    if (path === "/map") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as MapRequest;
        state.mapCalls.push(body);
        const decisions: FillDecision[] = body.fields.map((f) => ({
          fieldId: f.id,
          value: /first name/i.test(f.label) ? "Jane" : null,
          confidence: /first name/i.test(f.label) ? 0.99 : 0,
          source: /first name/i.test(f.label) ? "profile" : "unknown",
        }));
        const out: MapResponse = {
          decisions,
          model: "m",
          tokensIn: 100,
          tokensOut: 20,
          applicationId: 1,
        };
        send(200, out);
      });
      return;
    }
    return send(404, { error: "not_found" });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

test("batch run: fills a page, pauses on CAPTCHA, reports a dead URL, never submits", async () => {
  execSync("pnpm --filter @job-autofill/extension build", {
    env: { ...process.env, JOB_AUTOFILL_E2E: "1" },
    stdio: "ignore",
  });
  const fixtures = await startFixtureServers();
  const state = { autoAdvance: false, mapCalls: [] as MapRequest[] };
  const mock = await startMockServer(state);
  try {
    const urls = [
      `${fixtures.origin}/plain-html/index.html`,
      `${fixtures.origin}/blockers-captcha/index.html`,
      "http://127.0.0.1:9/nothing-listens-here",
    ];
    const lines: string[] = [];
    const after: string[] = [];
    const results = await runBatch({
      urls,
      extensionDir: EXTENSION_DIR,
      serverUrl: mock.url,
      token: TOKEN,
      userDataDir: mkdtempSync(join(tmpdir(), "pw-batch-")),
      headless: true,
      delayMs: 100,
      closePages: true,
      log: (l) => lines.push(l),
      // Before each page closes: it must still be on the URL it started on (no Submit/Next navigated it).
      onPage: (page, r) => {
        if (r.status === "filled") after.push(page.url());
      },
    });

    expect(results.map((r) => r.status)).toEqual(["filled", "paused", "error"]);
    expect(results[0]).toMatchObject({ fields: 11 });
    expect(results[0]!.filled).toBeGreaterThanOrEqual(1);
    expect(results[0]!.tokens).toBe(120);
    expect(results[1]!.note).toMatch(/captcha/i);
    expect(results[2]!.note).toBeTruthy();

    expect(after).toEqual([urls[0]]);

    // Only the fillable page reached the server; the CAPTCHA page never did.
    expect(state.mapCalls).toHaveLength(1);
    expect(lines).toHaveLength(3);
    // The report holds counts and URLs, never field values.
    expect(JSON.stringify(results)).not.toContain("Jane");
  } finally {
    await new Promise((r) => mock.server.close(r));
    await fixtures.close();
  }
});

test("batch run refuses to start while 'click Next automatically' is on", async () => {
  const state = { autoAdvance: true, mapCalls: [] as MapRequest[] };
  const mock = await startMockServer(state);
  try {
    await expect(
      runBatch({
        urls: ["http://127.0.0.1:9/x"],
        extensionDir: EXTENSION_DIR,
        serverUrl: mock.url,
        token: TOKEN,
        userDataDir: mkdtempSync(join(tmpdir(), "pw-batch-")),
        headless: true,
        closePages: true,
      }),
    ).rejects.toThrow(/autoAdvanceSteps/);
    expect(state.mapCalls).toHaveLength(0);
  } finally {
    await new Promise((r) => mock.server.close(r));
  }
});
