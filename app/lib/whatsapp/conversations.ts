import "server-only";
// Conversation bookkeeping: one row per (account, phone), the 24-hour window, unread counts, and the
// link to an existing CRM lead.
//
// The lead is REFERENCED, never copied: whatsapp_conversations.lead_id points at public.leads and the
// match is made on the CRM's own identity key for a phone number (leads.phone_key = last 10 digits, the
// same key lead_photos and the bulk importer use). No contact data is duplicated into this module.
import { WA } from "./config";
import { waDb } from "./db";
import { phoneKey } from "./consent";

/** Meta's customer-service window: 24 hours from the customer's last inbound message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export type ConversationRow = {
  id: string; whatsapp_account_id: string; contact_phone: string; contact_name: string;
  lead_id: string | null; window_expires_at: string | null; unread_count: number; status: string;
};

/** The CRM lead for a WhatsApp number, if there is one. */
export async function findLeadByPhone(phone: string) {
  const key = phoneKey(phone);
  if (key.length !== 10) return null;
  const { data } = await waDb().from("leads").select("id,first_name,last_name").eq("phone_key", key).limit(1);
  const lead = data?.[0];
  return lead ? { id: String(lead.id), name: [lead.first_name, lead.last_name].filter(Boolean).join(" ").trim() } : null;
}

/** Finds or creates the conversation for one number on one account. Never crosses accounts: the account
 * id comes from the caller's guard result, and the unique index is (whatsapp_account_id, contact_phone),
 * so the same customer on two connected numbers is two separate conversations — which is correct. */
export async function ensureConversation(accountId: string, phone: string, name = ""): Promise<ConversationRow> {
  const db = waDb();
  const contact = phone.replace(/\D/g, "");
  const existing = await db.from(WA.conversations).select("*").eq("whatsapp_account_id", accountId).eq("contact_phone", contact).maybeSingle();
  if (existing.data) {
    const row = existing.data as ConversationRow;
    // Fill in a name or a lead link we did not have before; never overwrite one we already hold.
    const patch: Record<string, unknown> = {};
    if (!row.contact_name && name) patch.contact_name = name;
    if (!row.lead_id) {
      const lead = await findLeadByPhone(contact);
      if (lead) { patch.lead_id = lead.id; if (!row.contact_name && !name) patch.contact_name = lead.name; }
    }
    if (Object.keys(patch).length) {
      const { data } = await db.from(WA.conversations).update(patch).eq("id", row.id).select("*").single();
      return (data ?? row) as ConversationRow;
    }
    return row;
  }
  const lead = await findLeadByPhone(contact);
  const { data, error } = await db.from(WA.conversations).insert({
    whatsapp_account_id: accountId, contact_phone: contact,
    contact_name: name || lead?.name || "", lead_id: lead?.id ?? null, status: "open",
  }).select("*").single();
  if (error || !data) {
    // Lost a race with a concurrent webhook for the same number — read the winner's row.
    const retry = await db.from(WA.conversations).select("*").eq("whatsapp_account_id", accountId).eq("contact_phone", contact).maybeSingle();
    if (retry.data) return retry.data as ConversationRow;
    throw new Error("The conversation could not be opened.");
  }
  return data as ConversationRow;
}

/** An inbound message opens (or re-opens) the 24-hour window and raises the unread count. The count is
 * read then written rather than incremented in SQL: two webhooks arriving for the same conversation in
 * the same instant can therefore under-count by one, which is a badge being off by one — the window and
 * the message rows themselves are unaffected, and the badge self-corrects on the next message. */
export async function touchInbound(conversationId: string, preview: string, at: string) {
  const db = waDb();
  const { data } = await db.from(WA.conversations).select("unread_count").eq("id", conversationId).maybeSingle();
  await db.from(WA.conversations).update({
    last_message_at: at, last_message_preview: preview.slice(0, 160),
    unread_count: Number(data?.unread_count ?? 0) + 1,
    window_expires_at: new Date(new Date(at).getTime() + WINDOW_MS).toISOString(),
    status: "open",
  }).eq("id", conversationId);
}

/** An outbound message moves the preview but never touches the window — only the customer can open it. */
export async function touchOutbound(conversationId: string, preview: string, at: string) {
  await waDb().from(WA.conversations).update({ last_message_at: at, last_message_preview: preview.slice(0, 160) }).eq("id", conversationId);
}

export const clearUnread = (conversationId: string, accountId: string) =>
  waDb().from(WA.conversations).update({ unread_count: 0 }).eq("id", conversationId).eq("whatsapp_account_id", accountId);

/** True while free-form (non-template) messages are allowed. The single source of this rule on the
 * server; the client has its own read-only copy in types.ts for the badge. */
export const windowOpen = (expiresAt: string | null) => Boolean(expiresAt && new Date(expiresAt).getTime() > Date.now());
