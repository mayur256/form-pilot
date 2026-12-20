import type { FieldRecord } from "@job-autofill/shared";
import type { RawDecision } from "./validate";

/**
 * Optional communication opt-ins (newsletters, job alerts, event/webinar mailings, WhatsApp/SMS
 * contact). Ticking one subscribes the owner to mail they did not ask for, so it is never done
 * automatically: the box stays as it is and the panel says why. A *required* box still shows up as
 * "needs your answer" (validate.ts), so the owner is never silently blocked.
 */
const COMMS_TOPIC =
  /\b(notifications?|newsletters?|marketing|promotion(al|s)?|alerts?|webinars?|events?|whatsapp|sms|text messages?|communications?)\b/i;

/**
 * Agreements made in the owner's name (terms, privacy, accuracy certification, data processing,
 * background check). Also never ticked automatically: the owner clicks these (D-038).
 */
const LEGAL =
  /terms\b|conditions|privacy|certify|declare|true and (accurate|correct)|accuracy|background check|data (processing|protection)|processing of (my|your) (personal )?(data|information)|store (my|your) (data|information)|retain|talent pool/i;

const text = (f: FieldRecord) => [f.label, f.helper, f.section].filter(Boolean).join(" ");

export function isCommsOptIn(f: FieldRecord): boolean {
  return f.type === "checkbox" && COMMS_TOPIC.test(text(f)) && !LEGAL.test(text(f));
}

export function isAgreement(f: FieldRecord): boolean {
  return f.type === "checkbox" && LEGAL.test(text(f));
}

export function consentDecision(f: FieldRecord): RawDecision | undefined {
  const note = isAgreement(f)
    ? "Agreement made in your name: left for you to tick"
    : isCommsOptIn(f)
      ? "Optional communications opt-in: left unchecked. Tick it yourself if you want it"
      : undefined;
  if (!note) return undefined;
  return { fieldId: f.id, value: null, confidence: 0, source: "unknown", note };
}
