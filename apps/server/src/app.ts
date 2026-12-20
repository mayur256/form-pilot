import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { AUTH_HEADER } from "@job-autofill/shared";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { CapExceededError, LlmHttpError, LlmValidationError, MissingApiKeyError } from "./errors";
import type { LlmClient } from "./llm/client";
import { answersRoutes } from "./routes/answers";
import { mapRoutes } from "./routes/map";
import { MAX_RESUME_BYTES, profileRoutes } from "./routes/profile";
import { dashboardRoutes, isDashboardPath } from "./routes/dashboard";
import { learningRoutes } from "./routes/learning";
import { settingsRoutes } from "./routes/settings";
import { statsRoutes } from "./routes/stats";
import { writeRoutes } from "./routes/write";
import { tokensMatch } from "./token";

export interface Deps {
  config: Config;
  db: Db;
  llm: LlmClient;
}

export interface AppDeps extends Deps {
  token: string;
  logger?: boolean;
}

export function isAllowedOrigin(
  origin: string | undefined,
  extensionId: string | undefined,
): boolean {
  if (!origin) return true; // non-browser callers send no Origin; the token still applies
  if (extensionId) return origin === `chrome-extension://${extensionId}`;
  return origin.startsWith("chrome-extension://");
}

export async function buildApp({
  token,
  logger = true,
  ...deps
}: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({ logger });
  const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`]);

  await app.register(cors, {
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin, config.extensionId)),
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [AUTH_HEADER, "Content-Type"],
  });
  await app.register(multipart, { limits: { fileSize: MAX_RESUME_BYTES, files: 1 } });

  app.addHook("onRequest", async (req, reply) => {
    // Reject DNS-rebinding attempts: only loopback Host headers are served.
    if (!allowedHosts.has(req.headers.host ?? "")) {
      return reply.code(403).send({ error: "forbidden_host" });
    }
    if (req.method === "OPTIONS") return;
    // The dashboard shell is static and holds no data; its API calls still need the token.
    if (req.method === "GET" && isDashboardPath(req.url)) return;
    const provided = req.headers[AUTH_HEADER.toLowerCase()];
    if (!tokensMatch(token, typeof provided === "string" ? provided : undefined)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof CapExceededError) {
      return reply
        .code(429)
        .send({ error: "cap_exceeded", scope: err.scope, used: err.used, cap: err.cap });
    }
    if (err instanceof MissingApiKeyError) {
      return reply.code(503).send({ error: "no_api_key", message: err.message });
    }
    if (err instanceof LlmValidationError) {
      return reply.code(502).send({ error: "llm_invalid_output", message: err.message });
    }
    if (err instanceof LlmHttpError) {
      req.log.error({ status: err.status }, "llm provider error");
      if (err.status === 429) {
        return reply.code(429).send({
          error: "provider_rate_limited",
          retryAfterSeconds: err.retryAfterSeconds ?? null,
        });
      }
      return reply
        .code(502)
        .send({ error: "llm_error", status: err.status, providerCode: err.providerCode ?? null });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? "bad_request", message: e.message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health", async () => ({ status: "ok" }));
  settingsRoutes(app, deps);
  answersRoutes(app, deps);
  profileRoutes(app, deps);
  mapRoutes(app, deps);
  writeRoutes(app, deps);
  learningRoutes(app, deps);
  statsRoutes(app, deps);
  dashboardRoutes(app);

  return app;
}
