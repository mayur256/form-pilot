import { ProfileContentSchema } from "@job-autofill/shared";

export const SUBMIT_PROFILE_TOOL = {
  name: "submit_profile",
  description: "Submit the structured profile extracted from the resume.",
  schema: ProfileContentSchema,
};
