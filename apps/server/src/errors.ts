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
    super("ANTHROPIC_API_KEY is not set in apps/server/.env");
    this.name = "MissingApiKeyError";
  }
}

export class LlmValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmValidationError";
  }
}
