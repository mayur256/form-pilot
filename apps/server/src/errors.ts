/** Typed errors the routes map to stable HTTP responses the panel can surface. */
export class CapExceededError extends Error {
  constructor(
    readonly scope: "application" | "day",
    readonly used: number,
    readonly cap: number,
  ) {
    super(`Token cap exceeded for ${scope}: used ${used} of ${cap}`);
    this.name = "CapExceededError";
  }
}

export class MissingApiKeyError extends Error {
  constructor() {
    super("GROQ_API_KEY is not set in apps/server/.env");
    this.name = "MissingApiKeyError";
  }
}

export class LlmValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmValidationError";
  }
}

/** Non-2xx from the LLM provider. Carries no response body (it may echo prompt content). */
export class LlmHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number,
    /** Provider's short machine code (e.g. "model_not_found"); never free text. */
    readonly providerCode?: string,
  ) {
    super(`LLM provider returned HTTP ${status}`);
    this.name = "LlmHttpError";
  }
}
