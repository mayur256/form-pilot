// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ForbiddenClickError, isForbiddenClickTarget, safeClick } from "./guard";

function mount(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe("no-submit guard (rule 1)", () => {
  it("refuses submit-type controls whatever their text", () => {
    mount(`<form><button id="a">Next</button><button id="b" type="button">Continue</button>
      <input id="c" type="submit" value="Go"><input id="d" type="image" alt="x">
      <button id="e" type="reset">Clear</button></form>`);
    expect(isForbiddenClickTarget(document.getElementById("a")!)).toBe(true); // default type=submit
    expect(isForbiddenClickTarget(document.getElementById("b")!)).toBe(false);
    for (const id of ["c", "d", "e"])
      expect(isForbiddenClickTarget(document.getElementById(id)!)).toBe(true);
  });

  it.each([
    ["Submit application", true],
    ["Apply now", true],
    ["Send Application", true],
    ["SUBMIT", true],
    ["Next step", false],
    ["Yes", false],
  ])("button text %j → forbidden=%s", (text, want) => {
    mount(`<button type="button" id="b">${text}</button>`);
    expect(isForbiddenClickTarget(document.getElementById("b")!)).toBe(want);
  });

  it("checks aria-label and an input's own label, not the group question", () => {
    mount(`<button type="button" id="a" aria-label="Apply">→</button>
      <fieldset><legend>Are you applying from India?</legend>
      <label><input type="radio" id="y" name="q"> Yes</label>
      <label><input type="radio" id="z" name="q"> Apply via referral</label></fieldset>`);
    expect(isForbiddenClickTarget(document.getElementById("a")!)).toBe(true);
    expect(isForbiddenClickTarget(document.getElementById("y")!)).toBe(false);
    expect(isForbiddenClickTarget(document.getElementById("z")!)).toBe(true);
  });

  it("safeClick throws and does not click a forbidden target; clicks a safe one", () => {
    mount(`<form id="f"><button id="s">Submit</button><input type="checkbox" id="c"></form>`);
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    document.getElementById("f")!.addEventListener("submit", onSubmit);
    const onClick = vi.fn();
    document.getElementById("s")!.addEventListener("click", onClick);
    expect(() => safeClick(document.getElementById("s")!)).toThrow(ForbiddenClickError);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    safeClick(document.getElementById("c")!);
    expect((document.getElementById("c") as HTMLInputElement).checked).toBe(true);
  });
});
