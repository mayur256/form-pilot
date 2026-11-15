import type { JobInfo } from "@job-autofill/shared";

export const MAX_JD_CHARS = 6000;
const JD_HEADING =
  /job description|about the (?:role|job|position|opportunity)|about this (?:role|job)|role overview|responsibilities|what you(?:'|’)ll (?:do|be doing)|the role|who we(?:'|’)re looking for|requirements/i;

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** Visible-ish text of a node without scripts, styles or any form. */
function textWithoutForms(node: Element): string {
  const clone = node.cloneNode(true) as Element;
  clone
    .querySelectorAll(
      "script, style, noscript, template, form, nav, header, footer, [aria-hidden='true']",
    )
    .forEach((n) => n.remove());
  return collapse(clone.textContent ?? "");
}

function stripHtml(doc: Document, html: string): string {
  const t = doc.createElement("template"); // inert: scripts and handlers never run
  t.innerHTML = html;
  return collapse(t.content.textContent ?? "");
}

interface JsonLdJob {
  title?: string;
  description?: string;
  company?: string;
}

/** schema.org JobPosting (very common on careers pages) is the most reliable source when present. */
function jsonLdJob(doc: Document): JsonLdJob | undefined {
  for (const s of doc.querySelectorAll("script[type='application/ld+json']")) {
    let data: unknown;
    try {
      data = JSON.parse(s.textContent ?? "");
    } catch {
      continue;
    }
    const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
    while (queue.length) {
      const n = queue.shift();
      if (!n || typeof n !== "object") continue;
      const o = n as Record<string, unknown>;
      if (Array.isArray(o["@graph"])) queue.push(...(o["@graph"] as unknown[]));
      const type = o["@type"];
      if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) {
        const org = o.hiringOrganization;
        const company =
          typeof org === "string"
            ? org
            : org && typeof org === "object"
              ? (org as { name?: unknown }).name
              : undefined;
        return {
          ...(typeof o.title === "string" ? { title: collapse(o.title) } : {}),
          ...(typeof o.description === "string"
            ? { description: stripHtml(doc, o.description) }
            : {}),
          ...(typeof company === "string" ? { company: collapse(company) } : {}),
        };
      }
    }
  }
  return undefined;
}

const meta = (doc: Document, sel: string) =>
  collapse(doc.querySelector(sel)?.getAttribute("content") ?? "");

/** "Senior Engineer at Acme", "Senior Engineer - Acme", "Senior Engineer | Acme Careers". */
export function splitTitle(pageTitle: string): { title?: string; company?: string } {
  const t = collapse(pageTitle);
  const at = /^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[-|–—].*)?$/i.exec(t);
  if (at) return { title: at[1]!, company: at[2]! };
  const parts = t
    .split(/\s+[-|–—]\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2)
    return {
      title: parts[0]!,
      company: parts[parts.length - 1]!.replace(/\s+(?:careers|jobs)$/i, ""),
    };
  return t ? { title: t } : {};
}

/** Text following a JD-style heading, up to the next heading of the same or higher level. */
function textAfterHeading(heading: Element): string {
  const level = /^h([1-6])$/i.exec(heading.localName)?.[1];
  const rank = level ? Number(level) : 7;
  const parts: string[] = [];
  for (let sib = heading.nextElementSibling; sib; sib = sib.nextElementSibling) {
    const m = /^h([1-6])$/i.exec(sib.localName);
    if (m && Number(m[1]) <= rank) break;
    if (sib.localName === "form") break;
    parts.push(textWithoutForms(sib));
  }
  return collapse(parts.join(" "));
}

/** Largest cohesive text block outside forms: descend while one child holds ≥80% of the text. */
function largestBlock(doc: Document): string {
  let node: Element | null = doc.body;
  if (!node) return "";
  let text = textWithoutForms(node);
  for (let guard = 0; guard < 12; guard++) {
    let best: { el: Element; text: string } | undefined;
    for (const child of node.children) {
      if (child.localName === "form") continue;
      const t = textWithoutForms(child);
      if (!best || t.length > best.text.length) best = { el: child, text: t };
    }
    if (!best || best.text.length < text.length * 0.8) break;
    node = best.el;
    text = best.text;
  }
  return text;
}

export function scrapeJob(doc: Document, url: string): JobInfo {
  const ld = jsonLdJob(doc);
  const pageTitle = collapse(doc.title ?? "");
  const fromTitle = splitTitle(pageTitle);

  let description = ld?.description ?? "";
  if (!description) {
    const heading = [...doc.querySelectorAll("h1, h2, h3, h4, [role='heading']")].find(
      (h) => !h.closest("form") && JD_HEADING.test(collapse(h.textContent ?? "")),
    );
    if (heading) description = textAfterHeading(heading);
    if (description.length < 200) description = largestBlock(doc);
  }

  // "Role - Company" vs "Company - Role" is ambiguous in page titles; a heading on the page settles it.
  const headings = [...doc.querySelectorAll("h1, h2")].map((h) => collapse(h.textContent ?? ""));
  if (
    fromTitle.title &&
    fromTitle.company &&
    headings.includes(fromTitle.company) &&
    !headings.includes(fromTitle.title)
  ) {
    [fromTitle.title, fromTitle.company] = [fromTitle.company, fromTitle.title];
  }

  const title =
    ld?.title ||
    collapse(doc.querySelector("h1")?.textContent ?? "") ||
    meta(doc, "meta[property='og:title']") ||
    fromTitle.title;
  const company = ld?.company || meta(doc, "meta[property='og:site_name']") || fromTitle.company;

  return {
    url,
    ...(title ? { title } : {}),
    ...(company ? { company } : {}),
    ...(description ? { description: description.slice(0, MAX_JD_CHARS) } : {}),
    ...(pageTitle ? { pageTitle } : {}),
  };
}
