import type { FastifyInstance } from "fastify";
import { AnswerInputSchema } from "@job-autofill/shared";
import {
  answerKeyExists,
  createAnswer,
  deleteAnswer,
  getAnswer,
  listAnswers,
  updateAnswer,
} from "../db/repos";
import type { Deps } from "../app";
import { parseBody } from "./util";

export function answersRoutes(app: FastifyInstance, { db }: Deps): void {
  app.get("/answers", async () => listAnswers(db));

  app.post("/answers", async (req, reply) => {
    const body = parseBody(AnswerInputSchema, req.body, reply);
    if (!body) return;
    if (answerKeyExists(db, body.key)) return reply.code(409).send({ error: "duplicate_key" });
    return reply.code(201).send(createAnswer(db, body));
  });

  app.put<{ Params: { id: string } }>("/answers/:id", async (req, reply) => {
    const body = parseBody(AnswerInputSchema, req.body, reply);
    if (!body) return;
    if (!getAnswer(db, req.params.id)) return reply.code(404).send({ error: "not_found" });
    if (answerKeyExists(db, body.key, req.params.id))
      return reply.code(409).send({ error: "duplicate_key" });
    const updated = updateAnswer(db, req.params.id, body);
    return updated ?? reply.code(404).send({ error: "not_found" });
  });

  app.delete<{ Params: { id: string } }>("/answers/:id", async (req, reply) => {
    return deleteAnswer(db, req.params.id)
      ? reply.code(204).send()
      : reply.code(404).send({ error: "not_found" });
  });
}
