// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ElementRegistry } from "../extract";
import type { FillItem } from "../messaging";
import { fillItem, fillItems, type FillContext } from "./filler";
import { clearHighlights } from "./highlight";

let registry: ElementRegistry;
const ctx = (extra: Partial<FillContext> = {}): FillContext => ({
  registry,
  sleep: async () => {},
  typingDelay: 0,
  ...extra,
});
const item = (o: Partial<FillItem> & Pick<FillItem, "fieldId" | "type" | "value">): FillItem => ({
  frameId: 0,
  apply: true,
  overwrite: false,
  color: "green",
  ...o,
});
const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;

beforeEach(() => {
  document.body.innerHTML = "";
  registry = new ElementRegistry();
});

describe("text fields", () => {
  it("writes via the native setter, fires input/change/blur, and highlights green", async () => {
    document.body.innerHTML = `<input id="a">`;
    const events: string[] = [];
    for (const t of ["input", "change", "blur"]) $("a").addEventListener(t, () => events.push(t));
    registry.set("f0_1", $("a"));
    const r = await fillItem(item({ fieldId: "f0_1", type: "text", value: "Jane" }), ctx());
    expect(r.status).toBe("filled");
    expect($<HTMLInputElement>("a").value).toBe("Jane");
    expect(events).toEqual(["input", "change", "blur"]);
    expect($("a").getAttribute("data-job-autofill-highlight")).toBe("green");
  });

  it("falls back to simulated typing when a framework reverts the first write", async () => {
    document.body.innerHTML = `<input id="a">`;
    const el = $<HTMLInputElement>("a");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    // A controlled input that only accepts real typing events (InputEvent), like a stubborn React field.
    el.addEventListener("input", (e) => {
      if (!(e instanceof InputEvent)) setter.call(el, "");
    });
    registry.set("f0_1", el);
    const r = await fillItem(item({ fieldId: "f0_1", type: "text", value: "Jane Q" }), ctx());
    expect(r.status).toBe("filled");
    expect(el.value).toBe("Jane Q");
  });

  it("reports failure (red) when the page keeps rejecting the value", async () => {
    document.body.innerHTML = `<input id="a">`;
    const el = $<HTMLInputElement>("a");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    el.addEventListener("input", () => setter.call(el, ""));
    registry.set("f0_1", el);
    const r = await fillItem(item({ fieldId: "f0_1", type: "text", value: "x" }), ctx());
    expect(r.status).toBe("failed");
    expect(el.getAttribute("data-job-autofill-highlight")).toBe("red");
  });

  it("never overwrites a non-empty field unless asked", async () => {
    document.body.innerHTML = `<input id="a" value="keep me">`;
    registry.set("f0_1", $("a"));
    const skip = await fillItem(item({ fieldId: "f0_1", type: "text", value: "new" }), ctx());
    expect(skip.status).toBe("skipped_filled");
    expect($<HTMLInputElement>("a").value).toBe("keep me");
    const over = await fillItem(
      item({ fieldId: "f0_1", type: "text", value: "new", overwrite: true }),
      ctx(),
    );
    expect(over.status).toBe("filled");
    expect($<HTMLInputElement>("a").value).toBe("new");
  });

  it("highlight-only items change nothing and a vanished field is not_found", async () => {
    document.body.innerHTML = `<input id="a">`;
    registry.set("f0_1", $("a"));
    const r = await fillItem(
      item({ fieldId: "f0_1", type: "text", value: null, apply: false, color: "red" }),
      ctx(),
    );
    expect(r.status).toBe("highlighted");
    expect($<HTMLInputElement>("a").value).toBe("");
    expect($("a").getAttribute("data-job-autofill-highlight")).toBe("red");
    expect(
      (await fillItem(item({ fieldId: "nope", type: "text", value: "x" }), ctx())).status,
    ).toBe("not_found");
  });

  it("clearHighlights restores the previous inline outline", async () => {
    document.body.innerHTML = `<input id="a" style="outline: 1px dotted blue">`;
    registry.set("f0_1", $("a"));
    await fillItem(item({ fieldId: "f0_1", type: "text", value: "x" }), ctx());
    expect($<HTMLElement>("a").style.outline).toContain("#16a34a");
    clearHighlights();
    const restored = $<HTMLElement>("a").style.outline;
    expect(restored).toContain("dotted");
    expect(restored).not.toContain("#16a34a");
    expect($("a").hasAttribute("data-job-autofill-highlight")).toBe(false);
  });
});

describe("select, radio, checkbox", () => {
  it("selects a native option by text and fires change", async () => {
    document.body.innerHTML = `<select id="s"><option value="">Select…</option><option value="in">India</option><option value="us">United States</option></select>`;
    const onChange = vi.fn();
    $("s").addEventListener("change", onChange);
    registry.set("f0_1", $("s"));
    const r = await fillItem(
      item({
        fieldId: "f0_1",
        type: "select",
        value: "United States",
        options: ["India", "United States"],
      }),
      ctx(),
    );
    expect(r.status).toBe("filled");
    expect($<HTMLSelectElement>("s").value).toBe("us");
    expect(onChange).toHaveBeenCalled();
    const bad = await fillItem(
      item({ fieldId: "f0_1", type: "select", value: "Narnia", overwrite: true }),
      ctx(),
    );
    expect(bad.status).toBe("failed");
  });

  it("clicks the matching radio (real click, handlers fire) and leaves answered groups alone", async () => {
    document.body.innerHTML = `<input type="radio" id="y" name="q"><input type="radio" id="n" name="q">`;
    const clicked: string[] = [];
    for (const id of ["y", "n"]) $(id).addEventListener("click", () => clicked.push(id));
    registry.set("f0_1", $("y"), [$("y"), $("n")]);
    const it1 = item({ fieldId: "f0_1", type: "radio", value: "No", options: ["Yes", "No"] });
    expect((await fillItem(it1, ctx())).status).toBe("filled");
    expect(clicked).toEqual(["n"]);
    expect($<HTMLInputElement>("n").checked).toBe(true);
    const again = await fillItem({ ...it1, value: "Yes" }, ctx());
    expect(again.status).toBe("skipped_filled");
    expect($<HTMLInputElement>("n").checked).toBe(true);
  });

  it("sets a checkbox group to exactly the chosen options", async () => {
    document.body.innerHTML = `<input type="checkbox" id="a"><input type="checkbox" id="b"><input type="checkbox" id="c">`;
    registry.set("f0_1", $("a"), [$("a"), $("b"), $("c")]);
    const r = await fillItem(
      item({
        fieldId: "f0_1",
        type: "checkbox_group",
        value: ["Python", "Go"],
        options: ["Python", "TypeScript", "Go"],
      }),
      ctx(),
    );
    expect(r.status).toBe("filled");
    expect(["a", "b", "c"].map((id) => $<HTMLInputElement>(id).checked)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("ticks a single checkbox", async () => {
    document.body.innerHTML = `<input type="checkbox" id="a">`;
    registry.set("f0_1", $("a"));
    expect(
      (await fillItem(item({ fieldId: "f0_1", type: "checkbox", value: true }), ctx())).status,
    ).toBe("filled");
    expect($<HTMLInputElement>("a").checked).toBe(true);
  });
});

describe("other widgets", () => {
  it("fills contenteditable rich text", async () => {
    document.body.innerHTML = `<div id="r" contenteditable="true"></div>`;
    const el = $<HTMLElement>("r");
    Object.defineProperty(el, "isContentEditable", { value: true });
    registry.set("f0_1", el);
    const r = await fillItem(
      item({ fieldId: "f0_1", type: "richtext", value: "Hello there" }),
      ctx(),
    );
    expect(r.status).toBe("filled");
    expect(el.textContent).toBe("Hello there");
  });

  it("attaches the resume to a file input, and fails clearly without one", async () => {
    document.body.innerHTML = `<input type="file" id="f">`;
    registry.set("f0_1", $("f"));
    const fileItem = item({ fieldId: "f0_1", type: "file", value: true });
    expect((await fillItem(fileItem, ctx())).status).toBe("failed");
    const r = await fillItem(
      fileItem,
      ctx({
        resume: { base64: btoa("%PDF-1.4 test"), name: "Resume.pdf", mime: "application/pdf" },
      }),
    );
    expect(r.status).toBe("filled");
    expect($<HTMLInputElement>("f").files?.[0]?.name).toBe("Resume.pdf");
  });

  it("flags a role=combobox it cannot open as failed (red), never guessing", async () => {
    document.body.innerHTML = `<div id="c" role="combobox"></div>`;
    registry.set("f0_1", $("c"));
    const r = await fillItem(
      item({ fieldId: "f0_1", type: "combobox", value: "X", options: ["X"] }),
      ctx({ combo: { sleep: async () => {}, checkSize: false, openWaitMs: 20, settleMs: 0 } }),
    );
    expect(r.status).toBe("failed");
    expect(r.detail).toMatch(/manually/);
    expect($("c").getAttribute("data-job-autofill-highlight")).toBe("red");
  });
});

describe("rule 1 end to end: filling a whole form never submits", () => {
  it("fills every field type next to Submit/Apply controls without a submit event or click", async () => {
    document.body.innerHTML = `
      <form id="form">
        <input id="name"><input type="checkbox" id="agree">
        <input type="radio" id="r1" name="how"><input type="radio" id="r2" name="how">
        <label for="r2">Apply via referral</label>
        <button id="submit">Submit application</button><button id="apply" type="button">Apply now</button>
        <input type="submit" value="Send application" id="send">
      </form>`;
    const submit = vi.fn((e: Event) => e.preventDefault());
    $("form").addEventListener("submit", submit);
    const clicks = vi.fn();
    for (const id of ["submit", "apply", "send"]) $(id).addEventListener("click", clicks);
    registry.set("f0_1", $("name"));
    registry.set("f0_2", $("agree"));
    registry.set("f0_3", $("r1"), [$("r1"), $("r2")]);
    const results = await fillItems(
      [
        item({ fieldId: "f0_1", type: "text", value: "Jane" }),
        item({ fieldId: "f0_2", type: "checkbox", value: true }),
        item({
          fieldId: "f0_3",
          type: "radio",
          value: "Apply via referral",
          options: ["Direct", "Apply via referral"],
        }),
      ],
      ctx(),
    );
    expect(results.map((r) => r.status)).toEqual(["filled", "filled", "failed"]); // the "Apply…" radio is refused
    expect($<HTMLInputElement>("r2").checked).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();
  });

  it("pauses between real writes (jitter) but not for skipped or highlight-only items", async () => {
    document.body.innerHTML = `<input id="a"><input id="b" value="x"><input id="c">`;
    registry.set("f0_1", $("a"));
    registry.set("f0_2", $("b"));
    registry.set("f0_3", $("c"));
    const sleeps: number[] = [];
    await fillItems(
      [
        item({ fieldId: "f0_1", type: "text", value: "1" }),
        item({ fieldId: "f0_2", type: "text", value: "2" }),
        item({ fieldId: "f0_3", type: "text", value: null, apply: false }),
      ],
      ctx({ sleep: async (ms) => void sleeps.push(ms), jitter: () => 100 }),
    );
    expect(sleeps).toEqual([100]);
  });
});

describe("ARIA radio / checkbox widgets and custom dropdowns", () => {
  it("clicks role=radio members and verifies aria-checked", async () => {
    document.body.innerHTML = `<div role="radiogroup"><div id="y" role="radio" aria-checked="false" tabindex="0">Yes</div><div id="n" role="radio" aria-checked="false" tabindex="0">No</div></div>`;
    for (const id of ["y", "n"]) {
      $(id).addEventListener("click", () => {
        $("y").setAttribute("aria-checked", String(id === "y"));
        $("n").setAttribute("aria-checked", String(id === "n"));
      });
    }
    registry.set("f0_1", $("y"), [$("y"), $("n")]);
    const r = await fillItem(
      item({ fieldId: "f0_1", type: "radio", value: "No", options: ["Yes", "No"] }),
      ctx(),
    );
    expect(r.status).toBe("filled");
    expect($("n").getAttribute("aria-checked")).toBe("true");
  });

  it("ticks a role=checkbox", async () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="false" tabindex="0"></div>`;
    $("c").addEventListener("click", () => $("c").setAttribute("aria-checked", "true"));
    registry.set("f0_1", $("c"));
    expect(
      (await fillItem(item({ fieldId: "f0_1", type: "checkbox", value: true }), ctx())).status,
    ).toBe("filled");
  });

  it("drives a custom dropdown through the combobox driver and reports a clear failure otherwise", async () => {
    document.body.innerHTML = `<button id="t" type="button" aria-haspopup="listbox">Select</button>`;
    const t = $<HTMLButtonElement>("t");
    let menu: HTMLElement | undefined;
    t.addEventListener("click", () => {
      menu?.remove();
      menu = document.createElement("ul");
      menu.setAttribute("role", "listbox");
      for (const o of ["Mobile", "Home"]) {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = o;
        li.addEventListener("click", () => {
          t.textContent = o;
          menu?.remove();
        });
        menu.appendChild(li);
      }
      document.body.appendChild(menu);
    });
    registry.set("f0_1", t);
    const combo = { sleep: async () => {}, checkSize: false, openWaitMs: 50, settleMs: 0 };
    const ok = await fillItem(
      item({ fieldId: "f0_1", type: "combobox", value: "home" }),
      ctx({ combo }),
    );
    expect(ok).toMatchObject({ status: "filled" });
    expect(t.textContent).toBe("Home");
    const bad = await fillItem(
      item({ fieldId: "f0_1", type: "combobox", value: "Narnia", overwrite: true }),
      ctx({ combo }),
    );
    expect(bad.status).toBe("failed");
    expect(bad.detail).toMatch(/manually/);
    expect(t.textContent).toBe("Home");
  });
});
