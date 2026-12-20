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

/** Agreements the application itself needs are not opt-ins; they are left to the normal pipeline. */
const LEGAL =
  /terms\b|conditions|certify|declare|true and (accurate|correct)|accuracy|background check|data (processing|protection)|store (my|your) (data|information)|retain|talent pool/i;

const text = (f: FieldRecord) => [f.label, f.helper, f.section].filter(Boolean).join(" ");

export function isCommsOptIn(f: FieldRecord): boolean {
  if (f.type !== "checkbox") return false;
  const t = text(f);
  return COMMS_TOPIC.test(t) && !LEGAL.test(t);
}

export function consentDecision(f: FieldRecord): RawDecision | undefined {
  if (!isCommsOptIn(f)) return undefined;
  return {
    fieldId: f.id,
    value: null,
    confidence: 0,
    source: "unknown",
    note: "Optional communications opt-in: left unchecked. Tick it yourself if you want it",
  };
}
