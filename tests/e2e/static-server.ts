import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";

export const FIXTURES_DIR = join(import.meta.dirname, "../fixtures");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".js": "text/javascript",
  ".css": "text/css",
};

const listen = (server: Server, host: string) =>
  new Promise<number>((resolve) =>
    server.listen(0, host, () => resolve((server.address() as AddressInfo).port)),
  );

/**
 * Serves tests/fixtures from two origins on different hostnames (127.0.0.1 and localhost), so an
 * iframe pointing at the other one is genuinely cross-origin. `{{CROSS}}` in HTML is replaced with
 * the other origin.
 */
export async function startFixtureServers() {
  let primary = "";
  let cross = "";
  const handler =
    (otherOrigin: () => string) =>
    async (req: { url?: string }, res: import("node:http").ServerResponse) => {
      const path = normalize(
        decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname),
      ).replace(/^(\.\.[/\\])+/, "");
      try {
        const body = await readFile(join(FIXTURES_DIR, path));
        const type = TYPES[extname(path)] ?? "application/octet-stream";
        res.writeHead(200, { "content-type": type });
        res.end(
          type.startsWith("text/html")
            ? body.toString("utf8").replaceAll("{{CROSS}}", otherOrigin())
            : body,
        );
      } catch {
        res.writeHead(404).end("not found");
      }
    };
  const a = createServer((q, s) => void handler(() => cross)(q, s));
  const b = createServer((q, s) => void handler(() => primary)(q, s));
  primary = `http://127.0.0.1:${await listen(a, "127.0.0.1")}`;
  cross = `http://localhost:${await listen(b, "127.0.0.1")}`;
  const close = () =>
    Promise.all([a, b].map((s) => new Promise((r) => s.close(r)))).then(() => undefined);
  return { origin: primary, crossOrigin: cross, close };
}
