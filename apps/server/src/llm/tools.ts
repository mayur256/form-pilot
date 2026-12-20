import { ProfileContentSchema } from "@job-autofill/shared";

export const SUBMIT_PROFILE_TOOL = {
  name: "submit_profile",
  description: "Submit the structured profile extracted from the resume.",
  schema: ProfileContentSchema,
};
import { z } from "zod";

/** Tool-call input: looser than FillDecision (numbers allowed); the post-validator tightens it. */
export const LlmDecisionSchema = z.object({
  fieldId: z.string(),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]),
  confidence: z.number().min(0).max(1),
  source: z.enum(["profile", "answer_bank", "generated", "unknown"]),
  sourceRef: z.string().optional(),
  note: z.string().optional(),
});

export const SUBMIT_FILL_PLAN_TOOL = {
  name: "submit_fill_plan",
  description: "Submit one fill decision per form field.",
  schema: z.object({ decisions: z.array(LlmDecisionSchema) }),
};

export const SUBMIT_ANSWERS_TOOL = {
  name: "submit_answers",
  description: "Submit one written answer per question id.",
  schema: z.object({
    answers: z.array(z.object({ fieldId: z.string(), text: z.string() })),
  }),
};
