import "server-only";
// Webhook processing: Meta → CRM.
//
// Everything Meta tells us arrives here — inbound messages, delivery/read receipts, failures and the
// pricing category of each conversation. Three properties this file has to keep:
//
//   · Idempotent. Meta retries until it gets a 200, so the same payload WILL arrive twice. The raw event
//     is deduped by hash, inbound messages by the unique (account, wamid) index, and status updates by
//     only ever moving a message forward (sent → delivered → read).
//   · Account-routed, never account-guessed. value.metadata.phone_number_id maps to exactly one account
//     (that column is unique). No match means the event is stored unattributed — never applied to some
//     other account.
//   · Non-throwing. A failure while processing is recorded on the stored event and the request still
//     answers 200, because the payload is already safe in the database and can be reprocessed.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { WA, appSecret } from "./config";
import { priceFor, recordSpend } from "./billing";
import { isOptInText, isOptOutText, recordConsent } from "./consent";
import { ensureConversation, touchInbound } from "./conversations";
import { handleStaffBotMessage } from "./staff-bot";
import { waDb } from "./db";
import type { WaAccountRow } from "./guard";

/* ------------------------------------- signature ---------------------------------------------------- */

/** Meta signs every POST with the app secret (X-Hub-Signature-256). Without this check anyone who learns
 * the URL could inject messages, receipts and spend into the CRM — so an unsigned or wrongly signed
 * request is refused rather than merely flagged. */
export function verifySignature(rawBody: string, header: string | null) {
  const secret = appSecret();
  if (!secret) return { ok: false, reason: "not-configured" as const };
  const sent = (header ?? "").replace(/^sha256=/i, "").trim();
  if (!sent) return { ok: false, reason: "missing" as const };
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(sent, "hex"), b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "mismatch" as const };
  return { ok: true, reason: "ok" as const };
}

export const eventHash = (rawBody: string) => createHash("sha256").update(rawBody).digest("hex");

/* --------------------------------------- payload ---------------------------------------------------- */

type Meta = { phone_number_id?: string; display_phone_number?: string };
type InMessage = {
  id?: string; from?: string; timestamp?: string; type?: string;
  text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  image?: MediaPart; video?: MediaPart; audio?: MediaPart; document?: MediaPart; sticker?: MediaPart;
  context?: { id?: string }; errors?: { message?: string }[];
};
type MediaPart = { id?: string; mime_type?: string; caption?: string; filename?: string; sha256?: string };
type InStatus = {
  id?: string; status?: string; timestamp?: string; recipient_id?: string;
  conversation?: { id?: string; origin?: { type?: string } };
  pricing?: { billable?: boolean; pricing_model?: string; category?: string };
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};
type Change = { field?: string; value?: { metadata?: Meta; contacts?: { wa_id?: string; profile?: { name?: string } }[]; messages?: InMessage[]; statuses?: InStatus[] } };
export type WebhookPayload = { object?: string; entry?: { id?: string; changes?: Change[] }[] };

const ts = (seconds?: string) => new Date((Number(seconds) || Math.floor(Date.now() / 1000)) * 1000).toISOString();

/** The readable text of an inbound message, whatever shape it arrived in. */
function textOf(m: InMessage) {
  return (m.text?.body
    ?? m.button?.text
    ?? m.interactive?.button_reply?.title
    ?? m.interactive?.list_reply?.title
    ?? m.image?.caption ?? m.video?.caption ?? m.document?.caption
    ?? "").toString();
}
const mediaPart = (m: InMessage): { kind: string; part: MediaPart } | null => {
  for (const kind of ["image", "video", "audio", "document", "sticker"] as const) {
    const part = m[kind];
    if (part?.id) return { kind, part };
  }
  return null;
};

/* -------------------------------------- the store --------------------------------------------------- */

/** Stores the raw event first, deduped by hash. Returns null when this exact payload has already been
 * received — the caller then answers 200 without doing the work twice. */
export async function storeEvent(input: { rawBody: string; payload: WebhookPayload; phoneNumberId: string; accountId: string | null; eventType: string }) {
  const { data, error } = await waDb().from(WA.webhookEvents).insert({
    whatsapp_account_id: input.accountId, phone_number_id: input.phoneNumberId,
    event_hash: eventHash(input.rawBody), event_type: input.eventType,
    payload: input.payload as unknown as Record<string, unknown>, signature_valid: true,
  }).select("id").single();
  if (error) return null;                   // unique violation on event_hash = a Meta retry
  return String(data.id);
}

export const accountForPhoneNumberId = async (phoneNumberId: string) => {
  if (!phoneNumberId) return null;
  const { data } = await waDb().from(WA.accounts).select("*").eq("phone_number_id", phoneNumberId).maybeSingle();
  return (data as WaAccountRow | null) ?? null;
};

export const firstPhoneNumberId = (payload: WebhookPayload) => {
  for (const entry of payload.entry ?? []) for (const change of entry.changes ?? []) {
    const id = change.value?.metadata?.phone_number_id;
    if (id) return String(id);
  }
  return "";
};
export const eventTypeOf = (payload: WebhookPayload) => {
  const kinds = new Set<string>();
  for (const entry of payload.entry ?? []) for (const change of entry.changes ?? []) {
    if (change.value?.messages?.length) kinds.add("messages");
    if (change.value?.statuses?.length) kinds.add("statuses");
    if (!change.value?.messages?.length && !change.value?.statuses?.length) kinds.add(String(change.field ?? "other"));
  }
  return [...kinds].join("+") || "other";
};

/* ------------------------------------- processing --------------------------------------------------- */

export type ProcessResult = { inbound: number; statuses: number; skipped: number; errors: string[] };

export async function processPayload(account: WaAccountRow, payload: WebhookPayload): Promise<ProcessResult> {
  const result: ProcessResult = { inbound: 0, statuses: 0, skipped: 0, errors: [] };
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;
      // Guard again at the change level: one webhook POST can carry entries for several numbers, and only
      // the ones belonging to this account may be applied to it.
      const pnid = String(value.metadata?.phone_number_id ?? "");
      if (pnid && pnid !== account.phone_number_id) { result.skipped++; continue; }
      const profileName = value.contacts?.[0]?.profile?.name ?? "";
      for (const m of value.messages ?? []) {
        try { if (await handleInbound(account, m, profileName)) result.inbound++; else result.skipped++; }
        catch (e) { result.errors.push(e instanceof Error ? e.message : "inbound failed"); }
      }
      for (const s of value.statuses ?? []) {
        try { if (await handleStatus(account, s)) result.statuses++; else result.skipped++; }
        catch (e) { result.errors.push(e instanceof Error ? e.message : "status failed"); }
      }
    }
  }
  return result;
}

async function handleInbound(account: WaAccountRow, m: InMessage, profileName: string) {
  const wamid = String(m.id ?? "");
  const from = String(m.from ?? "").replace(/\D/g, "");
  if (!from) return false;
  const db = waDb();
  if (wamid) {
    const { data: seen } = await db.from(WA.messages).select("id").eq("whatsapp_account_id", account.id).eq("wamid", wamid).maybeSingle();
    if (seen) return false;                 // already stored — a retry
  }
  const body = textOf(m);
  // Computed before the staff-bot check (not just before storage) so the bot can see an inbound photo
  // too — needed for its visiting-card lead-creation flow.
  const found = mediaPart(m);
  // A recognized staff member managing their leads is a different conversation from a customer's, and
  // must never appear in Chats next to one — this check runs before anything below is written, and a
  // "handled" result here skips customer storage for this message entirely (staff-bot.ts).
  if (await handleStaffBotMessage(account, from, body, found?.kind === "image" && found.part.id ? { mediaId: found.part.id, mimeType: found.part.mime_type ?? "" } : undefined)) return true;
  const conversation = await ensureConversation(account.id, from, profileName);
  const at = ts(m.timestamp);

  // Inbound media is referenced by Meta's own id and streamed on demand (app/api/whatsapp/media/[id]).
  // cdn_url stays empty: the CRM's CDN holds files the CRM uploaded, and copying every inbound image into
  // it would be the duplicate media storage this module is required not to create.
  let mediaId: string | null = null;
  if (found) {
    const { data } = await db.from(WA.media).insert({
      whatsapp_account_id: account.id, cdn_url: "", file_name: found.part.filename ?? "",
      mime_type: found.part.mime_type ?? "", meta_media_id: found.part.id ?? null,
      direction: "inbound",
    }).select("id").single();
    mediaId = data ? String(data.id) : null;
  }

  await db.from(WA.messages).insert({
    whatsapp_account_id: account.id, conversation_id: conversation.id, wamid: wamid || null,
    direction: "inbound", message_type: found ? found.kind : String(m.type ?? "text"),
    body, status: "received", media_id: mediaId, created_at: at,
    error_message: m.errors?.[0]?.message ?? "",
  });
  await touchInbound(conversation.id, body || (found ? `[${found.kind}]` : ""), at);

  // "STOP" has to work without a human in the loop, and it has to work everywhere: an opt-out is recorded
  // globally (whatsapp_account_id null), which suppresses this number on every connected account.
  if (isOptOutText(body)) await recordConsent({ accountId: null, phone: from, status: "opted_out", source: "inbound_stop", note: body.slice(0, 120), leadId: conversation.lead_id });
  // Opting back in is account-scoped: saying "start" to one number says nothing about the others.
  else if (isOptInText(body)) await recordConsent({ accountId: account.id, phone: from, status: "opted_in", source: "inbound_stop", note: body.slice(0, 120), leadId: conversation.lead_id });
  return true;
}

/** Status order. A receipt can arrive out of order (read before delivered), so a message is only ever
 * moved forward — otherwise a late "sent" would undo a "read". */
const RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

async function handleStatus(account: WaAccountRow, s: InStatus) {
  const wamid = String(s.id ?? "");
  const status = String(s.status ?? "").toLowerCase();
  if (!wamid || !status) return false;
  const db = waDb();
  const at = ts(s.timestamp);
  const { data: existing } = await db.from(WA.messages)
    .select("id,status,conversation_id,campaign_id,pricing_category,price_amount,delivered_at")
    .eq("whatsapp_account_id", account.id).eq("wamid", wamid).maybeSingle();

  // The event row is written whether or not we hold the message: it is the audit trail, and a status for
  // an unknown wamid is itself worth keeping.
  await db.from(WA.messageEvents).insert({
    whatsapp_account_id: account.id, message_id: existing?.id ?? null, wamid, status,
    pricing: (s.pricing ?? {}) as unknown as Record<string, unknown>,
    raw: s as unknown as Record<string, unknown>, occurred_at: at,
  });
  if (!existing) return false;

  const error = s.errors?.[0];
  const errorMessage = [error?.title, error?.message, error?.error_data?.details].filter(Boolean).join(" · ");
  const forward = (RANK[status] ?? 0) >= (RANK[String(existing.status)] ?? 0);
  const patch: Record<string, unknown> = {};
  if (forward) patch.status = status;
  if (status === "delivered" && !existing.delivered_at) patch.delivered_at = at;
  // A read receipt implies delivery, and can arrive before (or instead of) the delivered one. It fills
  // delivered_at only when it is still empty — otherwise the real delivery time would be lost.
  if (status === "read") { patch.read_at = at; if (!existing.delivered_at) patch.delivered_at = at; }
  if (status === "failed") { patch.failed_at = at; patch.error_code = String(error?.code ?? ""); patch.error_message = errorMessage.slice(0, 500) || "WhatsApp could not deliver this message."; }
  if (s.pricing?.category) patch.pricing_category = String(s.pricing.category);
  if (Object.keys(patch).length) await db.from(WA.messages).update(patch).eq("id", existing.id);

  // Meta's category is authoritative; the amount is still ours (billing.ts explains why), so the ledger
  // row is re-priced under the category Meta actually billed, and stays marked estimated.
  if (s.pricing?.category && s.pricing.billable !== false) {
    const { amount, currency } = await priceFor(account.id, String(s.pricing.category));
    if (amount > 0) {
      await recordSpend({
        accountId: account.id, messageId: String(existing.id), conversationId: String(existing.conversation_id),
        campaignId: (existing.campaign_id as string) ?? null, category: String(s.pricing.category),
        amount, currency, isEstimated: true, day: at.slice(0, 10),
      });
      await db.from(WA.messages).update({ price_amount: amount }).eq("id", existing.id);
    }
  }

  // Keep the campaign's own recipient row in step, so a campaign's progress can be read without joining
  // back through messages (and so a re-run knows who already received it).
  if (existing.campaign_id && forward) {
    const patchRecipient: Record<string, unknown> = { status };
    if (status === "failed") patchRecipient.error_message = errorMessage.slice(0, 500);
    await db.from(WA.recipients).update(patchRecipient).eq("campaign_id", existing.campaign_id).eq("wamid", wamid);
  }
  return true;
}
