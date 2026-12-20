import { describe, expect, it } from "vitest";
import { defaultSettings } from "@job-autofill/shared";
import { createApplication, recordUsage, saveProfile, saveSettings } from "../db/repos";
import { authHeaders, fakeProfile, HOST_HEADER, makeApp } from "../test-helpers";

const host = { host: HOST_HEADER };

describe("dashboard shell (M6, DEF-09)", () => {
  it("serves the static page and script without a token, with a strict CSP", async () => {
    const { app } = await makeApp();
    const page = await app.inject({ method: "GET", url: "/dashboard", headers: host });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.body).toContain("Job Autofill");
    const js = await app.inject({ method: "GET", url: "/dashboard/app.js", headers: host });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toContain("javascript");
    expect(js.body).not.toMatch(/innerHTML/); // values are only ever written as text
  });

  it("still enforces the loopback Host check and keeps every data route behind the token", async () => {
    const { app } = await makeApp();
    const badHost = await app.inject({
      method: "GET",
      url: "/dashboard",
      headers: { host: "evil.example:4317" },
    });
    expect(badHost.statusCode).toBe(403);
    for (const url of ["/stats", "/applications", "/corrections", "/answers", "/settings"]) {
      const res = await app.inject({ method: "GET", url, headers: host });
      expect(res.statusCode, url).toBe(401);
    }
    // Only the two exact shell paths are exempt.
    for (const url of ["/dashboard/../stats", "/dashboard/secret", "/dashboard?x=/stats"]) {
      const res = await app.inject({ method: "GET", url, headers: host });
      if (url === "/dashboard?x=/stats") expect(res.statusCode).toBe(200);
      else expect(res.statusCode, url).not.toBe(200);
    }
  });
});

describe("GET /applications and /stats", () => {
  it("lists applications with token totals and reports usage, cache and corrections", async () => {
    const ctx = await makeApp();
    saveProfile(ctx.db, {
      ...fakeProfile,
      resumeFile: { path: "r.pdf", mime: "application/pdf", sha256: "x" },
    });
    saveSettings(ctx.db, {
      ...defaultSettings({ mapping: "m", writing: "w" }),
      maxTokensPerDay: 5000,
    });
    const id = createApplication(ctx.db, {
      url: "https://careers.acme.test/j/1",
      domain: "careers.acme.test",
      company: "Acme",
      role: "Engineer",
    });
    recordUsage(ctx.db, {
      applicationId: id,
      purpose: "map",
      model: "m",
      tokensIn: 1000,
      tokensOut: 200,
    });
    recordUsage(ctx.db, {
      applicationId: id,
      purpose: "write",
      model: "w",
      tokensIn: 600,
      tokensOut: 150,
    });
    createApplication(ctx.db, { url: "https://b.test/2", domain: "b.test" });

    const apps = (
      await ctx.app.inject({ method: "GET", url: "/applications", headers: authHeaders })
    ).json<
      {
        id: number;
        company: string | null;
        tokensIn: number;
        tokensOut: number;
        estimatedCostUsd: number | null;
      }[]
    >();
    expect(apps.map((a) => a.id)).toEqual([id + 1, id]); // newest first
    expect(apps[1]).toMatchObject({
      company: "Acme",
      tokensIn: 1600,
      tokensOut: 350,
      estimatedCostUsd: null,
    });
    expect(apps[0]).toMatchObject({ tokensIn: 0, tokensOut: 0 });

    const stats = (
      await ctx.app.inject({ method: "GET", url: "/stats", headers: authHeaders })
    ).json<{
      tokensToday: number;
      dailyCap: number;
      byPurpose: { purpose: string; calls: number }[];
      days: { calls: number }[];
      cache: { entries: number };
      corrections: number;
    }>();
    expect(stats).toMatchObject({ tokensToday: 1950, dailyCap: 5000, corrections: 0 });
    expect(stats.byPurpose.map((p) => p.purpose).sort()).toEqual(["map", "write"]);
    expect(stats.days[0]!.calls).toBe(2);
    expect(stats.cache.entries).toBe(0);
  });

  it("estimates cost only when prices are configured", async () => {
    const ctx = await makeApp();
    // makeApp builds its config from defaults; patch the price in place for this app instance.
    ctx.config.pricing.inPerM = 1;
    ctx.config.pricing.outPerM = 2;
    const id = createApplication(ctx.db, { url: "https://a.test/1", domain: "a.test" });
    recordUsage(ctx.db, {
      applicationId: id,
      purpose: "map",
      model: "m",
      tokensIn: 1_000_000,
      tokensOut: 500_000,
    });
    const [a] = (
      await ctx.app.inject({ method: "GET", url: "/applications", headers: authHeaders })
    ).json<{ estimatedCostUsd: number }[]>();
    expect(a!.estimatedCostUsd).toBeCloseTo(2.0, 6);
  });
});
