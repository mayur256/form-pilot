import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

/** Static shell of the owner's dashboard (DEF-09): plain HTML + JS, no framework, no secrets in it. */
const WEB = join(import.meta.dirname, "../web");
const FILES: Record<string, { file: string; type: string }> = {
  "/dashboard": { file: "dashboard.html", type: "text/html; charset=utf-8" },
  "/dashboard/app.js": { file: "dashboard.js", type: "text/javascript; charset=utf-8" },
};

export const isDashboardPath = (url: string): boolean =>
  Object.hasOwn(FILES, url.split("?")[0] ?? "");

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function dashboardRoutes(app: FastifyInstance): void {
  for (const [path, { file, type }] of Object.entries(FILES)) {
    app.get(path, async (_req, reply) => {
      return reply
        .header("content-type", type)
        .header("content-security-policy", CSP)
        .header("x-frame-options", "DENY")
        .header("cache-control", "no-store")
        .send(readFileSync(join(WEB, file), "utf8"));
    });
  }
}
