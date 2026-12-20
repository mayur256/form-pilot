import type { FastifyInstance } from "fastify";
import { MapRequestSchema, defaultSettings, type MapResponse } from "@job-autofill/shared";
import {
  applicationExists,
  createApplication,
  getProfile,
  getSettings,
  listAnswers,
  updateApplicationStats,
} from "../db/repos";
import { dbMappingCache } from "../cache/mapping-cache";
import { buildFillPlan } from "../map/pipeline";
import type { Deps } from "../app";
import { parseBody } from "./util";

function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
}

export function mapRoutes(app: FastifyInstance, { db, llm, config }: Deps): void {
  app.post("/map", async (req, reply) => {
    const body = parseBody(MapRequestSchema, req.body, reply);
    if (!body) return;
    const profile = getProfile(db);
    if (!profile) {
      return reply
        .code(409)
        .send({ error: "no_profile", message: "Upload and parse a resume first." });
    }
    const settings = getSettings(db, defaultSettings(config.models));

    let applicationId = body.applicationId;
    if (applicationId !== undefined && !applicationExists(db, applicationId)) {
      return reply.code(404).send({ error: "unknown_application" });
    }
    applicationId ??= createApplication(db, {
      url: body.job.url,
      domain: domainOf(body.job.url),
      company: body.job.company,
      role: body.job.title,
    });

    const result = await buildFillPlan({
      fields: body.fields,
      job: body.job,
      profile,
      answers: listAnswers(db),
      settings,
      overwrite: body.overwrite,
      llm,
      applicationId,
      cache: settings.useCache ? dbMappingCache(db, domainOf(body.job.url)) : undefined,
    });
    updateApplicationStats(db, applicationId, {
      fieldsTotal: body.fields.length,
      fieldsFilled: result.decisions.filter((d) => d.value !== null).length,
    });
    // Counts only, never field values (CLAUDE.md).
    req.log.info({ applicationId, ...result.stats, llmCalls: result.llmCalls }, "map");

    const response: MapResponse = {
      decisions: result.decisions,
      model: settings.mappingModel,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      applicationId,
    };
    return response;
  });
}
