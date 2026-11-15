import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** SPEC §5.6. `profile` and `settings` are single-row JSON tables (id is always 1). */
export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey(),
  json: text("json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  json: text("json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const answers = sqliteTable("answers", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  question: text("question").notNull(),
  aliases: text("aliases").notNull(), // JSON string[]
  value: text("value").notNull(),
  kind: text("kind", { enum: ["fact", "preference", "template"] }).notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mappingCache = sqliteTable(
  "mapping_cache",
  {
    domain: text("domain").notNull(),
    signature: text("signature").notNull(),
    decisionJson: text("decision_json").notNull(),
    hits: integer("hits").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.domain, t.signature] })],
);

export const corrections = sqliteTable("corrections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  domain: text("domain").notNull(),
  signature: text("signature").notNull(),
  label: text("label").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  createdAt: text("created_at").notNull(),
});

export const applications = sqliteTable("applications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  url: text("url").notNull(),
  domain: text("domain").notNull(),
  company: text("company"),
  role: text("role"),
  startedAt: text("started_at").notNull(),
  fieldsTotal: integer("fields_total").notNull().default(0),
  fieldsFilled: integer("fields_filled").notNull().default(0),
  fieldsCorrected: integer("fields_corrected").notNull().default(0),
  tokens: integer("tokens").notNull().default(0),
});

/**
 * Per-call LLM token ledger. Not in SPEC §5.6: needed to enforce the per-application and
 * per-day caps (D-011, D-021), including calls not tied to an application (resume parse).
 */
export const llmUsage = sqliteTable(
  "llm_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id"),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    tokensIn: integer("tokens_in").notNull(),
    tokensOut: integer("tokens_out").notNull(),
    day: text("day").notNull(), // YYYY-MM-DD, local server date
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("llm_usage_day_idx").on(t.day), index("llm_usage_app_idx").on(t.applicationId)],
);
