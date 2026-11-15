import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { FastifyInstance } from "fastify";
import { ProfileContentSchema, defaultSettings, type Profile } from "@job-autofill/shared";
import { getProfile, getSettings, saveProfile } from "../db/repos";
import { extractResumeText } from "../llm/pdf-text";
import { PROFILE_PARSE_SYSTEM, PROFILE_PARSE_USER } from "../llm/prompts";
import { SUBMIT_PROFILE_TOOL } from "../llm/tools";
import type { Deps } from "../app";
import { parseBody } from "./util";

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const RESUME_SUBDIR = "resume";

export function profileRoutes(app: FastifyInstance, { config, db, llm }: Deps): void {
  const resumeDir = resolve(config.dataDir, RESUME_SUBDIR);

  app.get(
    "/profile",
    async (_req, reply) => getProfile(db) ?? reply.code(404).send({ error: "no_profile" }),
  );

  app.put("/profile", async (req, reply) => {
    const body = parseBody(ProfileContentSchema, req.body, reply);
    if (!body) return;
    const existing = getProfile(db);
    if (!existing)
      return reply.code(409).send({ error: "no_resume", message: "Upload a resume first." });
    // The resume file reference is server-owned; clients cannot repoint it.
    const next: Profile = { ...body, resumeFile: existing.resumeFile };
    saveProfile(db, next);
    return next;
  });

  app.post("/profile/parse", async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "no_file" });
    const bytes = await file.toBuffer(); // throws a 413 if over the size limit
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return reply.code(415).send({ error: "not_a_pdf" });
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");

    // Frugal: re-uploading the resume that is already parsed costs no tokens unless forced.
    const existing = getProfile(db);
    const force = (req.query as { force?: string }).force === "1";
    if (existing?.resumeFile.sha256 === sha256 && !force) return existing;

    const text = await extractResumeText(bytes);
    if (!text) {
      return reply.code(422).send({
        error: "no_text_in_pdf",
        message: "This PDF has no selectable text (scanned image?). Export a text PDF.",
      });
    }
    const settings = getSettings(db, defaultSettings(config.models));

    const { data, tokensIn, tokensOut } = await llm.callTool({
      purpose: "profile_parse",
      model: settings.mappingModel,
      system: PROFILE_PARSE_SYSTEM,
      user: `${PROFILE_PARSE_USER}\n\n--- RESUME TEXT ---\n${text}`,
      tool: SUBMIT_PROFILE_TOOL,
      maxTokens: 6000, // reasoning models spend part of this before the tool call
      temperature: 0,
    });

    mkdirSync(resumeDir, { recursive: true });
    const relPath = join(RESUME_SUBDIR, `${sha256}.pdf`);
    writeFileSync(join(config.dataDir, relPath), bytes);
    const profile: Profile = {
      ...data,
      resumeFile: { path: relPath, mime: "application/pdf", sha256 },
    };
    saveProfile(db, profile);
    // Counts only, never personal values (CLAUDE.md).
    req.log.info(
      { tokensIn, tokensOut, experience: profile.experience.length, skills: profile.skills.length },
      "resume parsed",
    );
    return profile;
  });

  app.get("/profile/resume", async (_req, reply) => {
    const profile = getProfile(db);
    if (!profile) return reply.code(404).send({ error: "no_profile" });
    const full = resolve(config.dataDir, profile.resumeFile.path);
    if (!full.startsWith(resumeDir + sep)) return reply.code(404).send({ error: "no_resume" });
    try {
      return reply.type(profile.resumeFile.mime).send(readFileSync(full));
    } catch {
      return reply.code(404).send({ error: "no_resume" });
    }
  });
}
