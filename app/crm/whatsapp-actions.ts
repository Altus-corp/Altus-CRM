"use server";
// Server actions for WhatsApp Marketing — thin wrappers in the same style as app/crm/actions.ts.
// Every one of them starts with requireWaUser() (role gate) and, where an account is involved,
// requireWaAccount() (isolation gate). No action ever accepts or returns an access token in clear.
import { accountCredentials, createAccount, listAccounts, testAccount, updateAccount } from "@/app/lib/whatsapp/accounts";
import { deleteRate, saveRate } from "@/app/lib/whatsapp/billing";
import { runCampaignBatch } from "@/app/lib/whatsapp/campaigns";
import { mediaKindFor, WA } from "@/app/lib/whatsapp/config";
import { clearUnread, ensureConversation, windowOpen, type ConversationRow } from "@/app/lib/whatsapp/conversations";
import { isSuppressed, toDialNumber } from "@/app/lib/whatsapp/consent";
import { waDb } from "@/app/lib/whatsapp/db";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";
import type { MobileUser } from "@/app/lib/auth-token";
import { explainGraphError, markRead } from "@/app/lib/whatsapp/meta-client";
import { sendMediaMessage, sendTemplateMessage, sendTextMessage, type TemplateRow } from "@/app/lib/whatsapp/send";
import { createTemplateForAccount, submitDraftTemplate, syncTemplates } from "@/app/lib/whatsapp/templates";
import type { WaAccount } from "@/app/lib/whatsapp/types";

export type WaResult = { ok: boolean; message: string };

const fail = (e: unknown, fallback: string): WaResult => ({ ok: false, message: e instanceof WaError || e instanceof Error ? e.message : fallback });

/** Meta's ids are plain digits, but copying one out of the Meta dashboard often brings invisible
 * passengers with it — a zero-width space, a left-to-right mark, or a stray space in the middle.
 * String.trim() removes none of those, so a perfectly correct id was being rejected. Whitespace and
 * formatting characters are stripped before validating; anything else left over (a "+", a letter, a
 * pasted label) still fails, so a real phone number is not silently accepted as an id. */
const cleanMetaId = (raw: string) => raw.replace(/[\s\u00AD\u200B-\u200F\u2060\uFEFF]/g, "");
/** Explains what was actually received, so a bad paste is obvious instead of mysterious. */
function idProblem(label: string, cleaned: string): string | null {
  if (/^\d{5,25}$/.test(cleaned)) return null;
  if (!cleaned) return `${label} is required.`;
  const stray = [...new Set(cleaned.replace(/\d/g, "").split(""))].join(" ");
  if (stray) return `${label} should be digits only — the numeric id from Meta, not the phone number. What you pasted also contains: ${stray}`;
  return `${label} should be the numeric id from Meta (5–25 digits). You pasted ${cleaned.length} digit${cleaned.length === 1 ? "" : "s"}.`;
}

export async function waListAccounts(presetUser?: MobileUser): Promise<{ ok: boolean; accounts: WaAccount[]; installed: boolean; message?: string }> {
  try {
    await requireWaUser(presetUser);
    const accounts = await listAccounts();
    if (accounts === null) return { ok: true, accounts: [], installed: false, message: "WhatsApp Marketing tables are not installed yet." };
    return { ok: true, accounts, installed: true };
  } catch (e) { return { ok: false, accounts: [], installed: false, message: fail(e, "Accounts could not be read.").message }; }
}

export async function waAddAccount(input: {
  name: string; wabaId: string; phoneNumberId: string; displayPhoneNumber: string;
  accessToken: string; metaAppId: string; description: string; isDefault: boolean;
}, presetUser?: MobileUser): Promise<WaResult & { account?: WaAccount }> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can connect a WhatsApp account.", 403);
    const name = input.name.trim(), accessToken = input.accessToken.trim();
    const wabaId = cleanMetaId(input.wabaId), phoneNumberId = cleanMetaId(input.phoneNumberId);
    if (!name || !wabaId || !phoneNumberId || !accessToken) return { ok: false, message: "Account name, WABA ID, Phone Number ID and access token are all required." };
    const phoneProblem = idProblem("Phone Number ID", phoneNumberId);
    if (phoneProblem) return { ok: false, message: phoneProblem };
    const wabaProblem = idProblem("WhatsApp Business Account ID", wabaId);
    if (wabaProblem) return { ok: false, message: wabaProblem };
    const account = await createAccount({ ...input, name, wabaId, phoneNumberId, accessToken }, user.userId);
    return { ok: true, message: `${account.name} connected.`, account };
  } catch (e) { return fail(e, "The account could not be connected."); }
}

export async function waUpdateAccount(accountId: string, patch: { name?: string; description?: string; metaAppId?: string; wabaId?: string; accessToken?: string; isActive?: boolean; isDefault?: boolean }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can change a WhatsApp account.", 403);
    const account = await requireWaAccount(accountId, { allowInactive: true });
    if (!account) throw new WaError("That WhatsApp account is not available.", 404);
    // The edit form reaches updateAccount directly, so it needs the same cleaning as the add form.
    if (patch.wabaId !== undefined) {
      const wabaId = cleanMetaId(patch.wabaId);
      const problem = idProblem("WhatsApp Business Account ID", wabaId);
      if (problem) return { ok: false, message: problem };
      patch = { ...patch, wabaId };
    }
    if (patch.accessToken !== undefined) patch = { ...patch, accessToken: patch.accessToken.trim() };
    try {
      await updateAccount(account, patch);
    } catch (e) {
      // A changed WABA ID or token is checked against Meta before it is saved (accounts.ts) — nothing
      // was written, so the account still has whatever was working before this edit.
      return { ok: false, message: explainGraphError(e, "verify this WhatsApp Business Account and token") };
    }
    return { ok: true, message: "Account updated." };
  } catch (e) { return fail(e, "The account could not be updated."); }
}

export async function waTestAccount(accountId: string, presetUser?: MobileUser): Promise<WaResult> {
  try {
    await requireWaUser(presetUser);
    const account = await requireWaAccount(accountId, { allowInactive: true });
    if (!account) throw new WaError("That WhatsApp account is not available.", 404);
    return await testAccount(account);
  } catch (e) { return fail(e, "The connection test failed."); }
}

/** Saves a campaign built in the 5-step wizard as a draft, optionally queued for a run.
 * Recipients are stored as rows so the runner can resume a partial send, and so a scheduled campaign
 * keeps the audience it was approved with. The campaign is bound to the account it was built on — the
 * runner later reads whatsapp_account_id from the campaign row, never from whoever triggers it. */
export async function waSaveCampaign(input: {
  accountId: string; name: string; description: string; category: string; templateId: string;
  recipients: { phone: string; name: string; leadId: string | null }[];
  variableMap: Record<string, string>; batchSize: number; excluded: number;
  scheduleAt: string; timezone: string;
}, presetUser?: MobileUser): Promise<WaResult & { campaignId?: string }> {
  try {
    const user = await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    if (!input.name.trim()) return { ok: false, message: "Give the campaign a name." };
    if (!input.recipients.length) return { ok: false, message: "Pick at least one recipient." };
    const db = waDb();
    // The template must belong to THIS account — a template id from another account is rejected here
    // rather than failing at send time against Meta.
    if (input.templateId) {
      const { data: tpl } = await db.from(WA.templates).select("id").eq("id", input.templateId).eq("whatsapp_account_id", account.id).maybeSingle();
      if (!tpl) return { ok: false, message: "That template does not belong to the selected account." };
    }
    const scheduled = Boolean(input.scheduleAt);
    const { data: campaign, error } = await db.from(WA.campaigns).insert({
      whatsapp_account_id: account.id, name: input.name.trim(), description: input.description.trim(),
      category: input.category, template_id: input.templateId || null,
      status: scheduled ? "scheduled" : "draft", variable_map: input.variableMap,
      recipient_count: input.recipients.length, excluded_count: input.excluded,
      batch_size: input.batchSize, created_by: user.userId,
    }).select("id").single();
    if (error || !campaign) throw new WaError("The campaign could not be saved.", 500);
    const rows = input.recipients.map((r) => ({
      campaign_id: campaign.id, whatsapp_account_id: account.id, lead_id: r.leadId,
      phone: r.phone, name: r.name, variables: {}, status: "queued",
    }));
    for (let i = 0; i < rows.length; i += 500) await db.from(WA.recipients).upsert(rows.slice(i, i + 500), { onConflict: "campaign_id,phone", ignoreDuplicates: true });
    if (scheduled) {
      const runAt = new Date(input.scheduleAt);
      if (Number.isNaN(runAt.getTime())) return { ok: false, message: "That schedule date could not be read." };
      await db.from(WA.scheduled).upsert({
        campaign_id: campaign.id, whatsapp_account_id: account.id, run_at: runAt.toISOString(),
        timezone: input.timezone, state: "scheduled", created_by: user.userId,
      }, { onConflict: "campaign_id" });
    }
    return { ok: true, message: scheduled ? `Scheduled · ${input.recipients.length} recipients` : `Draft saved · ${input.recipients.length} recipients`, campaignId: campaign.id };
  } catch (e) { return fail(e, "The campaign could not be saved."); }
}

/** Records consent. An empty accountId means global scope: suppression that applies to every connected
 * account, which is the only safe reading of "this person asked us to stop messaging them". */
export async function waSetConsent(input: { accountId: string; phone: string; status: "opted_in" | "opted_out"; source?: string; note?: string }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    const phone = input.phone.replace(/\D/g, "").slice(-10);
    if (phone.length !== 10) return { ok: false, message: "Enter a valid 10-digit number." };
    const global = !input.accountId;
    const account = global ? null : await requireWaAccount(input.accountId, { allowInactive: true });
    if (!global && !account) throw new WaError("That WhatsApp account is not available.", 404);
    const db = waDb();
    const now = new Date().toISOString();
    const row = {
      whatsapp_account_id: account?.id ?? null, phone,
      status: input.status, source: input.source ?? "manual", note: input.note ?? "",
      consented_at: input.status === "opted_in" ? now : null,
      revoked_at: input.status === "opted_out" ? now : null,
      updated_by: user.userId, updated_at: now,
    };
    const existing = await db.from(WA.consent).select("id").eq("phone", phone)[global ? "is" : "eq"]("whatsapp_account_id", global ? null : account!.id).maybeSingle();
    if (existing.data?.id) await db.from(WA.consent).update(row).eq("id", existing.data.id);
    else await db.from(WA.consent).insert(row);
    await db.from(WA.consentEvents).insert({ whatsapp_account_id: account?.id ?? null, phone, status: input.status, source: row.source, note: row.note, created_by: user.userId });
    return { ok: true, message: input.status === "opted_out" ? `${phone} will not receive marketing messages${global ? " on any account" : ""}.` : `${phone} marked opted in.` };
  } catch (e) { return fail(e, "Consent could not be saved."); }
}

/* ======================================================================================================
 * Phase 3 — sending, media, campaign execution, template sync, rate card.
 * Every action below resolves its account through requireWaAccount() and then passes that ROW to the
 * service layer, so no service ever takes an account id straight from the browser.
 * ==================================================================================================== */

/** One conversation, scoped to the resolved account. A conversation id from another account is "not
 * available" here, which is what stops a crafted id from reaching another account's customer. */
async function conversationOf(accountId: string, conversationId: string) {
  const { data } = await waDb().from(WA.conversations).select("*").eq("id", conversationId).eq("whatsapp_account_id", accountId).maybeSingle();
  if (!data) throw new WaError("That conversation is not available.", 404);
  return data as ConversationRow;
}

/** A reply in Chats: free text, or an attachment already uploaded to the CDN. */
export async function waSendChatMessage(input: { accountId: string; conversationId: string; body: string; mediaId?: string }, presetUser?: MobileUser): Promise<WaResult & { messageId?: string }> {
  try {
    const user = await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const conversation = await conversationOf(account.id, input.conversationId);
    const sent = input.mediaId
      ? await sendMediaMessage(account, conversation, input.mediaId, input.body, user.userId)
      : await sendTextMessage(account, conversation, input.body, user.userId);
    return sent.status === "sent"
      ? { ok: true, message: "Sent.", messageId: sent.messageId }
      : { ok: false, message: sent.error || "WhatsApp rejected the message." };
  } catch (e) { return fail(e, "The message could not be sent."); }
}

/** The only way to message someone outside the 24-hour window. */
export async function waSendChatTemplate(input: { accountId: string; conversationId: string; templateId: string; values: Record<string, string> }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const conversation = await conversationOf(account.id, input.conversationId);
    const { data: tpl } = await waDb().from(WA.templates).select("id,name,language,category,components,whatsapp_account_id,status")
      .eq("id", input.templateId).eq("whatsapp_account_id", account.id).maybeSingle();
    if (!tpl) return { ok: false, message: "That template does not belong to the selected account." };
    if (String(tpl.status) !== "APPROVED") return { ok: false, message: `That template is ${String(tpl.status).toLowerCase()} — only an approved template can be sent.` };
    const sent = await sendTemplateMessage({
      account, template: tpl as unknown as TemplateRow, phone: conversation.contact_phone,
      name: conversation.contact_name, values: input.values, userId: user.userId, conversation,
    });
    return sent.status === "sent" ? { ok: true, message: "Template sent." } : { ok: false, message: sent.error };
  } catch (e) { return fail(e, "The template could not be sent."); }
}

/** Records a file the browser has just uploaded to the CRM's CDN and returns its id for a send.
 * The CDN URL is the permanent copy; Meta's media id is cached lazily on first send (send.ts). */
export async function waRegisterMedia(input: { accountId: string; cdnUrl: string; fileName: string; mime: string; size: number }, presetUser?: MobileUser): Promise<WaResult & { mediaId?: string }> {
  try {
    const user = await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const limit = mediaKindFor(input.mime);
    if (!limit) return { ok: false, message: `WhatsApp does not accept ${input.mime || "that file type"}.` };
    if (input.size > limit.maxBytes) return { ok: false, message: `A ${limit.kind} must be ${Math.round(limit.maxBytes / (1024 * 1024))} MB or smaller.` };
    let url: URL;
    try { url = new URL(input.cdnUrl); } catch { return { ok: false, message: "That upload did not return a usable URL." }; }
    if (url.protocol !== "https:") return { ok: false, message: "Attachments must be served over HTTPS." };
    const { data, error } = await waDb().from(WA.media).insert({
      whatsapp_account_id: account.id, cdn_url: url.toString(), file_name: input.fileName.slice(0, 200),
      mime_type: input.mime, size_bytes: Math.max(0, Math.round(input.size)), direction: "outbound",
      uploaded_by: user.userId,
    }).select("id").single();
    if (error || !data) throw new WaError("The attachment could not be recorded.", 500);
    return { ok: true, message: "Attachment ready.", mediaId: String(data.id) };
  } catch (e) { return fail(e, "The attachment could not be registered."); }
}

/** Clears the unread badge and asks Meta to show the customer blue ticks. */
export async function waMarkRead(input: { accountId: string; conversationId: string }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null, { allowInactive: true });
    if (!account) return { ok: true, message: "" };
    const conversation = await conversationOf(account.id, input.conversationId);
    await clearUnread(conversation.id, account.id);
    // Best-effort read receipt on the newest inbound message; a failure here is not worth an error.
    const { data } = await waDb().from(WA.messages).select("wamid").eq("conversation_id", conversation.id)
      .eq("direction", "inbound").not("wamid", "is", null).order("created_at", { ascending: false }).limit(1);
    const wamid = data?.[0]?.wamid as string | undefined;
    if (wamid) { const creds = await accountCredentials(account); await markRead(creds.phoneNumberId, creds.token, wamid); }
    return { ok: true, message: "" };
  } catch (e) { return fail(e, "The conversation could not be marked read."); }
}

/** "Send now": one batch, synchronously, so the user sees the result instead of waiting for a cron tick.
 * Larger campaigns continue on the scheduler — which is why the message says how many remain. */
export async function waRunCampaign(input: { accountId: string; campaignId: string; limit?: number }, presetUser?: MobileUser): Promise<WaResult & { remaining?: number; sent?: number; failed?: number }> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can send a campaign.", 403);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const report = await runCampaignBatch(account, input.campaignId, input.limit);
    if (report.error && !report.attempted) return { ok: false, message: report.error };
    const parts = [`${report.sent} sent`];
    if (report.failed) parts.push(`${report.failed} failed`);
    if (report.skipped) parts.push(`${report.skipped} skipped (opted out)`);
    if (report.remaining) parts.push(`${report.remaining} still queued — the scheduler will continue`);
    return { ok: true, message: parts.join(" · "), remaining: report.remaining, sent: report.sent, failed: report.failed };
  } catch (e) { return fail(e, "The campaign could not be run."); }
}

/** Pause / resume / cancel. Pause takes effect between batches: a batch already in flight finishes. */
export async function waSetCampaignState(input: { accountId: string; campaignId: string; action: "pause" | "resume" | "cancel" }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can change a campaign.", 403);
    const account = await requireWaAccount(input.accountId || null, { allowInactive: true });
    if (!account) throw new WaError("That WhatsApp account is not available.", 404);
    const db = waDb();
    const { data: campaign } = await db.from(WA.campaigns).select("id,status").eq("id", input.campaignId).eq("whatsapp_account_id", account.id).maybeSingle();
    if (!campaign) throw new WaError("That campaign is not available.", 404);
    const status = input.action === "pause" ? "paused" : input.action === "cancel" ? "cancelled" : "processing";
    await db.from(WA.campaigns).update({ status }).eq("id", campaign.id);
    // The scheduled row follows the campaign, so a paused campaign is not picked up by the next tick.
    const state = input.action === "pause" ? "paused" : input.action === "cancel" ? "cancelled" : "scheduled";
    await db.from(WA.scheduled).update({ state, lock_token: null, locked_at: null }).eq("campaign_id", campaign.id).eq("whatsapp_account_id", account.id);
    return { ok: true, message: input.action === "pause" ? "Campaign paused." : input.action === "cancel" ? "Campaign cancelled." : "Campaign resumed." };
  } catch (e) { return fail(e, "The campaign could not be updated."); }
}

/** Pulls this account's templates and their approval state from Meta. */
export async function waSyncTemplates(accountId: string, presetUser?: MobileUser): Promise<WaResult> {
  try {
    await requireWaUser(presetUser);
    const account = await requireWaAccount(accountId || null, { allowInactive: true });
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const report = await syncTemplates(account);
    if (report.error) return { ok: false, message: report.error };
    return { ok: true, message: report.total ? `${report.total} templates · ${report.added} new, ${report.updated} updated.` : "Meta returned no templates for this WABA." };
  } catch (e) { return fail(e, "Template sync failed."); }
}

/** Author a new template and submit it to Meta for review. Gated to the roles that manage accounts:
 * a template belongs to the whole WABA, and a submission is visible to Meta under the business's name,
 * so it is not a per-user draft. Approval is Meta's alone — this never produces a sendable template. */
export async function waCreateTemplate(input: {
  accountId: string; name: string; language: string; category: string;
  header: string; body: string; footer: string; samples: Record<string, string>;
}, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can create a template.", 403);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const report = await createTemplateForAccount(account, {
      name: input.name, language: input.language, category: input.category,
      header: input.header, body: input.body, footer: input.footer, samples: input.samples,
    }, user.userId);
    return { ok: report.ok, message: report.message };
  } catch (e) { return fail(e, "The template could not be created."); }
}

/** Submit one of the prepared draft templates (from the template library) to Meta for review. Same gate as
 * creating a template: admin or Marketing Manager only. Runs only when a person presses Submit. */
export async function waSubmitDraftTemplate(input: { accountId: string; templateId: string }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can submit a template.", 403);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const report = await submitDraftTemplate(account, input.templateId);
    return { ok: report.ok, message: report.message };
  } catch (e) { return fail(e, "The template could not be submitted."); }
}

/** Start a chat with a number that has never written in — the "new conversation" button in Chats.
 *
 * This only opens the thread; it sends nothing. A number that has not messaged us has no 24-hour
 * window, so the composer will offer a template rather than free text, which is Meta's rule and not
 * something this action can shortcut. Returning windowOpen lets the UI say so honestly. */
export async function waStartChat(input: { accountId: string; phone: string; name?: string }, presetUser?: MobileUser): Promise<WaResult & { conversationId?: string; windowOpen?: boolean }> {
  try {
    await requireWaUser(presetUser);
    const account = await requireWaAccount(input.accountId || null);
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    const digits = (input.phone ?? "").replace(/\D/g, "");
    if (digits.length < 10) return { ok: false, message: "Enter a full phone number, including the country code if it is not Indian." };
    if (digits.length > 15) return { ok: false, message: "That is too long to be a phone number." };
    // The suppression list is checked before a thread is even opened, so an opted-out number cannot be
    // messaged by starting a fresh chat around the campaign guard.
    if (await isSuppressed(account.id, digits)) {
      return { ok: false, message: "That number has opted out of messages. Remove it from the suppression list under Consent first." };
    }
    const dial = toDialNumber(digits);
    const convo = await ensureConversation(account.id, dial, (input.name ?? "").trim());
    return {
      ok: true, conversationId: convo.id, windowOpen: windowOpen(convo.window_expires_at),
      message: windowOpen(convo.window_expires_at) ? "Chat opened." : "Chat opened. This number has no open 24-hour window, so send an approved template.",
    };
  } catch (e) { return fail(e, "The chat could not be started."); }
}

/** Rate card. Entered by the user because Meta bills per conversation category at country rates that
 * only they can see on their invoice — nothing here guesses a price. */
export async function waSaveRate(input: { accountId: string; global: boolean; countryCode: string; category: string; currency: string; amount: number; effectiveFrom: string }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can change the rate card.", 403);
    const account = await requireWaAccount(input.accountId || null, { allowInactive: true });
    if (!account) throw new WaError("Connect a WhatsApp account first.", 409);
    if (!(input.amount >= 0)) return { ok: false, message: "Enter a rate of 0 or more." };
    if (!/^[A-Za-z]{2}$/.test(input.countryCode)) return { ok: false, message: "Enter a 2-letter country code, such as IN." };
    await saveRate({
      accountId: input.global ? null : account.id, countryCode: input.countryCode, category: input.category,
      currency: input.currency || "INR", amount: input.amount, effectiveFrom: input.effectiveFrom,
    });
    return { ok: true, message: `${input.category} rate saved${input.global ? " for every account" : ""}.` };
  } catch (e) { return fail(e, "The rate could not be saved."); }
}

export async function waDeleteRate(input: { accountId: string; rateId: string }, presetUser?: MobileUser): Promise<WaResult> {
  try {
    const user = await requireWaUser(presetUser);
    if (!user.canManageAccounts) throw new WaError("Only an admin or Marketing Manager can change the rate card.", 403);
    const account = await requireWaAccount(input.accountId || null, { allowInactive: true });
    if (!account) throw new WaError("That WhatsApp account is not available.", 404);
    await deleteRate(input.rateId, account.id);
    return { ok: true, message: "Rate removed." };
  } catch (e) { return fail(e, "The rate could not be removed."); }
}
