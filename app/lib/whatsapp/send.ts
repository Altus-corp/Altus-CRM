import "server-only";
// The one outbound path. Chats, campaigns and the cron runner all come through here, so every rule that
// protects a send lives in exactly one place:
//
//   1. consent      — a globally or account-level opted-out number is never messaged (consent.ts)
//   2. the window   — free text only inside Meta's 24-hour window; outside it, an approved template only
//   3. the record    — a whatsapp_messages row is written BEFORE the API call and updated after, so a
//                      message that fails mid-flight is visible as failed instead of vanishing
//   4. the price     — a ledger row per send, from the account's rate card (billing.ts)
//
// Account isolation: every function takes an already-guarded account row. Nothing here reads an account
// id from a caller-supplied field.
import { WA } from "./config";
import { accountCredentials } from "./accounts";
import { priceFor, recordSpend } from "./billing";
import { isSuppressed, toDialNumber } from "./consent";
import { ensureConversation, touchOutbound, windowOpen, type ConversationRow } from "./conversations";
import { waDb } from "./db";
import { WaError, type WaAccountRow } from "./guard";
import { fetchMediaBytes, mediaUrl, sendMedia, sendTemplate, sendText, uploadMedia, type TemplateComponent } from "./meta-client";

export type SentMessage = { messageId: string; wamid: string; status: "sent" | "failed"; error: string };

type NewMessage = {
  accountId: string; conversationId: string; direction: "outbound"; messageType: string; body: string;
  campaignId?: string | null; templateId?: string | null; mediaId?: string | null; userId?: string | null;
};

/** Writes the pending row. Nothing is sent to Meta until this row exists — an outbound message that is
 * not in the database is a message nobody can audit. */
async function insertPending(m: NewMessage) {
  const { data, error } = await waDb().from(WA.messages).insert({
    whatsapp_account_id: m.accountId, conversation_id: m.conversationId, campaign_id: m.campaignId ?? null,
    template_id: m.templateId ?? null, media_id: m.mediaId ?? null, direction: "outbound",
    message_type: m.messageType, body: m.body, status: "pending", created_by: m.userId ?? null,
  }).select("id").single();
  if (error || !data) throw new WaError("The message could not be recorded.", 500);
  return String(data.id);
}

async function markSent(messageId: string, wamid: string, at: string) {
  await waDb().from(WA.messages).update({ status: "sent", wamid: wamid || null, sent_at: at }).eq("id", messageId);
}
async function markFailed(messageId: string, message: string) {
  await waDb().from(WA.messages).update({ status: "failed", error_message: message.slice(0, 500), failed_at: new Date().toISOString() }).eq("id", messageId);
}

/** Estimated cost of one send, written to the ledger straight away so spend is visible before (and
 * whether or not) Meta's status webhook arrives. The webhook later replaces this row with Meta's own
 * pricing category. */
async function priceIt(account: WaAccountRow, messageId: string, conversationId: string, campaignId: string | null, category: string) {
  const { amount, currency } = await priceFor(account.id, category);
  if (amount > 0) {
    await recordSpend({ accountId: account.id, messageId, conversationId, campaignId, category, amount, currency, isEstimated: true });
    await waDb().from(WA.messages).update({ price_amount: amount, pricing_category: category }).eq("id", messageId);
  }
}

async function guardRecipient(account: WaAccountRow, phone: string) {
  if (await isSuppressed(account.id, phone)) throw new WaError("That number has opted out of WhatsApp messages.", 409);
}

/* ------------------------------------- free text ---------------------------------------------------- */

/** A reply in Chats. Refused outside the 24-hour window — that is Meta's rule, and failing here with a
 * clear message is better than a 131047 from the API after the row is already written. */
export async function sendTextMessage(account: WaAccountRow, conversation: ConversationRow, body: string, userId: string | null): Promise<SentMessage> {
  const text = body.trim();
  if (!text) throw new WaError("Type a message first.");
  if (text.length > 4096) throw new WaError("A WhatsApp message can be at most 4096 characters.");
  if (!windowOpen(conversation.window_expires_at)) throw new WaError("The 24-hour reply window has closed for this chat. Send an approved template instead.", 409);
  await guardRecipient(account, conversation.contact_phone);

  const messageId = await insertPending({ accountId: account.id, conversationId: conversation.id, direction: "outbound", messageType: "text", body: text, userId });
  try {
    const creds = await accountCredentials(account);
    const sent = await sendText(creds.phoneNumberId, creds.token, toDialNumber(conversation.contact_phone), text);
    const at = new Date().toISOString();
    await markSent(messageId, sent.wamid, at);
    await touchOutbound(conversation.id, text, at);
    await priceIt(account, messageId, conversation.id, null, "service");
    return { messageId, wamid: sent.wamid, status: "sent", error: "" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "WhatsApp rejected the message.";
    await markFailed(messageId, message);
    return { messageId, wamid: "", status: "failed", error: message };
  }
}

/* --------------------------------------- media ------------------------------------------------------ */

type MediaRow = { id: string; cdn_url: string; file_name: string; mime_type: string; meta_media_id: string | null; meta_media_expires_at: string | null };

/** Meta media ids expire (about 30 days). The CDN object is the permanent copy, so when the cached id is
 * missing or stale the file is re-fetched from the CDN and re-uploaded. The file is never stored twice —
 * Supabase Storage is not used anywhere in this module. */
async function ensureMetaMediaId(account: WaAccountRow, media: MediaRow) {
  const fresh = media.meta_media_id && (!media.meta_media_expires_at || new Date(media.meta_media_expires_at).getTime() > Date.now());
  if (fresh) return media.meta_media_id as string;
  if (!media.cdn_url) throw new WaError("That attachment is no longer available.", 410);
  const creds = await accountCredentials(account);
  const res = await fetch(media.cdn_url, { cache: "no-store" });
  if (!res.ok) throw new WaError("The attachment could not be read from the CDN.", 502);
  const bytes = await res.blob();
  const metaId = await uploadMedia(creds.phoneNumberId, creds.token, bytes, media.mime_type || bytes.type || "application/octet-stream", media.file_name);
  await waDb().from(WA.media).update({
    meta_media_id: metaId,
    meta_media_expires_at: new Date(Date.now() + 29 * 86_400_000).toISOString(),
  }).eq("id", media.id);
  return metaId;
}

export async function sendMediaMessage(account: WaAccountRow, conversation: ConversationRow, mediaId: string, caption: string, userId: string | null): Promise<SentMessage> {
  if (!windowOpen(conversation.window_expires_at)) throw new WaError("The 24-hour reply window has closed for this chat. Send an approved template instead.", 409);
  await guardRecipient(account, conversation.contact_phone);
  const db = waDb();
  // The attachment must belong to this account, or a media id from another account could be sent out.
  const { data } = await db.from(WA.media).select("id,cdn_url,file_name,mime_type,meta_media_id,meta_media_expires_at")
    .eq("id", mediaId).eq("whatsapp_account_id", account.id).maybeSingle();
  if (!data) throw new WaError("That attachment is not available.", 404);
  const media = data as MediaRow;
  const kind = kindOf(media.mime_type);

  const messageId = await insertPending({ accountId: account.id, conversationId: conversation.id, direction: "outbound", messageType: kind, body: caption.trim(), mediaId: media.id, userId });
  try {
    const metaId = await ensureMetaMediaId(account, media);
    const creds = await accountCredentials(account);
    const sent = await sendMedia(creds.phoneNumberId, creds.token, toDialNumber(conversation.contact_phone), kind, metaId, caption.trim(), media.file_name);
    const at = new Date().toISOString();
    await markSent(messageId, sent.wamid, at);
    await touchOutbound(conversation.id, caption.trim() || media.file_name || "Attachment", at);
    await priceIt(account, messageId, conversation.id, null, "service");
    return { messageId, wamid: sent.wamid, status: "sent", error: "" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "WhatsApp rejected the attachment.";
    await markFailed(messageId, message);
    return { messageId, wamid: "", status: "failed", error: message };
  }
}

const kindOf = (mime: string) => {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "document";
};

/* -------------------------------------- templates --------------------------------------------------- */

export type TemplateRow = { id: string; name: string; language: string; category: string; components: unknown; whatsapp_account_id: string };

/** Meta wants positional parameters, so {{1}},{{2}} become an ordered list. Missing values are sent as an
 * empty-ish placeholder rather than left out: a template with a hole in its parameter list is rejected
 * outright, which would fail the whole campaign instead of one field reading oddly. */
export function buildComponents(body: string, values: Record<string, string>): TemplateComponent[] {
  const slots = [...new Set((body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, "")))].sort((a, b) => Number(a) - Number(b));
  if (!slots.length) return [];
  return [{ type: "body", parameters: slots.map((n) => ({ type: "text", text: (values[n] ?? "").toString().slice(0, 1024) || "-" })) }];
}

export const templateBody = (components: unknown) =>
  String((Array.isArray(components) ? (components as { type?: string; text?: string }[]).find((c) => c.type?.toUpperCase() === "BODY")?.text : "") ?? "");

/** A template send. The only kind of message allowed outside the 24-hour window, and the only kind a
 * campaign ever sends. */
export async function sendTemplateMessage(input: {
  account: WaAccountRow; template: TemplateRow; phone: string; name?: string;
  values?: Record<string, string>; campaignId?: string | null; userId?: string | null;
  conversation?: ConversationRow;
}): Promise<SentMessage> {
  const { account, template } = input;
  if (template.whatsapp_account_id !== account.id) throw new WaError("That template does not belong to the selected account.", 403);
  await guardRecipient(account, input.phone);
  // The conversation is keyed by the dialable number for the same reason the send uses it: so a campaign
  // to a 10-digit CRM number and the customer's reply land in ONE conversation, not two.
  const dial = toDialNumber(input.phone);
  const conversation = input.conversation ?? await ensureConversation(account.id, dial, input.name ?? "");
  const body = templateBody(template.components);
  const components = buildComponents(body, input.values ?? {});
  const rendered = body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => (input.values ?? {})[n] ?? `{{${n}}}`);

  const messageId = await insertPending({
    accountId: account.id, conversationId: conversation.id, direction: "outbound", messageType: "template",
    body: rendered, campaignId: input.campaignId ?? null, templateId: template.id, userId: input.userId ?? null,
  });
  try {
    const creds = await accountCredentials(account);
    const sent = await sendTemplate(creds.phoneNumberId, creds.token, dial, template.name, template.language, components);
    const at = new Date().toISOString();
    await markSent(messageId, sent.wamid, at);
    await touchOutbound(conversation.id, rendered, at);
    await priceIt(account, messageId, conversation.id, input.campaignId ?? null, template.category || "marketing");
    return { messageId, wamid: sent.wamid, status: "sent", error: "" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "WhatsApp rejected the template message.";
    await markFailed(messageId, message);
    return { messageId, wamid: "", status: "failed", error: message };
  }
}

/* ------------------------------- inbound media (read side) ------------------------------------------ */

/** Streams one inbound attachment. The Meta media URL needs the account's bearer token, so the bytes are
 * proxied through the server — the browser never sees a token, and the file is not copied anywhere. */
export async function readInboundMedia(account: WaAccountRow, metaMediaId: string) {
  const creds = await accountCredentials(account);
  const info = await mediaUrl(metaMediaId, creds.token);
  const file = await fetchMediaBytes(info.url, creds.token);
  return { body: file.body, mime: info.mime || file.mime };
}
