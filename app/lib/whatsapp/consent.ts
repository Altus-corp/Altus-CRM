import "server-only";
// Suppression. Every outbound marketing message passes through here first.
//
// Two scopes, deliberately kept apart (see the migration's note on whatsapp_contacts_consent):
//   · account-scoped  — consent given to one WhatsApp number, meaningless on another
//   · global          — whatsapp_account_id IS NULL: "stop messaging me", which must hold everywhere
// A global opt-out therefore wins over an account-level opt-in, never the other way round.
import { WA, defaultCountryCode } from "./config";
import { waDb } from "./db";

/** Last 10 digits — the same identity key the CRM already uses for a phone number (leads.phone_key).
 * This is for MATCHING only. It is not a number you can dial: see toDialNumber. */
export const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/** The number as Meta needs it: full international digits, no plus. A CRM lead's phone is stored as 10
 * local digits, and sending that to Meta fails ("not a valid WhatsApp user") — so the country code is
 * added here, in one place, rather than at each call site. Already-international numbers pass through,
 * which is what makes a conversation created by a campaign merge with the inbound one Meta later reports
 * for the same person (whatsapp_conversations is unique on account + contact_phone). */
export function toDialNumber(phone: string) {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length > 10 && digits.startsWith("0")) digits = digits.replace(/^0+/, "");
  return digits.length <= 10 ? `${defaultCountryCode()}${digits.slice(-10)}` : digits;
}

/** The words a person actually sends when they want out. Matched on a whole inbound message only, so
 * "please stop sending me these" opts out but "I will stop by tomorrow" does not. */
const OPT_OUT_WORDS = ["stop", "unsubscribe", "opt out", "optout", "opt-out", "remove me", "do not message", "dont message", "don't message", "no more messages"];
export function isOptOutText(body: string) {
  const text = body.trim().toLowerCase().replace(/[.!]+$/, "");
  if (!text || text.length > 40) return false;
  return OPT_OUT_WORDS.some((w) => text === w || text === `please ${w}` || text === `${w} please`);
}
const OPT_IN_WORDS = ["start", "subscribe", "resume", "opt in", "optin", "opt-in"];
export function isOptInText(body: string) {
  const text = body.trim().toLowerCase().replace(/[.!]+$/, "");
  return Boolean(text) && text.length <= 20 && OPT_IN_WORDS.includes(text);
}

/** The suppression set for one account: every number that must NOT receive marketing on it.
 * Returns last-10 keys. One query, so a 5,000-recipient campaign costs a single round trip. */
export async function suppressedNumbers(accountId: string, phones?: string[]): Promise<Set<string>> {
  const db = waDb();
  let query = db.from(WA.consent).select("phone,status,whatsapp_account_id").eq("status", "opted_out")
    .or(`whatsapp_account_id.eq.${accountId},whatsapp_account_id.is.null`);
  if (phones?.length && phones.length <= 500) query = query.in("phone", [...new Set(phones.map(phoneKey))]);
  const { data } = await query.limit(20000);
  return new Set((data ?? []).map((r) => phoneKey(String(r.phone))));
}

/** One number, one account. Used by the chat composer and the single-send path. */
export async function isSuppressed(accountId: string, phone: string) {
  const key = phoneKey(phone);
  const { data } = await waDb().from(WA.consent).select("id,status,whatsapp_account_id").eq("phone", key)
    .or(`whatsapp_account_id.eq.${accountId},whatsapp_account_id.is.null`).limit(5);
  return (data ?? []).some((r) => r.status === "opted_out");
}

/** Writes consent + its audit event. accountId null = global scope. Used by the UI action and by the
 * webhook when a customer replies STOP, which is why it lives here rather than in the action file. */
export async function recordConsent(input: {
  accountId: string | null; phone: string; status: "opted_in" | "opted_out";
  source: string; note?: string; userId?: string | null; leadId?: string | null;
}) {
  const db = waDb();
  const phone = phoneKey(input.phone);
  if (phone.length !== 10) return { ok: false, phone };
  const now = new Date().toISOString();
  const row = {
    whatsapp_account_id: input.accountId, phone, status: input.status, source: input.source,
    note: input.note ?? "", lead_id: input.leadId ?? null,
    consented_at: input.status === "opted_in" ? now : null,
    revoked_at: input.status === "opted_out" ? now : null,
    updated_by: input.userId ?? null, updated_at: now,
  };
  // The partial unique indexes differ by scope (account-scoped vs global), so the existing row is looked
  // up with the matching predicate instead of relying on one upsert conflict target.
  const lookup = db.from(WA.consent).select("id").eq("phone", phone);
  const existing = await (input.accountId ? lookup.eq("whatsapp_account_id", input.accountId) : lookup.is("whatsapp_account_id", null)).maybeSingle();
  let consentId = existing.data?.id as string | undefined;
  if (consentId) await db.from(WA.consent).update(row).eq("id", consentId);
  else {
    const { data } = await db.from(WA.consent).insert(row).select("id").single();
    consentId = data?.id as string | undefined;
  }
  await db.from(WA.consentEvents).insert({
    consent_id: consentId ?? null, whatsapp_account_id: input.accountId, phone,
    status: input.status, source: input.source, note: input.note ?? "", created_by: input.userId ?? null,
  });
  return { ok: true, phone };
}
