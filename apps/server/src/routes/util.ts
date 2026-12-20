import type { FastifyReply } from "fastify";
import type { z } from "zod";

/** Validates a request body; on failure replies 400 and returns undefined. */
export function parseBody<T>(
  schema: z.ZodType<T>,
  body: unknown,
  reply: FastifyReply,
): T | undefined {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  void reply.code(400).send({ error: "invalid_body", issues: r.error.issues });
  return undefined;
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
}
