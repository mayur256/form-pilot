import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AnswerSchema,
  ProfileSchema,
  SEED_ANSWER_KEYS,
  defaultSettings,
} from "@job-autofill/shared";
import { loadConfig } from "../config";
import { openDb } from "../db/client";
import { saveProfile } from "../db/repos";
import {
  authHeaders,
  fakeProfile,
  fakeResumePdf,
  makeApp,
  multipartPdf,
  stubLlm,
  tempDataDir,
} from "../test-helpers";

const json = { ...authHeaders, "content-type": "application/json" };

async function parseResume(app: Awaited<ReturnType<typeof makeApp>>["app"]) {
  const { payload, headers } = multipartPdf(fakeResumePdf);
  return app.inject({ method: "POST", url: "/profile/parse", payload, headers });
}

describe("profile", () => {
  it("re-uploading the same resume costs no LLM call unless forced", async () => {
    let calls = 0;
    const llm = {
      async callTool<T>() {
        calls++;
        return { data: fakeProfile as unknown as T, tokensIn: 1, tokensOut: 1 };
      },
    };
    const { app } = await makeApp({ llm });
    expect((await parseResume(app)).statusCode).toBe(200);
    expect((await parseResume(app)).statusCode).toBe(200);
    expect(calls).toBe(1);
    const { payload, headers } = multipartPdf(fakeResumePdf);
    await app.inject({ method: "POST", url: "/profile/parse?force=1", payload, headers });
    expect(calls).toBe(2);
  });

  it("404s before any resume and refuses edits without one", async () => {
    const { app } = await makeApp();
    expect((await app.inject({ url: "/profile", headers: authHeaders })).statusCode).toBe(404);
    const put = await app.inject({
      method: "PUT",
      url: "/profile",
      headers: json,
      payload: fakeProfile,
    });
    expect(put.statusCode).toBe(409);
  });

  it("parse → edit → read round-trips through SQLite and survives a restart", async () => {
    const dataDir = tempDataDir();
    const first = await makeApp({ dataDir });

    const parsed = await parseResume(first.app);
    expect(parsed.statusCode).toBe(200);
    const profile = ProfileSchema.parse(parsed.json());
    expect(profile.personal.email).toBe(fakeProfile.personal.email);
    expect(profile.resumeFile.mime).toBe("application/pdf");

    const edited = {
      ...fakeProfile,
      summary: "Edited by the owner.",
      skills: [{ name: "Rust", years: 2 }],
    };
    const put = await first.app.inject({
      method: "PUT",
      url: "/profile",
      headers: json,
      payload: edited,
    });
    expect(put.statusCode).toBe(200);
    await first.app.close();
    first.db.$client.close();

    // "Restart": fresh DB handle and app over the same data dir.
    const second = await makeApp({ dataDir });
    const got = await second.app.inject({ url: "/profile", headers: authHeaders });
    expect(got.statusCode).toBe(200);
    expect(got.json()).toEqual({ ...edited, resumeFile: profile.resumeFile });
  });

  it("stores the resume and serves identical bytes", async () => {
    const { app } = await makeApp();
    await parseResume(app);
    const res = await app.inject({ url: "/profile/resume", headers: authHeaders });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(Buffer.compare(res.rawPayload, fakeResumePdf)).toBe(0);
  });

  it("rejects non-PDF uploads without calling the LLM", async () => {
    let called = false;
    const llm = {
      async callTool<T>() {
        called = true;
        return { data: fakeProfile as unknown as T, tokensIn: 0, tokensOut: 0 };
      },
    };
    const { app } = await makeApp({ llm });
    const { payload, headers } = multipartPdf(
      Buffer.from("not a pdf at all"),
      "resume.pdf",
      "text/plain",
    );
    const res = await app.inject({ method: "POST", url: "/profile/parse", payload, headers });
    expect(res.statusCode).toBe(415);
    expect(called).toBe(false);
  });

  it("ignores a client-supplied resumeFile (cannot repoint to arbitrary files)", async () => {
    const { app } = await makeApp();
    await parseResume(app);
    const evil = {
      ...fakeProfile,
      resumeFile: { path: "../../../../etc/passwd", mime: "text/plain", sha256: "x" },
    };
    const put = await app.inject({ method: "PUT", url: "/profile", headers: json, payload: evil });
    expect(put.statusCode).toBe(200);
    expect(put.json().resumeFile.path).not.toContain("passwd");
    const res = await app.inject({ url: "/profile/resume", headers: authHeaders });
    expect(Buffer.compare(res.rawPayload, fakeResumePdf)).toBe(0);
  });

  it("refuses to serve a stored path that escapes the resume dir", async () => {
    const { app, db, dataDir } = await makeApp();
    writeFileSync(join(dataDir, "secret.txt"), "secret");
    mkdirSync(join(dataDir, "resume"), { recursive: true });
    saveProfile(db, {
      ...fakeProfile,
      resumeFile: { path: "../secret.txt", mime: "text/plain", sha256: "x" },
    });
    const res = await app.inject({ url: "/profile/resume", headers: authHeaders });
    expect(res.statusCode).toBe(404);
  });

  it("validates PUT bodies", async () => {
    const { app } = await makeApp();
    await parseResume(app);
    const bad = {
      ...fakeProfile,
      experience: [{ ...fakeProfile.experience[0], startDate: "March 2021" }],
    };
    const res = await app.inject({ method: "PUT", url: "/profile", headers: json, payload: bad });
    expect(res.statusCode).toBe(400);
  });
});

describe("settings", () => {
  it("returns defaults built from configured model ids", async () => {
    const { app, config } = await makeApp();
    const res = await app.inject({ url: "/settings", headers: authHeaders });
    expect(res.json()).toEqual(defaultSettings(config.models));
  });

  it("persists updates across a restart and rejects invalid ones", async () => {
    const dataDir = tempDataDir();
    const first = await makeApp({ dataDir });
    const next = {
      ...defaultSettings(first.config.models),
      confidenceThreshold: 0.85,
      dryRun: true,
    };
    expect(
      (await first.app.inject({ method: "PUT", url: "/settings", headers: json, payload: next }))
        .statusCode,
    ).toBe(200);
    const bad = { ...next, confidenceThreshold: 7 };
    expect(
      (await first.app.inject({ method: "PUT", url: "/settings", headers: json, payload: bad }))
        .statusCode,
    ).toBe(400);
    await first.app.close();
    first.db.$client.close();

    const second = await makeApp({ dataDir });
    const got = await second.app.inject({ url: "/settings", headers: authHeaders });
    expect(got.json()).toEqual(next);
  });

  it("fills fields added after a row was written from defaults", async () => {
    const { app, db, config } = await makeApp();
    const { maxTokensPerDay: _drop, ...older } = defaultSettings(config.models);
    db.$client
      .prepare("insert into settings (id, json, updated_at) values (1, ?, ?)")
      .run(JSON.stringify({ ...older, dryRun: true }), new Date().toISOString());
    const got = (await app.inject({ url: "/settings", headers: authHeaders })).json();
    expect(got.dryRun).toBe(true);
    expect(got.maxTokensPerDay).toBe(defaultSettings(config.models).maxTokensPerDay);
  });
});

describe("answers", () => {
  it("seeds the SPEC keys once with empty values and does not duplicate on restart", async () => {
    const dataDir = tempDataDir();
    const first = await makeApp({ dataDir });
    const list = (
      await first.app.inject({ url: "/answers", headers: authHeaders })
    ).json() as unknown[];
    const answers = list.map((a) => AnswerSchema.parse(a));
    expect(answers.map((a) => a.key).sort()).toEqual([...SEED_ANSWER_KEYS].sort());
    expect(answers.every((a) => a.value === "")).toBe(true);
    await first.app.close();
    first.db.$client.close();

    const second = await makeApp({ dataDir });
    const again = (
      await second.app.inject({ url: "/answers", headers: authHeaders })
    ).json() as unknown[];
    expect(again).toHaveLength(SEED_ANSWER_KEYS.length);
  });

  it("supports create, update, delete with duplicate and validation checks", async () => {
    const { app } = await makeApp();
    const body = {
      key: "visa_type",
      question: "Which visa do you hold?",
      aliases: ["Visa status"],
      value: "H1B",
      kind: "fact",
    };

    const created = await app.inject({
      method: "POST",
      url: "/answers",
      headers: json,
      payload: body,
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;

    expect(
      (await app.inject({ method: "POST", url: "/answers", headers: json, payload: body }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/answers",
          headers: json,
          payload: { ...body, key: "Bad Key" },
        })
      ).statusCode,
    ).toBe(400);

    const updated = await app.inject({
      method: "PUT",
      url: `/answers/${id}`,
      headers: json,
      payload: { ...body, value: "Citizen" },
    });
    expect(updated.json().value).toBe("Citizen");
    const clash = await app.inject({
      method: "PUT",
      url: `/answers/${id}`,
      headers: json,
      payload: { ...body, key: "notice_period" },
    });
    expect(clash.statusCode).toBe(409);
    expect(
      (await app.inject({ method: "PUT", url: "/answers/nope", headers: json, payload: body }))
        .statusCode,
    ).toBe(404);

    expect(
      (await app.inject({ method: "DELETE", url: `/answers/${id}`, headers: authHeaders }))
        .statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "DELETE", url: `/answers/${id}`, headers: authHeaders }))
        .statusCode,
    ).toBe(404);
  });

  it("does not reseed seed keys the owner deleted", async () => {
    const dataDir = tempDataDir();
    const first = await makeApp({ dataDir });
    const list = (await first.app.inject({ url: "/answers", headers: authHeaders })).json() as {
      id: string;
    }[];
    await first.app.inject({
      method: "DELETE",
      url: `/answers/${list[0]!.id}`,
      headers: authHeaders,
    });
    await first.app.close();
    first.db.$client.close();
    const second = await makeApp({ dataDir });
    const again = (
      await second.app.inject({ url: "/answers", headers: authHeaders })
    ).json() as unknown[];
    expect(again).toHaveLength(SEED_ANSWER_KEYS.length - 1);
  });
});

describe("misc", () => {
  it("opens an in-memory db and an on-disk db with the same schema", () => {
    const mem = openDb(":memory:");
    const disk = openDb(tempDataDir());
    const tables = (d: typeof mem) =>
      (
        d.$client
          .prepare(
            "select name from sqlite_master where type='table' and name not like '%drizzle%' and name not like 'sqlite_%' order by name",
          )
          .all() as { name: string }[]
      ).map((r) => r.name);
    expect(tables(mem)).toEqual(tables(disk));
    expect(tables(mem)).toEqual([
      "answers",
      "applications",
      "corrections",
      "llm_usage",
      "mapping_cache",
      "profile",
      "settings",
    ]);
  });

  it("defaults the stub llm helper config", () => {
    expect(loadConfig({}).models.mapping.length).toBeGreaterThan(0);
    expect(stubLlm()).toBeDefined();
  });
});
