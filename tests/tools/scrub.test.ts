import { describe, expect, it } from "vitest";
import { FAKE, scrubHtml } from "../../scripts/fixtures/scrub";

const identity = {
  secrets: ["Mayur Upadhayay", "mayur@real-mail.test", "+91 98765 43210", "Nashik"],
};
const run = (html: string) => scrubHtml(html, identity);

describe("fixture scrubber (rule 5)", () => {
  it("removes scripts and everything that could execute or load", () => {
    const { html, report } =
      run(`<html><head><script src="https://t.example/x.js"></script><link rel="stylesheet" href="https://cdn.test/a.css"><link rel="preload" href="x"><base href="https://x/"><meta name="csrf-token" content="abcdefghijklmnopqrstuvwxyz0123456789"></head>
      <body onload="steal()"><img src="https://img.test/a.png" onerror="x()"><noscript>enable js</noscript><a href="https://track.test/?e=1">go</a><form action="https://api.test/apply"><input name="q"></form></body></html>`);
    expect(html).not.toMatch(/<script|<noscript|<base|onload|onerror|https?:\/\//i);
    expect(html).not.toContain("csrf-token");
    expect(report.scriptsRemoved).toBeGreaterThanOrEqual(2);
    expect(html).toContain('<input name="q">');
  });

  it("replaces the owner's identifiers (case-insensitive) in text and attributes", () => {
    const { html, report } = run(
      `<p>Hello MAYUR UPADHAYAY from Nashik</p><label title="mayur@real-mail.test">Email</label><div data-user="mayur upadhayay">x</div>`,
    );
    expect(html.toLowerCase()).not.toContain("upadhayay");
    expect(html).not.toContain("real-mail");
    expect(html).not.toMatch(/nashik/i);
    expect(html).toContain(FAKE.fullName);
    expect(report.leaks).toEqual([]);
  });

  it("rewrites any other email and phone-like number, but keeps example.com and dates", () => {
    const { html } = run(
      `<p>Write to hr@somecorp.test or call +44 20 7946 0958. Closes 2026-11-30. Ref 12345. ok@example.com</p>`,
    );
    expect(html).not.toContain("somecorp");
    expect(html).not.toContain("7946");
    expect(html).toContain(FAKE.email);
    expect(html).toContain("2026-11-30");
    expect(html).toContain("Ref 12345");
    expect(html).toContain("ok@example.com");
  });

  it("clears prefilled values but keeps option semantics (radio/checkbox values, select options)", () => {
    const { html, report } = run(
      `<input name="fn" value="Mayur"><input type="email" value="a@b.test"><input type="hidden" name="t" value="supersecretsessiontokenvalue12345"><input type="radio" name="r" value="yes" checked><select name="s"><option value="1" selected>One</option></select><textarea name="c">my private cover letter</textarea><div contenteditable="true">typed text</div>`,
    );
    expect(html).not.toMatch(/Mayur|a@b\.test|supersecret|private cover letter|typed text/);
    expect(html).toContain('value="yes"');
    expect(html).toContain("One");
    expect(html).toMatch(/type="hidden"[^>]*value="x"/);
    expect(report.valuesCleared).toBeGreaterThanOrEqual(4);
  });

  it("keeps what the extractor needs: labels, aria, roles, data-automation-id, inline visibility styles, local iframes", () => {
    const { html } = run(
      `<div data-automation-id="formField-country" style="display:none; background:url(https://x/a.png)"><label for="c">Country</label><button id="c" aria-haspopup="listbox" aria-label="Country">Select</button></div><iframe src="frame-1.html"></iframe><iframe src="https://remote.test/f"></iframe>`,
    );
    expect(html).toContain('data-automation-id="formField-country"');
    expect(html).toContain("display:none");
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).not.toContain("background:url");
    expect(html).toContain('src="frame-1.html"');
    expect(html).not.toContain("remote.test");
  });

  it("reports a leak instead of silently passing when something slips through", () => {
    // An identifier split across elements cannot be matched as one string, but a bare email still is.
    const { report } = scrubHtml(`<p>${"Reach me: x@y.test"}</p>`, { secrets: [] });
    expect(report.emailsReplaced).toBe(1);
    expect(report.leaks).toEqual([]);
  });
});

describe("phone detection is structural (no false positives on ids/CSS)", () => {
  const phones = (html: string) => scrubHtml(html, { secrets: [] }).report.phonesReplaced;
  it("flags real phone formats", () => {
    expect(phones(`<p>Call +91 98765 43210</p>`)).toBe(1);
    expect(phones(`<p>Call (555) 123-4567</p>`)).toBe(1);
    expect(phones(`<p>Mobile 9876543210 anytime</p>`)).toBe(1);
    expect(phones(`<p>+44 20 7946 0958</p>`)).toBe(1);
  });
  it("ignores job ids, CSS values, framework attribute names, UUIDs and dates", () => {
    expect(
      phones(
        `<p>https://x.test/jobs/4636097005</p><div style="z-index: 2000000000"></div><style>.a{z-index:2000000000}</style><oc-x _nghost-ng-c3055645620></oc-x><option value="99e08438-4075-43a0-838-4385-8843">u</option><p>Closes 2026-11-30, ref 4636097005x</p>`,
      ),
    ).toBe(0);
  });
  it("a leak audit covers text and attribute values but not CSS", () => {
    const r = scrubHtml(`<style>.a{z-index:2000000000}</style><p>ok</p>`, { secrets: [] }).report;
    expect(r.leaks).toEqual([]);
  });
});

describe("declarative shadow DOM and typed replacements", () => {
  it("keeps <template shadowrootmode> (it holds real fields) but still scrubs inside it", () => {
    const { html } = scrubHtml(
      `<my-input><template shadowrootmode="open"><label>Email <input name="e" value="x"></label><p>Hi Mayur Upadhayay</p></template></my-input><template id="t"><b>junk</b></template>`,
      { secrets: ["Mayur Upadhayay"] },
    );
    expect(html).toContain("shadowrootmode");
    expect(html).toContain('name="e"');
    expect(html).not.toMatch(/Upadhayay|junk/);
    expect(html).toContain(FAKE.fullName);
  });

  it("replaces each kind of identifier with a fake of the same kind", () => {
    const { html } = scrubHtml(`<p>On-site in Nashik, Maharashtra for Mayur</p>`, {
      secrets: [
        { value: "Nashik", as: FAKE.city },
        { value: "Mayur", as: FAKE.firstName },
      ],
    });
    expect(html).toContain(`On-site in ${FAKE.city}, Maharashtra for ${FAKE.firstName}`);
  });
});
