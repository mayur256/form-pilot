import { build } from "esbuild";
import { join } from "node:path";

/** Bundles the real extractor + JD scraper into one script that can be injected into any frame. */
export async function bundleExtractor(): Promise<string> {
  const out = await build({
    entryPoints: [join(import.meta.dirname, "page-entry.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    write: false,
    logLevel: "silent",
  });
  return out.outputFiles[0]!.text;
}
