// WhatsApp Marketing for the mobile app: the same state, threads and actions as the web module
// (app/api/whatsapp/*, app/crm/whatsapp-actions.ts), behind the mobile Bearer token. Every read and
// every action still goes through requireWaUser() (roles) and requireWaAccount() (account isolation).
import { createHmac, randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireMobileUser, type MobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { MEDIA_LIMITS, mediaKindFor, WA } from "@/app/lib/whatsapp/config";
import { isMissingTable, waDb } from "@/app/lib/whatsapp/db";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";
import { loadWaState } from "@/app/lib/whatsapp/state";
import { EMPTY_STATE } from "@/app/lib/whatsapp/types";
import {
  waAddAccount, waCreateTemplate, waDeleteRate, waListAccounts, waMarkRead, waRegisterMedia, waRunCampaign, waSaveCampaign, waSaveRate,
  waSendChatMessage, waSendChatTemplate, waSetCampaignState, waSetConsent, waStartChat, waSyncTemplates, waTestAccount, waUpdateAccount,
} from "@/app/crm/whatsapp-actions";
import { text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Body = Record<string, unknown>;

async function signIn(request: NextRequest): Promise<MobileUser | Response> {
  const user = await requireMobileUser(request);
  return user ? markVerifiedMobileUser(user) : mobileError("Session is invalid or expired.", 401);
}

function failed(e: unknown, fallback: string) {
  return e instanceof WaError ? mobileError(e.message, e.status) : mobileError(fallback, 500);
}

/** One conversation's thread — same query as app/api/whatsapp/messages, with media served through the mobile proxy. */
async function messages(user: MobileUser, accountId: string | null, conversationId: string) {
  await requireWaUser(user);
  if (!conversationId) return mobileError("No conversation requested.");
  const account = await requireWaAccount(accountId, { allowInactive: true });
  if (!account) return mobileJson({ messages: [] });
  const db = waDb();
  const { data: convo, error: convoError } = await db.from(WA.conversations).select("id").eq("id", conversationId).eq("whatsapp_account_id", account.id).maybeSingle();
  if (isMissingTable(convoError)) return mobileJson({ messages: [] });
  if (!convo) return mobileError("That conversation is not available.", 404);
  const { data, error } = await db.from(WA.messages)
    .select("id,conversation_id,direction,message_type,body,status,error_message,created_at,media_id")
    .eq("whatsapp_account_id", account.id).eq("conversation_id", conversationId)
    .order("created_at", { ascending: true }).limit(500);
  if (error) return mobileError("The conversation could not be read.", 500);
  const mediaIds = [...new Set((data ?? []).map((m) => m.media_id).filter(Boolean))] as string[];
  const media = mediaIds.length
    ? (await db.from(WA.media).select("id,cdn_url,file_name,meta_media_id").eq("whatsapp_account_id", account.id).in("id", mediaIds)).data ?? []
    : [];
  const mediaById = new Map(media.map((m) => [m.id as string, m]));
  return mobileJson({
    messages: (data ?? []).map((m) => {
      const file = m.media_id ? mediaById.get(m.media_id as string) : undefined;
      // A customer's file lives in Meta's store: the app reads it through the proxy with its own token.
      const url = file
        ? ((file.cdn_url as string) || (file.meta_media_id ? `/api/mobile/marketing/whatsapp/media/${file.id}?accountId=${encodeURIComponent(account.id)}` : ""))
        : "";
      return {
        id: String(m.id), conversationId: String(m.conversation_id), direction: m.direction, type: m.message_type,
        body: m.body ?? "", status: m.status, error: m.error_message ?? "",
        mediaUrl: url || null, mediaName: (file?.file_name as string) || (url ? "Attachment" : null),
        createdAt: String(m.created_at),
      };
    }),
  });
}

/** ?part=state&accountId=&from=&to= (the module payload) or ?part=messages&accountId=&conversationId= */
export async function GET(request: NextRequest) {
  const user = await signIn(request);
  if (user instanceof Response) return user;
  const params = request.nextUrl.searchParams;
  const raw = params.get("accountId");
  const accountId = raw && raw !== "null" ? raw : null;
  if (params.get("part") === "messages") {
    try { return await messages(user, accountId, params.get("conversationId") ?? ""); }
    catch (e) { return e instanceof WaError && e.status === 503 ? mobileJson({ messages: [] }) : failed(e, "The conversation could not be read."); }
  }
  try {
    const wa = await requireWaUser(user);
    const state = await loadWaState(wa, { accountId, from: params.get("from") ?? undefined, to: params.get("to") ?? undefined });
    return mobileJson({ state });
  } catch (e) {
    if (e instanceof WaError && e.status === 503) return mobileJson({ state: { ...EMPTY_STATE, notice: e.message } });
    return failed(e, "WhatsApp Marketing could not be loaded.");
  }
}

/** Same CDN ticket as app/api/whatsapp/media/ticket, in the fields the app's uploader sends. */
async function ticket(user: MobileUser, body: Body) {
  await requireWaUser(user);
  const account = await requireWaAccount(text(body.accountId) || null);
  if (!account) return mobileError("Connect a WhatsApp account first.", 409);
  const mime = text(body.mime);
  const size = Number(body.size ?? 0);
  const limit = mediaKindFor(mime);
  if (!limit) return mobileError(`WhatsApp does not accept ${mime || "that file type"}. Allowed: ${MEDIA_LIMITS.map((m) => m.kind).join(", ")}.`, 415);
  if (!size || size > limit.maxBytes) return mobileError(`A ${limit.kind} must be ${Math.round(limit.maxBytes / (1024 * 1024))} MB or smaller.`, 413);
  const url = process.env.CDN_UPLOAD_URL;
  const secret = process.env.CDN_UPLOAD_SIGNING_SECRET;
  if (!url || !secret || new URL(url).protocol !== "https:") return mobileError("File uploads are not configured yet.", 503);
  const oneOffId = randomUUID();
  const expires = Math.floor(Date.now() / 1000) + 5 * 60;
  const nonce = randomUUID();
  const signature = createHmac("sha256", secret).update(`${account.id}|${oneOffId}|${nonce}|${expires}`).digest("hex");
  return mobileJson({ kind: limit.kind, url: new URL(url).toString(), fields: { lead_id: account.id, assignment_id: oneOffId, nonce, expires: String(expires), signature } });
}

// The web's own actions, each run as the signed-in person. Their inputs are checked inside the actions.
/* eslint-disable @typescript-eslint/no-explicit-any */
const ACTIONS: Record<string, (b: Body, u: MobileUser) => Promise<{ ok: boolean; message?: string } & Record<string, unknown>>> = {
  "list-accounts": (_b, u) => waListAccounts(u),
  "add-account": (b, u) => waAddAccount(b.input as any, u),
  "update-account": (b, u) => waUpdateAccount(text(b.accountId), (b.patch ?? {}) as any, u),
  "test-account": (b, u) => waTestAccount(text(b.accountId), u),
  "sync-templates": (b, u) => waSyncTemplates(text(b.accountId), u),
  "save-campaign": (b, u) => waSaveCampaign(b.input as any, u),
  "run-campaign": (b, u) => waRunCampaign(b.input as any, u),
  "campaign-state": (b, u) => waSetCampaignState(b.input as any, u),
  "set-consent": (b, u) => waSetConsent(b.input as any, u),
  "send-message": (b, u) => waSendChatMessage(b.input as any, u),
  "send-template": (b, u) => waSendChatTemplate(b.input as any, u),
  "register-media": (b, u) => waRegisterMedia(b.input as any, u),
  "mark-read": (b, u) => waMarkRead(b.input as any, u),
  "create-template": (b, u) => waCreateTemplate(b.input as any, u),
  "start-chat": (b, u) => waStartChat(b.input as any, u),
  "save-rate": (b, u) => waSaveRate(b.input as any, u),
  "delete-rate": (b, u) => waDeleteRate(b.input as any, u),
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** { action, ... }: "ticket" for a media upload, or one of ACTIONS with its input. */
export async function POST(request: NextRequest) {
  const user = await signIn(request);
  if (user instanceof Response) return user;
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return mobileError("Invalid request body.");
  const action = text(body.action);
  try {
    if (action === "ticket") return await ticket(user, body);
    const run = ACTIONS[action];
    if (!run) return mobileError("Unknown action.");
    if (action !== "list-accounts" && action !== "update-account" && action !== "test-account" && action !== "sync-templates" && (!body.input || typeof body.input !== "object")) return mobileError("Invalid request body.");
    const { ok, message, ...rest } = await run(body, user);
    return ok ? mobileJson({ ...rest, message: message ?? "" }) : mobileError(message || "That did not work. Try again.");
  } catch (e) {
    return failed(e, "Something went wrong. Try again.");
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
