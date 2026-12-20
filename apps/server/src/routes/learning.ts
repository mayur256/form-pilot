import type { FastifyInstance } from "fastify";
import {
  AnswerInputSchema,
  CorrectionRequestSchema,
  SuggestionSchema,
  isSensitiveAnswerKey,
  isSensitiveField,
  type Answer,
  type CorrectionRequest,
  type Suggestion,
} from "@job-autofill/shared";
import { rememberMapping } from "../cache/mapping-cache";
import {
  answerKeyExists,
  countCorrections,
  createAnswer,
  deleteCacheEntries,
  insertCorrection,
  listAnswers,
  listCorrections,
  updateAnswer,
} from "../db/repos";
import type { Deps } from "../app";
import { domainOf, parseBody } from "./util";

const MAX_LEARNABLE_CHARS = 400;
/** A learned answer is a short fact, not an essay. */
const ESSAY_TYPES = new Set(["textarea", "richtext"]);

export function slugKey(label: string, taken: (k: string) => boolean): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40)
      .replace(/_+$/, "") || "custom_question";
  let key = base;
  for (let i = 2; taken(key); i++) key = `${base}_${i}`;
  return key;
}

/** SPEC §12 steps 2–3: what, if anything, the owner is offered after changing a proposed value. */
export function suggest(
  c: CorrectionRequest,
  domain: string,
  answers: Answer[],
  timesCorrected: number,
): Suggestion | undefined {
  // Written essays and profile facts are not learned here (essays are per job; the profile has its own editor).
  if (c.source === "generated" || c.source === "profile") return undefined;
  // A cached profile mapping keeps its path (e.g. "personal.city") as sourceRef.
  if (c.sourceRef?.includes(".")) return undefined;
  if (c.newValue.trim() === "" || c.newValue === c.oldValue) return undefined;
  if (ESSAY_TYPES.has(c.type) || c.newValue.length > MAX_LEARNABLE_CHARS) return undefined;

  const sensitiveField = isSensitiveField({ label: c.label });
  const answer = c.sourceRef ? answers.find((a) => a.key === c.sourceRef) : undefined;
  if (answer) {
    if (answer.value === c.newValue) return undefined;
    const known = [answer.question, ...answer.aliases].map((s) => s.toLowerCase());
    return {
      kind: "update_answer",
      answerKey: answer.key,
      value: c.newValue,
      alias: known.includes(c.label.trim().toLowerCase()) ? "" : c.label.trim(),
      signature: c.signature,
      domain,
      sensitive: sensitiveField || isSensitiveAnswerKey(answer.key),
    };
  }
  return {
    kind: "new_answer",
    answerKey: slugKey(c.label, (k) => answers.some((a) => a.key === k)),
    question: c.label.trim(),
    value: c.newValue,
    signature: c.signature,
    domain,
    sensitive: sensitiveField,
    timesCorrected,
  };
}

export function learningRoutes(app: FastifyInstance, { db }: Deps): void {
  /** M5-01: audit the correction, drop the cached mapping it contradicts, offer a suggestion. */
  app.post("/corrections", async (req, reply) => {
    const body = parseBody(CorrectionRequestSchema, req.body, reply);
    if (!body) return;
    const domain = domainOf(body.url);
    const id = insertCorrection(
      db,
      {
        domain,
        signature: body.signature,
        label: body.label.slice(0, 300),
        oldValue: body.oldValue,
        newValue: body.newValue.slice(0, 4000),
      },
      body.applicationId,
    );
    // The mapping that produced the rejected value must not be replayed.
    if (body.oldValue !== body.newValue) deleteCacheEntries(db, body.signature, [domain, "*"]);
    // Counts only (CLAUDE.md): never log the values.
    req.log.info({ correctionId: id, type: body.type, source: body.source }, "correction");
    const suggestion = suggest(body, domain, listAnswers(db), countCorrections(db, body.signature));
    return suggestion ? { id, suggestion } : { id };
  });

  app.get("/corrections", async () => listCorrections(db));

  /** M5-03: the owner accepted a suggestion; only now does the answer bank change. */
  app.post("/suggestions/accept", async (req, reply) => {
    const s = parseBody(SuggestionSchema, req.body, reply);
    if (!s) return;
    const answers = listAnswers(db);
    let answer: Answer | undefined;
    if (s.kind === "update_answer") {
      const current = answers.find((a) => a.key === s.answerKey);
      if (!current) return reply.code(404).send({ error: "not_found" });
      const aliases =
        s.alias && !current.aliases.some((x) => x.toLowerCase() === s.alias.toLowerCase())
          ? [...current.aliases, s.alias]
          : current.aliases;
      answer = updateAnswer(db, current.id, {
        key: current.key,
        question: current.question,
        aliases,
        value: s.value,
        kind: current.kind,
      });
    } else {
      const input = AnswerInputSchema.safeParse({
        key: s.answerKey,
        question: s.question,
        aliases: [],
        value: s.value,
        kind: "fact",
      });
      if (!input.success) {
        return reply.code(400).send({ error: "invalid_body", issues: input.error.issues });
      }
      if (answerKeyExists(db, input.data.key))
        return reply.code(409).send({ error: "duplicate_key" });
      answer = createAnswer(db, input.data);
    }
    if (!answer) return reply.code(404).send({ error: "not_found" });
    // Corrected answers auto-apply next time: this signature now maps to the saved answer.
    rememberMapping(
      db,
      s.domain,
      s.signature,
      { source: "answer_bank", sourceRef: answer.key, confidence: 0.9 },
      s.sensitive || isSensitiveAnswerKey(answer.key),
    );
    return answer;
  });
}
