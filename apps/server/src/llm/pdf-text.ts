import { extractText, getDocumentProxy } from "unpdf";

/** Hard ceiling on resume text sent to the LLM (≈4k tokens); keeps the free quota safe. */
export const MAX_RESUME_CHARS = 14_000;

/** Local text extraction so only compact text, never the PDF, goes to the provider. */
export async function extractResumeText(bytes: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_RESUME_CHARS);
}
