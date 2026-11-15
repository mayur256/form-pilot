import type { Profile, ProfileContent } from "@job-autofill/shared";

/** Pure converters between the profile and the plain-text editors in the panel. */

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export const linesToList = lines;
export const listToLines = (items: string[]) => items.join("\n");

type Skill = Profile["skills"][number];
type Cert = Profile["certifications"][number];
type Lang = Profile["languages"][number];

/** "TypeScript (6y)" per line; the years suffix is optional. */
export function parseSkills(text: string): Skill[] {
  return lines(text).map((line) => {
    const m = /^(.*?)\s*\((\d+(?:\.\d+)?)\s*y\)$/.exec(line);
    return m ? { name: m[1]!.trim(), years: Number(m[2]) } : { name: line };
  });
}
export const formatSkills = (skills: Skill[]) =>
  skills.map((s) => (s.years === undefined ? s.name : `${s.name} (${s.years}y)`)).join("\n");

const splitPipes = (line: string) => line.split("|").map((p) => p.trim());
const optional = <K extends string>(key: K, v: string | undefined) =>
  (v ? { [key]: v } : {}) as Partial<Record<K, string>>;

/** "Name | Issuer | YYYY-MM" per line. */
export function parseCertifications(text: string): Cert[] {
  return lines(text).map((line) => {
    const [name = "", issuer, date] = splitPipes(line);
    return { name, ...optional("issuer", issuer), ...optional("date", date) };
  });
}
export const formatCertifications = (certs: Cert[]) =>
  certs
    .map((c) => [c.name, c.issuer ?? "", c.date ?? ""].join(" | ").replace(/( \| )+$/, ""))
    .join("\n");

/** "Name | Proficiency" per line. */
export function parseLanguages(text: string): Lang[] {
  return lines(text).map((line) => {
    const [name = "", proficiency] = splitPipes(line);
    return { name, ...optional("proficiency", proficiency) };
  });
}
export const formatLanguages = (langs: Lang[]) =>
  langs.map((l) => (l.proficiency ? `${l.name} | ${l.proficiency}` : l.name)).join("\n");

/** Strips the server-owned resume reference before sending an edited profile back. */
export function toContent(profile: Profile): ProfileContent {
  const { resumeFile: _resumeFile, ...content } = profile;
  return content;
}

export const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isIsoMonth = (v: string) => ISO_MONTH.test(v);
