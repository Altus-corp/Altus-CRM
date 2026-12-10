import "server-only";
// Thin typed wrapper over the Meta WhatsApp Business Cloud API. The ONLY file that sees a decrypted
// access token: every caller passes an account row and gets a result, so a token can never leak into a
// log line, an error message or a response body elsewhere.
import { graphUrl } from "./config";

type GraphErrorBody = { error?: { message?: string; type?: string; code?: number; error_subcode?: number } };

/** Meta's error, with the code kept. The code is what tells a permission problem apart from a bad id,
 * and the raw message ("Need permission on either WhatsApp Business Account…") does not say which. */
export class GraphError extends Error {
  code?: number;
  subcode?: number;
}

/** Turns a Graph failure into something a CRM user can act on. Meta's own wording names no field and
 * suggests no fix, which is why a #100 on a template read looks like a bug in this module. */
export function explainGraphError(e: unknown, action: string): string {
  const message = e instanceof Error ? e.message : "";
  const code = e instanceof GraphError ? e.code : undefined;
  const permission = code === 200 || code === 10 || code === 3
    || (code === 100 && /permission|business account/i.test(message));
  if (permission) {
    return `Meta refused: this access token cannot ${action}. The token needs the `
      + `whatsapp_business_management permission AND the WhatsApp Business Account must be assigned to `
      + `it in Meta Business Settings. Sending messages uses a different permission, which is why `
      + `sending can work while this does not. (Meta: ${message})`;
  }
  if (code === 190) return `Meta refused: the access token is invalid or has expired. Reconnect the account with a fresh token. (Meta: ${message})`;
  if (code === 803 || /does not exist|unsupported get request/i.test(message)) {
    return `Meta could not find that WhatsApp Business Account. Check the WABA ID on the account. (Meta: ${message})`;
  }
  return message || `Meta rejected the request while trying to ${action}.`;
}

async function graph<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(graphUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const payload = (await res.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!res.ok) {
    // Meta echoes parts of the request in errors; only the message is surfaced, never the token.
    const message = payload?.error?.message ?? `Meta API error (${res.status}).`;
    const err = new GraphError(message.replace(/Bearer\s+\S+/gi, "Bearer ***"));
    err.code = payload?.error?.code;
    err.subcode = payload?.error?.error_subcode;
    throw err;
  }
  return payload;
}

export type PhoneNumberInfo = { id: string; display_phone_number?: string; verified_name?: string; quality_rating?: string };

/** Credential check used by "Add account" and "Test connection": proves the token can actually reach
 * this phone number id, and brings back the display number / verified name Meta holds for it. */
export async function verifyPhoneNumber(phoneNumberId: string, token: string) {
  return graph<PhoneNumberInfo>(`${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating`, token);
}

/** Confirms the phone number really belongs to the WABA that was entered (they are separate ids, and a
 * mismatch is the most common setup mistake). */
export async function listWabaNumbers(wabaId: string, token: string) {
  const data = await graph<{ data?: PhoneNumberInfo[] }>(`${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating`, token);
  return data.data ?? [];
}

export type MetaTemplate = { id: string; name: string; language: string; status: string; category: string; components?: unknown[]; rejected_reason?: string };
export async function listTemplates(wabaId: string, token: string) {
  const data = await graph<{ data?: MetaTemplate[] }>(`${encodeURIComponent(wabaId)}/message_templates?limit=200`, token);
  return data.data ?? [];
}

/** A component in the shape Meta's template API expects. Deliberately loose: Meta owns this schema and
 * adds to it, so the builder in templates.ts decides what is sent rather than this type. */
export type TemplateDraftComponent = {
  type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
  format?: "TEXT";
  text?: string;
  example?: Record<string, unknown>;
  buttons?: Record<string, unknown>[];
};
export type CreatedTemplate = { id?: string; status?: string; category?: string };

/** Submits a new template to Meta for review. Requires whatsapp_business_management on the token.
 * Meta is the only approver: what comes back is almost always PENDING, never APPROVED, so nothing here
 * may treat a freshly created template as sendable. */
export async function createTemplate(wabaId: string, token: string, draft: {
  name: string; language: string; category: string; components: TemplateDraftComponent[];
}): Promise<CreatedTemplate> {
  return graph<CreatedTemplate>(`${encodeURIComponent(wabaId)}/message_templates`, token, {
    method: "POST", body: JSON.stringify(draft),
  });
}

/* ------------------------------------------------------------------------------------------------------
 * Sending. Every function below takes the phone number id + token of ONE account and talks only to that
 * account's /messages endpoint, so a send can never leave through a different number than the campaign,
 * conversation or chat it belongs to.
 * ---------------------------------------------------------------------------------------------------- */

export type SendResult = { wamid: string; contactWaId: string };

async function postMessage(phoneNumberId: string, token: string, payload: Record<string, unknown>): Promise<SendResult> {
  const out = await graph<{ messages?: { id?: string }[]; contacts?: { wa_id?: string }[] }>(
    `${encodeURIComponent(phoneNumberId)}/messages`, token, { method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", ...payload }) });
  return { wamid: out.messages?.[0]?.id ?? "", contactWaId: out.contacts?.[0]?.wa_id ?? "" };
}

/** Free-form text. Only valid inside the 24-hour customer-service window — the caller checks that
 * (app/lib/whatsapp/send.ts); Meta would otherwise reject it with a 131047. */
export const sendText = (phoneNumberId: string, token: string, to: string, body: string) =>
  postMessage(phoneNumberId, token, { recipient_type: "individual", to, type: "text", text: { preview_url: true, body } });

export type TemplateComponent = { type: string; parameters?: { type: string; text?: string }[]; sub_type?: string; index?: string };

/** An approved template. The only thing that may be sent outside the 24-hour window. */
export const sendTemplate = (phoneNumberId: string, token: string, to: string, name: string, language: string, components: TemplateComponent[]) =>
  postMessage(phoneNumberId, token, {
    to, type: "template",
    template: { name, language: { code: language }, ...(components.length ? { components } : {}) },
  });

/** Media by Meta media id (what uploadMedia returns). A public link would also work, but an id keeps the
 * CDN URL out of Meta's fetchers and survives a CDN that requires a signed URL. */
export function sendMedia(phoneNumberId: string, token: string, to: string, kind: string, mediaId: string, caption: string, fileName: string) {
  const body: Record<string, unknown> = { id: mediaId };
  if (caption && kind !== "audio") body.caption = caption;
  if (kind === "document" && fileName) body.filename = fileName;
  return postMessage(phoneNumberId, token, { to, type: kind, [kind]: body });
}

/** Blue ticks on the customer's side. Best-effort: a failure here never fails the read itself. */
export async function markRead(phoneNumberId: string, token: string, wamid: string) {
  try { await postMessage(phoneNumberId, token, { status: "read", message_id: wamid }); return true; } catch { return false; }
}

/* --------------------------------- Media ------------------------------------------------------------ */

/** Uploads bytes to the account's own media store and returns Meta's media id. Called server-side with
 * the file fetched from the CRM's CDN, so the browser never holds a Meta token and the CDN stays the one
 * copy of the file (DOCUMENTATION.md — no duplicate media storage). */
export async function uploadMedia(phoneNumberId: string, token: string, bytes: Blob, mime: string, fileName: string) {
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", mime);
  form.set("file", bytes, fileName || "upload");
  const res = await fetch(graphUrl(`${encodeURIComponent(phoneNumberId)}/media`), {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form, cache: "no-store",
  });
  const payload = (await res.json().catch(() => ({}))) as { id?: string } & GraphErrorBody;
  if (!res.ok || !payload.id) throw new Error((payload?.error?.message ?? `Meta rejected the upload (${res.status}).`).replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return payload.id;
}

/** Inbound media arrives as an id only. This resolves it to a short-lived Meta URL; the bytes themselves
 * are streamed by app/api/whatsapp/media/[id], so the token never reaches the browser. */
export async function mediaUrl(mediaId: string, token: string) {
  const out = await graph<{ url?: string; mime_type?: string; file_size?: number }>(`${encodeURIComponent(mediaId)}`, token);
  if (!out.url) throw new Error("That media is no longer available from Meta.");
  return { url: out.url, mime: out.mime_type ?? "application/octet-stream", size: out.file_size ?? 0 };
}

/** Meta's media CDN needs the same bearer token as the Graph API. */
export async function fetchMediaBytes(url: string, token: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) throw new Error("That media could not be downloaded.");
  return { body: await res.arrayBuffer(), mime: res.headers.get("content-type") ?? "application/octet-stream" };
}
