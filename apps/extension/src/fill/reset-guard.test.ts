// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { ElementRegistry } from "../extract";
import type { FillItem } from "../messaging";
import { fillItem } from "./filler";
import { clearResetGuard, noteUserGesture, setRepairDelay } from "./reset-guard";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const item = (fieldId: string, value: string, type = "text"): FillItem =>
  ({ fieldId, type, value, apply: true, overwrite: false, color: "green" }) as FillItem;

function setup() {
  document.body.innerHTML = `<form id="f"><input id="n" name="n"><input id="e" name="e" type="email"></form>`;
  const registry = new ElementRegistry();
  const n = document.getElementById("n") as HTMLInputElement;
  const e = document.getElementById("e") as HTMLInputElement;
  registry.set("n", n, []);
  registry.set("e", e, []);
  return { ctx: { registry, sleep: async () => undefined, typingDelay: 0 }, n, e, form: n.form! };
}

describe("reset guard (late-initialising form plugins call form.reset())", () => {
  beforeEach(() => {
    clearResetGuard();
    setRepairDelay(5);
  });

  it("re-applies filled values after a script resets the form", async () => {
    const { ctx, n, e, form } = setup();
    await fillItem(item("n", "Jane Example"), ctx);
    await fillItem(item("e", "jane@example.test", "email"), ctx);
    form.reset(); // the page's script, no user gesture
    expect(n.value).toBe("");
    await wait(40);
    expect(n.value).toBe("Jane Example");
    expect(e.value).toBe("jane@example.test");
  });

  it("leaves a reset the owner asked for (a click just before) alone", async () => {
    const { ctx, n, form } = setup();
    await fillItem(item("n", "Jane Example"), ctx);
    noteUserGesture();
    form.reset();
    await wait(40);
    expect(n.value).toBe("");
  });

  it("repairs at most twice, so a page that keeps resetting is not fought forever", async () => {
    const { ctx, n, form } = setup();
    await fillItem(item("n", "Jane Example"), ctx);
    for (let i = 0; i < 3; i++) {
      form.reset();
      await wait(30);
    }
    expect(n.value).toBe("");
  });

  it("does not touch fields it never filled", async () => {
    const { ctx, e, form } = setup();
    await fillItem(item("n", "Jane Example"), ctx);
    form.reset();
    await wait(40);
    expect(e.value).toBe("");
  });
});
