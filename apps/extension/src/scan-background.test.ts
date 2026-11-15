import { describe, expect, it } from "vitest";
import { aggregate, classifyInjectionError } from "./scan-background";
import type { FrameScanResponse } from "./messaging";

const field = (id: string, frameId: number) => ({
  id,
  frameId,
  label: id,
  type: "text" as const,
  required: false,
  signature: "s",
});
const res = (
  frameId: number,
  ids: string[],
  extra: Partial<FrameScanResponse> = {},
): FrameScanResponse => ({
  fields: ids.map((i) => field(i, frameId)),
  unreadableShadowHosts: 0,
  blockers: [],
  url: `https://f${frameId}.test/`,
  ...extra,
});
const page = { url: "https://top.test/", title: "Top" };

describe("aggregate", () => {
  it("orders frames top-first, merges fields and takes the job from the top frame", () => {
    const out = aggregate(page, [
      { frameId: 3, res: res(3, ["f3_1"]) },
      {
        frameId: 0,
        res: res(0, ["f0_1", "f0_2"], {
          job: { url: "https://top.test/", title: "Engineer" },
          title: "Engineer at X",
        }),
      },
    ]);
    if (!out.ok) throw new Error("expected ok");
    expect(out.fields.map((f) => f.id)).toEqual(["f0_1", "f0_2", "f3_1"]);
    expect(out.frames.map((f) => [f.frameId, f.fieldCount])).toEqual([
      [0, 2],
      [3, 1],
    ]);
    expect(out.job.title).toBe("Engineer");
    expect(out.page.title).toBe("Engineer at X");
    expect(out.warnings).toEqual([]);
  });
  it("warns about unreachable frames and closed shadow DOM without failing the scan", () => {
    const out = aggregate(page, [
      { frameId: 0, res: res(0, ["f0_1"], { unreadableShadowHosts: 2 }) },
      { frameId: 5, error: "timed out" },
    ]);
    if (!out.ok) throw new Error("expected ok");
    expect(out.fields).toHaveLength(1);
    expect(out.warnings.join("\n")).toMatch(/Frame 5 could not be scanned \(timed out\)/);
    expect(out.warnings.join("\n")).toMatch(/2 element\(s\) in frame 0 .* closed shadow DOM/);
  });
  it("falls back to the tab url when the top frame didn't answer", () => {
    const out = aggregate(page, [{ frameId: 2, res: res(2, ["f2_1"]) }]);
    if (!out.ok) throw new Error("expected ok");
    expect(out.job).toEqual({ url: "https://top.test/" });
  });
});

describe("classifyInjectionError", () => {
  it("distinguishes permission problems from pages Chrome never allows", () => {
    expect(
      classifyInjectionError(
        new Error(
          "Cannot access contents of the page. Extension manifest must request permission to access the respective host.",
        ),
      ).code,
    ).toBe("no_permission");
    expect(classifyInjectionError(new Error("Cannot access a chrome:// URL")).code).toBe(
      "cannot_inject",
    );
    expect(
      classifyInjectionError(new Error("The extensions gallery cannot be scripted.")).code,
    ).toBe("cannot_inject");
    expect(classifyInjectionError(new Error("boom")).code).toBe("failed");
  });
});
