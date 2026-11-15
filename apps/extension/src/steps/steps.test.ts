// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceStep, findNextButton } from "./advance";
import { createStepWatcher, diffSignatures, isNewStep } from "./watcher";

describe("step change detection", () => {
  it("a new step = some fields gone AND some new; one revealed field is not a step", () => {
    expect(isNewStep(["a", "b"], ["c", "d"], false)).toBe(true);
    expect(isNewStep(["a", "b"], ["a", "b", "c"], false)).toBe(false); // conditional "Other" field
    expect(isNewStep(["a", "b", "c"], ["a", "b"], false)).toBe(false); // one hidden
    expect(isNewStep(["a", "b"], ["a", "b"], true)).toBe(false); // URL change alone
    expect(isNewStep(["a", "b"], ["a", "b", "c"], true)).toBe(true); // URL + new fields
    expect(isNewStep(["a"], ["a", "a"], false)).toBe(false);
    expect(diffSignatures(["a", "a", "b"], ["a", "c"])).toEqual({ added: 1, removed: 2 });
  });
});

describe("step watcher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div id="step"><input id="a"></div>`;
  });
  afterEach(() => vi.useRealTimers());

  const make = (sigs: () => string[], notify = vi.fn()) => {
    const w = createStepWatcher({
      doc: document,
      win: window,
      collect: sigs,
      notify,
      debounceMs: 500,
    });
    return { w, notify };
  };

  it("debounces 500 ms and notifies once when the step changes", async () => {
    let sigs = ["a"];
    const { w, notify } = make(() => sigs);
    w.start(["a"]);
    sigs = ["b", "c"];
    document.getElementById("step")!.innerHTML = `<input id="b">`;
    await vi.advanceTimersByTimeAsync(499);
    expect(notify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(notify).toHaveBeenCalledTimes(1);
    // Same fields, more mutations: baseline moved, so no repeat.
    document.getElementById("step")!.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(600);
    expect(notify).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("collapses a burst of mutations into one evaluation", async () => {
    const collect = vi.fn(() => ["a"]);
    const { w } = make(collect);
    w.start(["a"]);
    for (let i = 0; i < 20; i++) document.body.appendChild(document.createElement("p"));
    await vi.advanceTimersByTimeAsync(700);
    expect(collect).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("ignores our own highlight style changes", async () => {
    const collect = vi.fn(() => ["a"]);
    const { w } = make(collect);
    const input = document.getElementById("a")!;
    input.setAttribute("data-job-autofill-highlight", "green");
    w.start(["a"]);
    input.style.outline = "2px solid green";
    await vi.advanceTimersByTimeAsync(700);
    expect(collect).not.toHaveBeenCalled();
    w.stop();
  });

  it("notices SPA navigation (pushState) together with new fields, and rebase silences it", async () => {
    let sigs = ["a"];
    const { w, notify } = make(() => sigs);
    w.start(["a"]);
    sigs = ["x"];
    window.history.pushState({}, "", "/step-2");
    await vi.advanceTimersByTimeAsync(600);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("/step-2"));

    sigs = ["y"];
    w.rebase(["y"]); // the owner re-scanned this step
    window.history.pushState({}, "", "/step-2?x=1");
    await vi.advanceTimersByTimeAsync(600);
    expect(notify).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("stop() removes the observers and restores history", async () => {
    const original = window.history.pushState;
    const { w, notify } = make(() => ["z"]);
    w.start(["a"]);
    expect(window.history.pushState).not.toBe(original);
    w.stop();
    expect(window.history.pushState).toBe(original);
    document.body.appendChild(document.createElement("p"));
    await vi.advanceTimersByTimeAsync(700);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("advance to next step (never Submit)", () => {
  const mount = (html: string) => {
    document.body.innerHTML = html;
  };
  const opts = (): [Document, boolean] => [document, false];

  it("clicks a type=button Next/Continue and nothing else", () => {
    mount(
      `<button type="button" id="back">Back</button><button type="button" id="next">Save and Continue</button><button type="button" id="sub">Submit application</button>`,
    );
    const clicked: string[] = [];
    for (const id of ["back", "next", "sub"])
      document.getElementById(id)!.addEventListener("click", () => clicked.push(id));
    expect(advanceStep(...opts())).toEqual({ clicked: true, label: "Save and Continue" });
    expect(clicked).toEqual(["next"]);
  });

  it("prefers the automation-id next button; skips disabled ones", () => {
    mount(
      `<button type="button" disabled>Next</button><button type="button" id="a">Continue</button><button type="button" id="b" data-automation-id="bottom-navigation-next-button">Next</button>`,
    );
    expect(findNextButton(...opts())?.id).toBe("b");
  });

  it("refuses a Next that is a submit control (could submit the form)", () => {
    mount(`<form id="f"><button id="n">Next</button></form>`);
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    document.getElementById("f")!.addEventListener("submit", onSubmit);
    expect(advanceStep(...opts())).toEqual({ clicked: false, reason: "refused_submit_like" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("never matches Submit/Apply and reports when there is no Next", () => {
    mount(
      `<button type="button">Submit</button><button type="button">Apply now</button><button type="button">Continue to apply</button>`,
    );
    expect(findNextButton(...opts())).toBeUndefined();
    expect(advanceStep(...opts())).toEqual({ clicked: false, reason: "no_next_button" });
  });
});
