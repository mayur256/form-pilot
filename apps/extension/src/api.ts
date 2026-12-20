import {
  AUTH_HEADER,
  AnswerSchema,
  ProfileSchema,
  SettingsSchema,
  MapResponseSchema,
  WriteResponseSchema,
  CorrectionResponseSchema,
  type Answer,
  type AnswerInput,
  type MapRequest,
  type MapResponse,
  type WriteRequest,
  type WriteResponse,
  type CorrectionRequest,
  type CorrectionResponse,
  type Suggestion,
  type Profile,
  type ProfileContent,
  type Settings,
} from "@job-autofill/shared";
import { z } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra fields from the server's error body (cap scope, retry hint…). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Turns server error payloads into text the panel can show. */
export function describeApiError(err: unknown): string {
  if (!(err instanceof ApiError)) return err instanceof Error ? err.message : "Unknown error";
  switch (err.code) {
    case "cap_exceeded": {
      const { scope, used, cap } = err.details;
      const where = scope === "application" ? "for this application" : "for today";
      return `Token cap reached ${where}${typeof used === "number" && typeof cap === "number" ? ` (${used} of ${cap})` : ""}. Raise the cap in Settings or wait.`;
    }
    case "provider_rate_limited": {
      const s = err.details.retryAfterSeconds;
      return `The model provider's rate limit was hit. ${typeof s === "number" ? `Try again in ${s}s.` : "Try again shortly."} Nothing was retried automatically to save quota.`;
    }
    case "no_profile":
      return "Upload and parse your resume in the Profile tab first.";
    case "no_api_key":
      return "The server has no API key configured. Add it to apps/server/.env and restart.";
    case "llm_error": {
      const c = err.details.providerCode;
      return `The model API rejected the request${typeof c === "string" ? ` (${c})` : ""}. Check the API key and the model IDs in apps/server/.env.`;
    }
    case "llm_invalid_output":
      return "The model returned data that failed validation twice. Try again.";
    case "not_a_pdf":
      return "That file is not a PDF.";
    case "no_resume":
      return "Upload a resume first.";
    case "duplicate_key":
      return "An answer with that key already exists.";
    case "unauthorized":
      return "Token rejected by server.";
    default:
      return err.message || `Request failed (${err.status})`;
  }
}

export interface Api {
  getSettings(): Promise<Settings>;
  putSettings(s: Settings): Promise<Settings>;
  getProfile(): Promise<Profile | null>;
  putProfile(p: ProfileContent): Promise<Profile>;
  parseResume(file: File): Promise<Profile>;
  listAnswers(): Promise<Answer[]>;
  createAnswer(a: AnswerInput): Promise<Answer>;
  updateAnswer(id: string, a: AnswerInput): Promise<Answer>;
  deleteAnswer(id: string): Promise<void>;
  map(req: MapRequest): Promise<MapResponse>;
  /** Regenerate one free-text answer (M5-05). */
  write(req: WriteRequest): Promise<WriteResponse>;
  /** Report an owner edit; may return a suggestion to accept (M5-01/03). */
  correct(req: CorrectionRequest): Promise<CorrectionResponse>;
  acceptSuggestion(s: Suggestion): Promise<Answer>;
  /** Resume bytes for file inputs, base64 so they can cross extension messaging. */
  getResume(): Promise<{ base64: string; name: string; mime: string } | null>;
}

export function createApi(opts: { baseUrl: string; token: string; fetchFn?: typeof fetch }): Api {
  const doFetch = opts.fetchFn ?? fetch;

  async function call(
    path: string,
    init: RequestInit = {},
    allow404 = false,
  ): Promise<Response | null> {
    const headers = new Headers(init.headers);
    headers.set(AUTH_HEADER, opts.token);
    if (typeof init.body === "string") headers.set("Content-Type", "application/json");
    const res = await doFetch(new URL(path, opts.baseUrl), { ...init, headers });
    if (allow404 && res.status === 404) return null;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof body.error === "string" ? body.error : "http_error",
        typeof body.message === "string" ? body.message : `Request failed (${res.status})`,
        body,
      );
    }
    return res;
  }
  const json = async <T>(schema: z.ZodType<T>, path: string, init?: RequestInit) =>
    schema.parse(await (await call(path, init))!.json());
  const send = (method: string, body: unknown): RequestInit => ({
    method,
    body: JSON.stringify(body),
  });

  return {
    getSettings: () => json(SettingsSchema, "/settings"),
    putSettings: (s) => json(SettingsSchema, "/settings", send("PUT", s)),
    async getProfile() {
      const res = await call("/profile", {}, true);
      return res ? ProfileSchema.parse(await res.json()) : null;
    },
    putProfile: (p) => json(ProfileSchema, "/profile", send("PUT", p)),
    parseResume(file) {
      const form = new FormData();
      form.append("file", file);
      return json(ProfileSchema, "/profile/parse", { method: "POST", body: form });
    },
    listAnswers: () => json(z.array(AnswerSchema), "/answers"),
    createAnswer: (a) => json(AnswerSchema, "/answers", send("POST", a)),
    updateAnswer: (id, a) => json(AnswerSchema, `/answers/${id}`, send("PUT", a)),
    async deleteAnswer(id) {
      await call(`/answers/${id}`, { method: "DELETE" });
    },
    map: (req) => json(MapResponseSchema, "/map", send("POST", req)),
    write: (req) => json(WriteResponseSchema, "/write", send("POST", req)),
    correct: (req) => json(CorrectionResponseSchema, "/corrections", send("POST", req)),
    acceptSuggestion: (s) => json(AnswerSchema, "/suggestions/accept", send("POST", s)),
    async getResume() {
      const res = await call("/profile/resume", {}, true);
      if (!res) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return {
        base64: btoa(bin),
        name: "Resume.pdf",
        mime: res.headers.get("content-type") ?? "application/pdf",
      };
    },
  };
}
