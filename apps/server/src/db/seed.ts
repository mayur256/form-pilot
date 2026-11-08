import { SEED_ANSWER_KEYS, type Answer } from "@job-autofill/shared";

type SeedKey = (typeof SEED_ANSWER_KEYS)[number];

/** Representative question wording and kind for each seeded key (SPEC §5.2). Values start empty. */
export const SEED_DEFINITIONS: Record<SeedKey, Pick<Answer, "question" | "kind">> = {
  notice_period: { question: "What is your notice period?", kind: "fact" },
  current_ctc: { question: "What is your current compensation?", kind: "fact" },
  expected_ctc: { question: "What is your expected compensation?", kind: "preference" },
  total_experience_years: {
    question: "How many years of total experience do you have?",
    kind: "fact",
  },
  willing_to_relocate: { question: "Are you willing to relocate?", kind: "preference" },
  work_authorization: { question: "Are you authorized to work in this country?", kind: "fact" },
  requires_sponsorship: { question: "Will you require visa sponsorship?", kind: "fact" },
  preferred_locations: { question: "What are your preferred work locations?", kind: "preference" },
  remote_preference: {
    question: "What is your remote/hybrid/onsite preference?",
    kind: "preference",
  },
  gender: { question: "What is your gender? (optional)", kind: "fact" },
  disability: { question: "Do you have a disability? (optional)", kind: "fact" },
  veteran_status: { question: "What is your veteran status? (optional)", kind: "fact" },
  how_did_you_hear: { question: "How did you hear about this job?", kind: "preference" },
  why_this_role: { question: "Why are you interested in this role?", kind: "template" },
  about_me: { question: "Tell us about yourself.", kind: "template" },
};
