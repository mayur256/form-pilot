import { extractText, getDocumentProxy } from "unpdf";

/** Hard ceiling on resume text sent to the LLM (≈4k tokens); keeps the free quota safe. */
export const MAX_RESUME_CHARS = 14_000;
const MAX_LINKS = 20;

/** Pure: hyperlink targets are invisible in a PDF's text layer, so list them after the text. */
export function withLinks(text: string, urls: string[]): string {
  const unique = [...new Set(urls.filter((u) => /^https?:\/\//i.test(u)))].slice(0, MAX_LINKS);
  if (unique.length === 0) return text;
  return `${text}\n\nHYPERLINKS IN THE DOCUMENT (link text is not shown above):\n${unique.join("\n")}`;
}

/** Local text extraction so only compact text, never the PDF, goes to the provider. */
export async function extractResumeText(bytes: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  const body = text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!body) return "";
  const urls: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const annotations = (await (await pdf.getPage(i)).getAnnotations()) as { url?: string }[];
    for (const a of annotations) if (a.url) urls.push(a.url);
  }
  return withLinks(body.slice(0, MAX_RESUME_CHARS), urls);
}
