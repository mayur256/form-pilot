/** Prompts live here only (CLAUDE.md). Run `pnpm eval` after changing them. */

export const PROFILE_PARSE_SYSTEM = `You extract a structured candidate profile from resume text.

Rules:
- Use ONLY information present in the resume. Never invent or infer employers, titles, dates, degrees, grades, skills, or contact details.
- If a required text field is not present in the resume, return an empty string for it. Omit optional fields that are not present.
- Dates must be ISO "YYYY-MM". If only a year is given, use "YYYY-01" for starts and "YYYY-12" for ends. Use "present" for a current role's endDate.
- firstName and lastName come from the full name as written. Keep email, phone and URLs exactly as written.
- Experience highlights are the resume's own bullet points, lightly trimmed, one string per bullet.
- Skills: list each distinct skill once; set years only if the resume states it.
- summary is the resume's own summary/objective if present, otherwise an empty string. Do not write one.`;

export const PROFILE_PARSE_USER =
  "Extract the candidate profile from the resume text below by calling submit_profile.";
