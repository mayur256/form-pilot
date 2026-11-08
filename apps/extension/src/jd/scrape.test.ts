// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_JD_CHARS, scrapeJob, splitTitle } from "./scrape";

const setup = (html: string, title = "") => {
  document.head.innerHTML = `<title>${title}</title>`;
  document.body.innerHTML = html;
};
beforeEach(() => setup(""));

describe("splitTitle", () => {
  it("splits common page-title shapes", () => {
    expect(splitTitle("Senior Engineer at Acme")).toEqual({
      title: "Senior Engineer",
      company: "Acme",
    });
    expect(splitTitle("Senior Engineer - Acme Careers")).toEqual({
      title: "Senior Engineer",
      company: "Acme",
    });
    expect(splitTitle("Jobs")).toEqual({ title: "Jobs" });
  });
});

describe("scrapeJob", () => {
  it("uses a page heading to decide whether the title is Company - Role or Role - Company", () => {
    setup(`<h2>Senior Backend Engineer</h2><p>text</p>`, "Hooli - Senior Backend Engineer");
    expect(scrapeJob(document, "u")).toMatchObject({
      title: "Senior Backend Engineer",
      company: "Hooli",
    });
    setup(`<h2>Senior Backend Engineer</h2><p>text</p>`, "Senior Backend Engineer - Hooli");
    expect(scrapeJob(document, "u")).toMatchObject({
      title: "Senior Backend Engineer",
      company: "Hooli",
    });
  });
  it("prefers schema.org JobPosting JSON-LD", () => {
    setup(
      `<script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "JobPosting", title: "Data Engineer", description: "<p>Build <b>pipelines</b>.</p>", hiringOrganization: { name: "Globex" } }] })}</script><h1>Other</h1>`,
      "x",
    );
    expect(scrapeJob(document, "https://x.test/j")).toMatchObject({
      title: "Data Engineer",
      company: "Globex",
      description: "Build pipelines.",
    });
  });
  it("finds text after a JD heading and stops at the next heading, excluding the form", () => {
    setup(
      `<h1>Staff Engineer</h1><h2>About the role</h2><p>${"You will lead. ".repeat(20)}</p><h2>Benefits</h2><p>Free lunch</p><form><p>Name</p><input></form>`,
      "Staff Engineer at Initech",
    );
    const j = scrapeJob(document, "https://x.test/j");
    expect(j).toMatchObject({
      title: "Staff Engineer",
      company: "Initech",
      url: "https://x.test/j",
    });
    expect(j.description).toContain("You will lead.");
    expect(j.description).not.toContain("Free lunch");
    expect(j.description).not.toContain("Name");
  });
  it("falls back to the largest cohesive block outside forms", () => {
    setup(
      `<nav>Home Jobs</nav><main><article>${"We build rockets and need people who care. ".repeat(30)}</article></main><form><input></form>`,
    );
    const j = scrapeJob(document, "u");
    expect(j.description?.startsWith("We build rockets")).toBe(true);
    expect(j.description).not.toContain("Home Jobs");
  });
  it("uses og:site_name for the company and truncates to the cap", () => {
    setup(
      `<meta property="og:site_name" content="Hooli"><h1>Role</h1><h2>Responsibilities</h2><p>${"x ".repeat(6000)}</p>`,
    );
    const j = scrapeJob(document, "u");
    expect(j.company).toBe("Hooli");
    expect(j.description?.length).toBe(MAX_JD_CHARS);
  });
  it("returns only the url when the page has nothing", () => {
    expect(scrapeJob(document, "u")).toEqual({ url: "u" });
  });
});
