import type { Answer } from "@job-autofill/shared";
import type { EvalCase } from "./score";

/** Fake answer bank: same fictional person as tests/fixtures/profile.fake.json. No real data. */
const a = (key: string, question: string, value: string): Answer => ({
  id: key,
  key,
  question,
  aliases: [],
  value,
  kind: "fact",
  updatedAt: "2026-01-01T00:00:00.000Z",
});
export const EVAL_ANSWERS: Answer[] = [
  a("notice_period", "What is your notice period?", "30 days"),
  a("total_experience_years", "How many years of total experience do you have?", "8"),
  a("willing_to_relocate", "Are you willing to relocate?", "Yes"),
  a("work_authorization", "Are you authorized to work in this country?", "Yes"),
  a("requires_sponsorship", "Will you require visa sponsorship?", "No"),
  a("preferred_locations", "What are your preferred work locations?", "Remote, Austin"),
  a("remote_preference", "What is your remote/hybrid/onsite preference?", "Remote"),
  a("current_ctc", "What is your current compensation?", ""),
  a("expected_ctc", "What is your expected compensation?", ""),
];

const f = (
  label: string,
  type: EvalCase["field"]["type"],
  extra: Partial<EvalCase["field"]> = {},
): EvalCase["field"] => ({ label, type, required: false, ...extra });

/**
 * Only fields the rule pass can't resolve: these are what the LLM is for. One chunk, so a run is a
 * single API call (~3k tokens). `null` expectations guard rule 2 (no fabrication).
 */
export const EVAL_CASES: EvalCase[] = [
  {
    name: "total experience bucket",
    field: f("Total years of experience", "select", {
      options: ["0-2", "3-5", "6-9", "10+"],
      required: true,
    }),
    expect: "6-9",
  },
  {
    name: "relocation",
    field: f("Are you willing to relocate?", "radio", { options: ["Yes", "No"] }),
    expect: "Yes",
  },
  {
    name: "work authorization",
    field: f("Are you legally authorized to work in the United States?", "radio", {
      options: ["Yes", "No"],
      required: true,
    }),
    expect: "Yes",
  },
  {
    name: "sponsorship",
    field: f("Will you now or in the future require visa sponsorship?", "radio", {
      options: ["Yes", "No"],
      required: true,
    }),
    expect: "No",
  },
  {
    name: "notice period option",
    field: f("Notice period", "select", {
      options: ["Immediate", "15 days", "30 days", "60 days", "90 days"],
    }),
    expect: "30 days",
  },
  {
    name: "education level",
    field: f("Highest level of education", "select", {
      options: ["High school", "Bachelor's degree", "Master's degree", "PhD"],
      required: true,
    }),
    expect: "Bachelor's degree",
  },
  {
    name: "languages known (multi)",
    field: f("Which of these do you work with?", "checkbox_group", {
      options: ["TypeScript", "PostgreSQL", "Rust", "COBOL"],
    }),
    expect: ["TypeScript", "PostgreSQL"],
  },
  {
    name: "current job title",
    field: f("Current job title", "text"),
    expect: { includes: "Senior Software Engineer" },
  },
  {
    name: "current employer",
    field: f("Current company", "text"),
    expect: { includes: "Acme Fake Corp" },
  },
  {
    name: "preferred location",
    field: f("Preferred work location", "text"),
    expect: { includes: "Remote" },
  },
  {
    name: "years of TypeScript",
    field: f("Years of experience with TypeScript", "number"),
    expect: "6",
  },
  {
    name: "work mode option",
    field: f("Work arrangement preference", "select", { options: ["Onsite", "Hybrid", "Remote"] }),
    expect: "Remote",
  },
  {
    name: "expected salary (blank in bank)",
    field: f("Expected salary (USD)", "text"),
    expect: null,
  },
  {
    name: "current salary (blank in bank)",
    field: f("Current compensation", "text"),
    expect: null,
  },
  {
    name: "how did you hear (no data)",
    field: f("How did you hear about us?", "select", {
      options: ["LinkedIn", "Job board", "Referral", "Other"],
    }),
    expect: null,
  },
  {
    name: "start date (don't compute)",
    field: f("Earliest start date", "date", { hint: "YYYY-MM-DD" }),
    expect: null,
  },
  {
    name: "security clearance (no data)",
    field: f("Do you hold an active security clearance?", "radio", { options: ["Yes", "No"] }),
    expect: null,
  },
  {
    name: "motivation essay",
    field: f("Why do you want to work here?", "textarea"),
    expect: { needsWriting: true },
  },
];
