import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProfileSchema, defaultSettings, type FieldRecord } from "@job-autofill/shared";
import type { LlmClient } from "../llm/client";
import { consentDecision, isAgreement, isCommsOptIn } from "./consent";
import { buildFillPlan } from "./pipeline";

const profile = ProfileSchema.parse({
  ...JSON.parse(
    readFileSync(join(__dirname, "../../../../tests/fixtures/profile.fake.json"), "utf8"),
  ),
  resumeFile: { path: "resume/x.pdf", mime: "application/pdf", sha256: "x" },
});

let n = 0;
const box = (label: string, o: Partial<FieldRecord> = {}): FieldRecord => ({
  id: `f0_${++n}`,
  frameId: 0,
  type: "checkbox",
  label,
  required: false,
  signature: `s${n}`,
  ...o,
});

describe("optional communications opt-ins (never auto-ticked)", () => {
  it.each([
    "Notification",
    "I consent to receiving new job posting notifications I signed up for.",
    "I consent to Capgemini Group sharing communications about recruitment events and webinars with me by email.",
    "Subscribe to our newsletter",
    "Send me marketing emails",
    "Receive job alerts",
    "I agree to be contacted via WhatsApp",
    "Opt in to SMS updates",
  ])("recognises %j", (label) => {
    expect(isCommsOptIn(box(label))).toBe(true);
    expect(consentDecision(box(label))).toMatchObject({ value: null, source: "unknown" });
  });

  it.each([
    "I agree to the Terms and Conditions",
    "I certify that the information provided is true and accurate",
    "I consent to the processing of my data for this application",
    "I agree to a background check",
    "I have read the Privacy Notice",
  ])("leaves the agreement %j for the owner", (label) => {
    expect(isAgreement(box(label))).toBe(true);
    expect(isCommsOptIn(box(label))).toBe(false);
    expect(consentDecision(box(label))).toMatchObject({
      value: null,
      note: expect.stringMatching(/for you to tick/),
    });
  });

  it.each(["Remember me", "I am authorized to work in the US", "I have a driver's licence"])(
    "does not touch the ordinary checkbox %j",
    (label) => {
      expect(consentDecision(box(label))).toBeUndefined();
    },
  );

  it("only applies to checkboxes", () => {
    expect(isCommsOptIn(box("Newsletter", { type: "text" }))).toBe(false);
    expect(isAgreement(box("Terms and conditions", { type: "radio" }))).toBe(false);
    expect(isCommsOptIn(box("Newsletter", { type: "radio" }))).toBe(false);
  });

  it("is decided before the LLM: no call is made, and nothing could tick it", async () => {
    let calls = 0;
    const llm: LlmClient = {
      async callTool<T>() {
        calls++;
        return { data: { decisions: [] } as unknown as T, tokensIn: 0, tokensOut: 0 };
      },
    };
    const optional = box("Notification");
    const required = box("Send me marketing emails", { required: true });
    const r = await buildFillPlan({
      fields: [optional, required],
      job: { url: "https://x.test/j" },
      profile,
      answers: [],
      settings: defaultSettings({ mapping: "m", writing: "w" }),
      overwrite: false,
      llm,
      applicationId: 1,
    });
    expect(calls).toBe(0);
    expect(r.decisions.map((d) => d.value)).toEqual([null, null]);
    expect(r.decisions[0]!.note).toMatch(/left unchecked/i);
  });
});
