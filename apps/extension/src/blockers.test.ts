// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { detectBlockers } from "./blockers";

const detect = (html: string) => {
  document.body.innerHTML = html;
  return detectBlockers(document, { checkSize: false });
};
beforeEach(() => {
  document.body.innerHTML = "";
});

describe("blocker detection (rule 7)", () => {
  it("finds visible CAPTCHAs of every common kind", () => {
    expect(detect(`<div class="g-recaptcha" data-sitekey="x"></div>`)).toEqual(["captcha"]);
    expect(detect(`<iframe src="https://www.google.com/recaptcha/api2/bframe"></iframe>`)).toEqual([
      "captcha",
    ]);
    expect(detect(`<iframe src="https://newassets.hcaptcha.com/captcha/v1/x"></iframe>`)).toEqual([
      "captcha",
    ]);
    expect(detect(`<div class="cf-turnstile"></div>`)).toEqual(["captcha"]);
    expect(detect(`<div id="captcha-box">Type the letters</div>`)).toEqual(["captcha"]);
  });

  it("ignores passive/invisible reCAPTCHA plumbing and hidden elements", () => {
    expect(
      detect(
        `<div class="grecaptcha-badge"><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe></div>`,
      ),
    ).toEqual([]);
    expect(detect(`<textarea id="g-recaptcha-response" style="display:none"></textarea>`)).toEqual(
      [],
    );
    expect(detect(`<input type="hidden" id="captcha_token" value="x">`)).toEqual([]);
    expect(detect(`<div class="g-recaptcha" style="display:none"></div>`)).toEqual([]);
  });

  it("one visible password field is a login; two (or a confirm/new-password field) is account creation", () => {
    expect(detect(`<label>Password <input type="password" name="pw"></label>`)).toEqual(["login"]);
    expect(detect(`<input type="password" name="a"><input type="password" name="b">`)).toEqual([
      "account_creation",
    ]);
    expect(
      detect(`<label for="p">Verify new password</label><input id="p" type="password">`),
    ).toEqual(["account_creation"]);
    expect(detect(`<input type="password" autocomplete="new-password" name="pw">`)).toEqual([
      "account_creation",
    ]);
    expect(detect(`<input type="password" aria-label="Create a password">`)).toEqual([
      "account_creation",
    ]);
    expect(detect(`<input type="password" aria-label="Password">`)).toEqual(["login"]);
  });

  it("ignores hidden, disabled and read-only password inputs", () => {
    expect(detect(`<input type="password" style="display:none">`)).toEqual([]);
    expect(detect(`<input type="password" disabled>`)).toEqual([]);
    expect(detect(`<input type="password" readonly>`)).toEqual([]);
  });

  it("reports captcha together with login", () => {
    expect(detect(`<input type="password"><div class="g-recaptcha"></div>`).sort()).toEqual([
      "captcha",
      "login",
    ]);
  });

  it("plain application forms have no blockers", () => {
    expect(
      detect(
        `<form><label>Name <input></label><label>Email <input type="email"></label><select><option>x</option></select></form>`,
      ),
    ).toEqual([]);
  });
});
