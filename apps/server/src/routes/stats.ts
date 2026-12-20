import type { FastifyInstance } from "fastify";
import { defaultSettings } from "@job-autofill/shared";
import {
  cacheStats,
  correctionCount,
  getSettings,
  listApplications,
  tokensUsedToday,
  usageByDay,
  usageByPurpose,
} from "../db/repos";
import type { Deps } from "../app";

const cost = (inTok: number, outTok: number, p: { inPerM: number; outPerM: number }) =>
  p.inPerM === 0 && p.outPerM === 0 ? null : (inTok * p.inPerM + outTok * p.outPerM) / 1_000_000;

/** M6: read-only numbers for the dashboard. Counts and tokens only, never field values. */
export function statsRoutes(app: FastifyInstance, { db, config }: Deps): void {
  app.get("/applications", async () =>
    listApplications(db, 200).map((a) => ({
      ...a,
      estimatedCostUsd: cost(a.tokensIn, a.tokensOut, config.pricing),
    })),
  );

  app.get("/stats", async () => {
    const settings = getSettings(db, defaultSettings(config.models));
    const days = usageByDay(db, 14).map((d) => ({
      ...d,
      estimatedCostUsd: cost(d.tokensIn, d.tokensOut, config.pricing),
    }));
    return {
      tokensToday: tokensUsedToday(db),
      dailyCap: settings.maxTokensPerDay,
      applicationCap: settings.maxTokensPerApplication,
      days,
      byPurpose: usageByPurpose(db),
      cache: cacheStats(db),
      corrections: correctionCount(db),
      pricing: config.pricing,
    };
  });
}
