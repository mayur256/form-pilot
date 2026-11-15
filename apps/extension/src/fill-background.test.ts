import { afterEach, describe, expect, it, vi } from "vitest";
import { groupByFrame, runFill } from "./fill-background";
import type { FillItem } from "./messaging";

const item = (fieldId: string, frameId: number): FillItem => ({
  fieldId,
  frameId,
  type: "text",
  value: "v",
  apply: true,
  overwrite: false,
});

afterEach(() => vi.unstubAllGlobals());

function stubChrome(
  send: (
    tabId: number,
    msg: { type: string; items?: FillItem[] },
    o: { frameId: number },
  ) => Promise<unknown>,
) {
  vi.stubGlobal("chrome", {
    tabs: {
      query: async () => [{ id: 7, url: "https://x.test/", title: "t" }],
      get: async () => ({ id: 7 }),
      sendMessage: send,
    },
    scripting: { executeScript: async () => [{ frameId: 0 }, { frameId: 4 }] },
  });
}

describe("fill routing", () => {
  it("groups by frame and preserves order inside each frame", () => {
    const g = groupByFrame([item("a", 0), item("b", 4), item("c", 0)]);
    expect([...g.keys()]).toEqual([0, 4]);
    expect(g.get(0)?.map((i) => i.fieldId)).toEqual(["a", "c"]);
  });

  it("sends each frame only its own items and merges results", async () => {
    const seen: Record<number, string[]> = {};
    stubChrome(async (_t, msg, { frameId }) => {
      seen[frameId] = (msg.items ?? []).map((i) => i.fieldId);
      return { results: (msg.items ?? []).map((i) => ({ fieldId: i.fieldId, status: "filled" })) };
    });
    const out = await runFill({ type: "fill", items: [item("a", 0), item("b", 4), item("c", 0)] });
    expect(seen).toEqual({ 0: ["a", "c"], 4: ["b"] });
    if (!out.ok) throw new Error("expected ok");
    expect(out.results.map((r) => r.fieldId).sort()).toEqual(["a", "b", "c"]);
  });

  it("marks only the unreachable frame's fields failed", async () => {
    stubChrome(async (_t, msg, { frameId }) => {
      if (frameId === 4) throw new Error("Receiving end does not exist");
      return { results: (msg.items ?? []).map((i) => ({ fieldId: i.fieldId, status: "filled" })) };
    });
    const out = await runFill({ type: "fill", items: [item("a", 0), item("b", 4)] });
    if (!out.ok) throw new Error("expected ok");
    const byId = Object.fromEntries(out.results.map((r) => [r.fieldId, r]));
    expect(byId.a?.status).toBe("filled");
    expect(byId.b).toMatchObject({ status: "failed" });
    expect(byId.b?.detail).toMatch(/re-scan/);
  });
});
