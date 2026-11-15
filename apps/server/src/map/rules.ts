import type { FieldRecord, Profile } from "@job-autofill/shared";
import type { RawDecision } from "./validate";

/** Deterministic pass (SPEC §7.1 step 3): trivial fields never reach the LLM. */
interface Rule {
  ref: string;
  get: (p: Profile) => string | undefined;
  autocomplete?: string[];
  label?: RegExp;
  name?: RegExp;
  /** Only these field types; defaults to text-like plus select/combobox for geography. */
  types?: FieldRecord["type"][];
}

const TEXTY: FieldRecord["type"][] = ["text", "email", "tel", "url"];
const GEO: FieldRecord["type"][] = ["text", "select", "combobox"];

/** Labels about someone other than the applicant, or an employer/school, are never rule-filled. */
const NOT_APPLICANT =
  /reference|referr|emergency|manager|supervisor|company|employer|school|universit|college|institution|spouse|parent|guardian|recruiter|friend|colleague|previous|former|next of kin/i;

const RULES: Rule[] = [
  {
    ref: "personal.firstName",
    get: (p) => p.personal.firstName,
    autocomplete: ["given-name"],
    label: /^(legal\s+)?(first|given)\s*name$/i,
    name: /^(first[_-]?name|fname|given[_-]?name)$/i,
    types: TEXTY,
  },
  {
    ref: "personal.lastName",
    get: (p) => p.personal.lastName,
    autocomplete: ["family-name"],
    label: /^(legal\s+)?(last|family|sur)\s*name$/i,
    name: /^(last[_-]?name|lname|surname|family[_-]?name)$/i,
    types: TEXTY,
  },
  {
    ref: "personal.fullName",
    get: (p) => p.personal.fullName,
    autocomplete: ["name"],
    label: /^(your\s+|legal\s+)?(full\s+)?name$/i,
    name: /^(full[_-]?name|name)$/i,
    types: TEXTY,
  },
  {
    ref: "personal.email",
    get: (p) => p.personal.email,
    autocomplete: ["email"],
    label: /^(your\s+)?(work\s+|personal\s+|primary\s+)?e-?mail(\s+address)?$/i,
    name: /^e-?mail(_?address)?$/i,
    types: TEXTY,
  },
  {
    ref: "personal.phone",
    get: (p) => p.personal.phone,
    autocomplete: ["tel", "tel-national"],
    label: /^(your\s+)?(mobile|cell|contact|phone)(\s+(number|no\.?))?$|^(phone|mobile)\s+number$/i,
    name: /^(phone|mobile|tel|telephone)(_?(number|no))?$/i,
    types: TEXTY,
  },
  {
    ref: "personal.linkedinUrl",
    get: (p) => p.personal.linkedinUrl,
    label: /linked\s?in/i,
    name: /linkedin/i,
    types: ["text", "url"],
  },
  {
    ref: "personal.githubUrl",
    get: (p) => p.personal.githubUrl,
    label: /git\s?hub/i,
    name: /github/i,
    types: ["text", "url"],
  },
  {
    ref: "personal.portfolioUrl",
    get: (p) => p.personal.portfolioUrl,
    label: /^(personal\s+)?(website|portfolio)(\s+(url|link))?$/i,
    name: /^(website|portfolio)(_?url)?$/i,
    types: ["text", "url"],
  },
  {
    ref: "personal.city",
    get: (p) => p.personal.city,
    autocomplete: ["address-level2"],
    label: /^(current\s+)?(city|town)$/i,
    name: /^city$/i,
    types: GEO,
  },
  {
    ref: "personal.state",
    get: (p) => p.personal.state,
    autocomplete: ["address-level1"],
    label: /^(state|province|state\s*\/\s*province|region)$/i,
    name: /^(state|province|region)$/i,
    types: GEO,
  },
  {
    ref: "personal.country",
    get: (p) => p.personal.country,
    autocomplete: ["country", "country-name"],
    label: /^(current\s+)?country(\s+of\s+residence)?$/i,
    name: /^country$/i,
    types: GEO,
  },
  {
    ref: "personal.postalCode",
    get: (p) => p.personal.postalCode,
    autocomplete: ["postal-code"],
    label: /^(zip|postal|post)(\s*code)?$|^zip\s*\/\s*postal\s*code$/i,
    name: /^(zip|postal_?code|postcode)$/i,
    types: ["text"],
  },
];

/**
 * Letter-bounded (not `\b`): ids like `candidate_resume` or `resume-upload` count, `cvv` does not.
 * Real pages often put the meaning in the id/name while the label is just a button ("Attach", "Browse").
 */
const RESUME_LABEL = /(^|[^a-z])(resume|cv|curriculum vitae)([^a-z]|$)/i;
const COVER_LETTER = /cover[\s_-]*letter/i;

function acTokens(ac: string | undefined): string[] {
  return (ac ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(
      (t) =>
        t &&
        !t.startsWith("section-") &&
        !["shipping", "billing", "home", "work", "mobile"].includes(t),
    );
}

/** Returns a raw decision (still to be validated against options/maxLength), or undefined. */
export function ruleDecision(f: FieldRecord, profile: Profile): RawDecision | undefined {
  if (NOT_APPLICANT.test(`${f.label} ${f.section ?? ""}`)) return undefined;

  if (f.type === "file") {
    const text = [f.label, f.name, f.htmlId, f.section, f.helper].filter(Boolean).join(" ");
    if (RESUME_LABEL.test(text) && !COVER_LETTER.test(text)) {
      return {
        fieldId: f.id,
        value: true,
        confidence: 0.99,
        source: "profile",
        sourceRef: "resumeFile",
        note: "Attaches your stored resume",
      };
    }
    return undefined;
  }

  const tokens = acTokens(f.autocomplete);
  for (const rule of RULES) {
    if (rule.types && !rule.types.includes(f.type)) continue;
    const byAutocomplete = rule.autocomplete?.some((t) => tokens.includes(t)) ?? false;
    const byLabel = rule.label?.test(f.label.trim()) ?? false;
    const byName = !f.label.trim() && (rule.name?.test(f.name ?? f.htmlId ?? "") ?? false);
    if (!byAutocomplete && !byLabel && !byName) continue;
    const value = rule.get(profile);
    if (!value) return undefined;
    return {
      fieldId: f.id,
      value,
      confidence: 0.99,
      source: "profile",
      sourceRef: rule.ref,
    };
  }
  return undefined;
}
