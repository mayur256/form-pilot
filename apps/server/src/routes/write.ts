import type { FastifyInstance } from "fastify";
import { WriteRequestSchema, defaultSettings, type WriteResponse } from "@job-autofill/shared";
import {
  applicationExists,
  createApplication,
  getProfile,
  getSettings,
  listAnswers,
} from "../db/repos";
import { WRITABLE_TYPES, writeAnswers } from "../map/writing";
import { validateDecision } from "../map/validate";
import type { Deps } from "../app";
import { domainOf, parseBody } from "./util";

/** Regenerate one free-text answer (SPEC §13). Same writing path and caps as the /map writing pass. */
export function writeRoutes(app: FastifyInstance, { db, llm, config }: Deps): void {
  app.post("/write", async (req, reply) => {
    const body = parseBody(WriteRequestSchema, req.body, reply);
    if (!body) return;
    if (!WRITABLE_TYPES.has(body.field.type)) {
      return reply
        .code(400)
        .send({ error: "not_free_text", message: "Only text fields can be written." });
    }
    const profile = getProfile(db);
    if (!profile) {
      return reply
        .code(409)
        .send({ error: "no_profile", message: "Upload and parse a resume first." });
    }
    if (body.applicationId !== undefined && !applicationExists(db, body.applicationId)) {
      return reply.code(404).send({ error: "unknown_application" });
    }
    const settings = getSettings(db, defaultSettings(config.models));
    const applicationId =
      body.applicationId ??
      createApplication(db, {
        url: body.job.url,
        domain: domainOf(body.job.url),
        company: body.job.company,
        role: body.job.title,
      });

    const w = await writeAnswers({
      fields: [body.field],
      job: body.job,
      profile,
      answers: listAnswers(db),
      settings,
      llm,
      applicationId,
    });
    const raw = w.decisions.get(body.field.id);
    if (!raw) {
      return reply
        .code(502)
        .send({ error: "llm_invalid_output", message: "The writer returned no answer." });
    }
    const response: WriteResponse = {
      decision: validateDecision(body.field, raw),
      model: settings.writingModel,
      tokensIn: w.tokensIn,
      tokensOut: w.tokensOut,
      applicationId,
    };
    return response;
  });
}
