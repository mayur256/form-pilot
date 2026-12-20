/**
 * Fixture intake (docs/FIXTURES.md): turns a page saved with Chrome's "Webpage, Complete" into a
 * scrubbed, offline fixture plus a *draft* expected.json for a human to review.
 *
 *   pnpm fixtures:intake <saved.html> --name <slug> --category <cat> [--private] [--secret "text"]...
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import * as cheerio from "cheerio";
import { bundleExtractor } from "../../tests/e2e/bundle";
import { startFixtureServers } from "../../tests/e2e/static-server";
import { FIXTURES_DIR, PRIVATE_DIR, REQUIRED_COVERAGE } from "../../tests/lib/fixtures";
import type { ExpectedField, ExpectedFixture } from "../../tests/lib/score";
import { FAKE, scrubHtml, type Secret, type ScrubReport } from "./scrub";

const MAX_BYTES = 2_000_000;
const ROOT = resolve(import.meta.dirname, "../..");

interface Args {
  input: string;
  name: string;
  category: string;
  isPrivate: boolean;
  force: boolean;
  source?: string;
  secrets: string[];
}

function parseArgs(argv: string[]): Args {
  const a: Partial<Args> & { secrets: string[] } = { secrets: [], isPrivate: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "--name") a.name = argv[++i]!;
    else if (k === "--category") a.category = argv[++i]!;
    else if (k === "--source") a.source = argv[++i]!;
    else if (k === "--secret") a.secrets.push(argv[++i]!);
    else if (k === "--private") a.isPrivate = true;
    else if (k === "--force") a.force = true;
    else if (!k.startsWith("--") && !a.input) a.input = k;
  }
  const cats = REQUIRED_COVERAGE.map((c) => c.category).concat("other");
  if (
    !a.input ||
    !a.name ||
    !a.category ||
    !/^[a-z0-9][a-z0-9-]*$/.test(a.name) ||
    !cats.includes(a.category)
  ) {
    console.error(
      `usage: pnpm fixtures:intake <saved.html> --name <kebab-slug> --category <${cats.join("|")}> [--private] [--secret "text"]... [--source "note"] [--force]`,
    );
    process.exit(2);
  }
  return a as Args;
}

/** Real identifiers come from the owner's stored profile at runtime; they are never written anywhere. */
function loadIdentity(extra: string[]): Secret[] {
  const secrets: Secret[] = extra.map((value) => ({ value, as: FAKE.fullName }));
  const dbPath = join(ROOT, "apps/server/data/autofill.db");
  if (existsSync(dbPath)) {
    try {
      const Database = createRequire(join(ROOT, "apps/server/package.json"))("better-sqlite3");
      const db = new Database(dbPath, { readonly: true });
      const row = db.prepare("select json from profile where id = 1").get() as
        { json: string } | undefined;
      db.close();
      if (row) {
        const p = (JSON.parse(row.json) as { personal: Record<string, string | undefined> })
          .personal;
        const add = (value: string | undefined, as: string) => {
          if (value && value.trim().length >= 3) secrets.push({ value, as });
        };
        add(p.fullName, FAKE.fullName);
        add(p.firstName, FAKE.firstName);
        add(p.lastName, FAKE.lastName);
        add(p.email, FAKE.email);
        add(p.email?.split("@")[0], "jane.example");
        add(p.phone, FAKE.phone);
        const d = p.phone?.replace(/\D/g, "") ?? "";
        if (d.length >= 10) add(d.slice(-10), "5550100199");
        add(p.city, FAKE.city);
        add(p.postalCode, "00000");
        for (const k of ["linkedinUrl", "portfolioUrl", "githubUrl"]) {
          add(p[k], FAKE.url);
          const last = p[k]?.replace(/\/+$/, "").split("/").pop();
          if (last && last.length >= 5) add(last, "jane-example");
        }
      }
    } catch (e) {
      console.warn(
        `! could not read your stored profile (${(e as Error).message}); pass --secret for each identifier`,
      );
    }
  } else {
    console.warn("! no stored profile found; pass --secret for your name, email, phone, city");
  }
  const seen = new Set<string>();
  return secrets.filter((s) =>
    seen.has(s.value.toLowerCase()) ? false : (seen.add(s.value.toLowerCase()), true),
  );
}

interface Doc {
  file: string;
  html: string;
}

/** Inline local CSS, capture saved iframes as frame-N.html, then scrub every document. */
function processDocument(
  htmlPath: string,
  outFile: string,
  secrets: Secret[],
  docs: Doc[],
  reports: ScrubReport[],
  warnings: string[],
  depth = 0,
): string {
  const base = dirname(htmlPath);
  const $ = cheerio.load(readFileSync(htmlPath, "utf8"));

  $("link[rel='stylesheet']").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const local = resolve(base, decodeURIComponent(href.split(/[?#]/)[0]!));
    if (!/^(https?:)?\/\//i.test(href) && existsSync(local) && statSync(local).isFile()) {
      const css = readFileSync(local, "utf8")
        .replace(/@import[^;]+;/gi, "")
        .replace(/url\([^)]*\)/gi, "none");
      $(el).replaceWith(`<style>${css}</style>`);
    }
  });

  $("iframe[src]").each((i, el) => {
    const src = $(el).attr("src") ?? "";
    const local = resolve(base, decodeURIComponent(src.split(/[?#]/)[0]!));
    if (
      !/^(https?:)?\/\//i.test(src) &&
      depth < 3 &&
      existsSync(local) &&
      extname(local).match(/\.html?$/i)
    ) {
      const frameName = `frame-${docs.length + 1}.html`;
      // Reserve the slot first so numbering stays stable under nesting.
      const placeholder: Doc = { file: frameName, html: "" };
      docs.push(placeholder);
      placeholder.html = processDocument(
        local,
        frameName,
        secrets,
        docs,
        reports,
        warnings,
        depth + 1,
      );
      $(el).attr("src", frameName);
    } else {
      warnings.push(
        `iframe #${i + 1} (${src.slice(0, 60)}) was not saved by Chrome, so it is empty in the fixture`,
      );
    }
  });

  const { html, report } = scrubHtml($.html(), { secrets });
  reports.push(report);
  void outFile;
  return html;
}

async function draftExpected(
  fixtureName: string,
  meta: Pick<ExpectedFixture, "category" | "source">,
): Promise<{
  fixture: ExpectedFixture;
  unclaimed: { frame: number; items: Record<string, string>[] }[];
  perFrame: number[];
}> {
  const servers = await startFixtureServers();
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await bundleExtractor();
    await page.goto(`${servers.origin}/${fixtureName}/index.html`, { waitUntil: "load" });
    for (const f of page.frames()) await f.waitForLoadState("load").catch(() => undefined);

    type Rec = {
      label: string;
      type: string;
      required: boolean;
      options?: string[];
      htmlId?: string;
      name?: string;
    };
    const fields: ExpectedField[] = [];
    const unclaimed: { frame: number; items: Record<string, string>[] }[] = [];
    const perFrame: number[] = [];
    let job: { title?: string; company?: string } | undefined;
    for (const [ordinal, frame] of page.frames().entries()) {
      await frame.addScriptTag({ content: bundle });
      const scan = await frame.evaluate(
        (id) =>
          (
            globalThis as unknown as {
              __jobAutofillScan(id: number): {
                fields: Rec[];
                job?: { title?: string; company?: string };
              };
            }
          ).__jobAutofillScan(id),
        ordinal,
      );
      perFrame.push(scan.fields.length);
      if (ordinal === 0) job = scan.job;
      for (const f of scan.fields) {
        fields.push({
          label: f.label,
          type: f.type as ExpectedField["type"],
          ...(ordinal > 0 ? { frame: ordinal } : {}),
          ...(f.required ? { required: true } : {}),
          ...(f.options?.length ? { options: f.options } : {}),
          ...(!f.label && f.htmlId ? { htmlId: f.htmlId } : {}),
          ...(!f.label && !f.htmlId && f.name ? { name: f.name } : {}),
        });
      }
      const miss = await frame.evaluate(() =>
        (
          globalThis as unknown as { __jobAutofillUnclaimed(): Record<string, string>[] }
        ).__jobAutofillUnclaimed(),
      );
      if (miss.length) unclaimed.push({ frame: ordinal, items: miss });
    }
    const fixture: ExpectedFixture = {
      description: `Real saved page (${meta.category}). DRAFT generated by the extractor: review every label against the live page before setting "reviewed": true`,
      origin: "real",
      reviewed: false,
      ...(meta.category ? { category: meta.category } : {}),
      capturedAt: new Date().toISOString().slice(0, 10),
      ...(meta.source ? { source: meta.source } : {}),
      fields,
      absent: [],
      ...(job && (job.title || job.company)
        ? {
            job: {
              ...(job.title ? { title: job.title } : {}),
              ...(job.company ? { company: job.company } : {}),
            },
          }
        : {}),
    };
    return { fixture, unclaimed, perFrame };
  } finally {
    await browser.close();
    await servers.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const input = resolve(args.input);
  if (!existsSync(input)) {
    console.error(`not found: ${input}`);
    process.exit(2);
  }
  const outRoot = args.isPrivate ? PRIVATE_DIR : FIXTURES_DIR;
  const outDir = join(outRoot, args.name);
  const fixtureName = args.isPrivate ? `private/${args.name}` : args.name;
  if (existsSync(outDir) && !args.force) {
    console.error(`${outDir} exists (use --force to replace)`);
    process.exit(2);
  }

  const secrets = loadIdentity(args.secrets);
  console.log(
    `scrubbing with ${secrets.length} known identifier(s) (values are never printed or stored)`,
  );

  const docs: Doc[] = [];
  const reports: ScrubReport[] = [];
  const warnings: string[] = [];
  const main = processDocument(input, "index.html", secrets, docs, reports, warnings);
  const all: Doc[] = [{ file: "index.html", html: main }, ...docs];

  const leaks = [...new Set(reports.flatMap((r) => r.leaks))];
  if (leaks.length) {
    console.error("\nREFUSING to write the fixture: personal data may remain:");
    for (const l of leaks) console.error(`  - ${l}`);
    console.error('Add the missing identifiers with --secret "text" and run again.');
    process.exit(1);
  }
  for (const d of all) {
    const bytes = Buffer.byteLength(d.html);
    if (!args.isPrivate && bytes > MAX_BYTES) {
      console.error(
        `${d.file} is ${(bytes / 1e6).toFixed(1)} MB after scrubbing (limit 2 MB for committed fixtures). Use --private or save a smaller page.`,
      );
      process.exit(1);
    }
  }

  if (existsSync(outDir)) rmSync(outDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  for (const d of all) writeFileSync(join(outDir, d.file), d.html);

  const { fixture, unclaimed, perFrame } = await draftExpected(fixtureName, {
    category: args.category,
    ...(args.source ? { source: args.source } : {}),
  });
  writeFileSync(join(outDir, "expected.json"), `${JSON.stringify(fixture, null, 2)}\n`);

  const sum = (f: (r: ScrubReport) => number) => reports.reduce((n, r) => n + f(r), 0);
  console.log(`\nwrote ${outDir}  (${all.length} document${all.length === 1 ? "" : "s"})`);
  console.log(
    `scrubbed: ${sum((r) => r.scriptsRemoved)} scripts/templates removed, ${sum((r) => r.valuesCleared)} prefilled values cleared, ${sum((r) => r.emailsReplaced)} emails, ${sum((r) => r.phonesReplaced)} phones, ${sum((r) => r.identifiersReplaced)} identifiers replaced`,
  );
  for (const w of warnings) console.log(`! ${w}`);

  console.log(`\nDRAFT fields (${fixture.fields.length}; per frame: ${perFrame.join(", ")}):`);
  fixture.fields.forEach((f, i) =>
    console.log(
      `  ${String(i + 1).padStart(2)}. [${f.type}${f.required ? ", required" : ""}${f.frame ? `, frame ${f.frame}` : ""}] ${f.label || `(no label: ${f.htmlId ?? f.name ?? "?"})`}${f.options ? `  (${f.options.length} options)` : ""}`,
    ),
  );
  if (unclaimed.length) {
    console.log("\nPossible MISSES: visible controls the extractor did NOT turn into fields:");
    for (const u of unclaimed)
      for (const m of u.items)
        console.log(
          `  frame ${u.frame}: <${m.tag}> ${[m.type, m.name, m.id, m.label].filter(Boolean).join(" / ")}`,
        );
  } else {
    console.log("\nNo visible controls were left unclaimed.");
  }
  console.log(`
NEXT: open ${join(outDir, "expected.json")} next to the live page and check each label.
  - wrong or extra field → delete it and put its label in "absent"
  - field the extractor missed (see above) → add it
  - then set "reviewed": true. Until then this fixture is excluded from the accuracy gate.
Run \`pnpm fixtures:status\` for coverage.`);
  void basename;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
