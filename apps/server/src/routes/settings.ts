import type { FastifyInstance } from "fastify";
import { SettingsSchema, defaultSettings } from "@job-autofill/shared";
import { getSettings, saveSettings } from "../db/repos";
import type { Deps } from "../app";
import { parseBody } from "./util";

export function settingsRoutes(app: FastifyInstance, { config, db }: Deps): void {
  const defaults = () => defaultSettings(config.models);

  app.get("/settings", async () => getSettings(db, defaults()));

  app.put("/settings", async (req, reply) => {
    const body = parseBody(SettingsSchema, req.body, reply);
    if (!body) return;
    saveSettings(db, body);
    return getSettings(db, defaults());
  });
}
