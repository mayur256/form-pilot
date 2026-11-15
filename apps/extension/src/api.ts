import {
  AUTH_HEADER,
  AnswerSchema,
  ProfileSchema,
  SettingsSchema,
  type Answer,
  type AnswerInput,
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
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Turns server error payloads into text the panel can show. */
export function describeApiError(err: unknown): string {
  if (!(err instanceof ApiError)) return err instanceof Error ? err.message : "Unknown error";
  switch (err.code) {
    case "cap_exceeded":
      return "Token cap reached. Raise the cap in Settings or wait until tomorrow.";
    case "no_api_key":
      return "The server has no API key configured. Add it to apps/server/.env and restart.";
    case "llm_error":
      return "The model API rejected the request (check the API key and model IDs).";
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
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      throw new ApiError(
        res.status,
        body.error ?? "http_error",
        body.message ?? `Request failed (${res.status})`,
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
  };
}
