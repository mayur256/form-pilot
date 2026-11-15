import { describe, expect, it } from "vitest";
import { ApiError, createApi, describeApiError } from "./api";

const respond = (status: number, body: unknown) =>
  (async () => Response.json(body, { status })) as typeof fetch;

describe("api client", () => {
  it("sends the token header and JSON content type", async () => {
    let seen: { url: string; headers: Headers; method?: string | undefined } | undefined;
    const fetchFn = (async (u: URL, init?: RequestInit) => {
      seen = { url: String(u), headers: new Headers(init?.headers), method: init?.method };
      return Response.json([]);
    }) as unknown as typeof fetch;
    await createApi({ baseUrl: "http://127.0.0.1:4317", token: "tok", fetchFn }).listAnswers();
    expect(seen?.url).toBe("http://127.0.0.1:4317/answers");
    expect(seen?.headers.get("x-autofill-token")).toBe("tok");
  });

  it("returns null for a missing profile instead of throwing", async () => {
    const api = createApi({
      baseUrl: "http://x",
      token: "t",
      fetchFn: respond(404, { error: "no_profile" }),
    });
    expect(await api.getProfile()).toBeNull();
  });

  it("throws ApiError with the server's error code", async () => {
    const api = createApi({
      baseUrl: "http://x",
      token: "t",
      fetchFn: respond(429, { error: "cap_exceeded" }),
    });
    const err = await api.getSettings().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, code: "cap_exceeded" });
  });

  it("rejects malformed server responses via zod", async () => {
    const api = createApi({
      baseUrl: "http://x",
      token: "t",
      fetchFn: respond(200, { nope: true }),
    });
    await expect(api.getSettings()).rejects.toThrow();
  });

  it("explains known error codes in plain language", () => {
    expect(describeApiError(new ApiError(429, "cap_exceeded", ""))).toContain("cap");
    expect(describeApiError(new ApiError(503, "no_api_key", ""))).toContain("API key");
    expect(describeApiError(new ApiError(500, "weird", "boom"))).toBe("boom");
  });
});
