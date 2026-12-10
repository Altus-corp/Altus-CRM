// The Meta webhook. Public by necessity — Meta calls it with no session — so it authenticates the
// CALLER instead: GET with the verify token, POST with the app-secret signature over the raw body.
//
// Neither the URL nor the tokens are hardcoded: the URL is wherever this route is deployed, and
// WHATSAPP_WEBHOOK_VERIFY_TOKEN / WHATSAPP_APP_SECRET come from the environment.
//
// Meta retries any non-200, so this handler answers 200 as soon as the payload is safely stored, even if
// processing it then fails — the stored event can be reprocessed, whereas a retry storm cannot be undone.
import { webhookVerifyToken } from "@/app/lib/whatsapp/config";
import { waDb } from "@/app/lib/whatsapp/db";
import { WA } from "@/app/lib/whatsapp/config";
import {
  accountForPhoneNumberId, eventTypeOf, firstPhoneNumberId, processPayload, storeEvent, verifySignature,
  type WebhookPayload,
} from "@/app/lib/whatsapp/webhook";

/** Meta's subscription handshake. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  const expected = webhookVerifyToken();
  if (!expected) return new Response("Webhook verify token is not configured.", { status: 503 });
  if (mode !== "subscribe" || token !== expected) return new Response("Forbidden", { status: 403 });
  // Meta requires the challenge echoed back as plain text.
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: Request) {
  // The raw body, byte for byte: the signature is computed over exactly what was sent, so it must not be
  // parsed and re-serialised first.
  const rawBody = await request.text();
  const check = verifySignature(rawBody, request.headers.get("x-hub-signature-256"));
  if (!check.ok) {
    const status = check.reason === "not-configured" ? 503 : 401;
    // Nothing is stored for an unverified request — otherwise anyone with the URL could fill the table.
    return Response.json({ ok: false, error: `Signature ${check.reason}.` }, { status });
  }

  let payload: WebhookPayload;
  try { payload = JSON.parse(rawBody) as WebhookPayload; }
  catch { return Response.json({ ok: true, ignored: "unparseable" }); }

  const phoneNumberId = firstPhoneNumberId(payload);
  const account = await accountForPhoneNumberId(phoneNumberId);
  const eventId = await storeEvent({
    rawBody, payload, phoneNumberId, accountId: account?.id ?? null, eventType: eventTypeOf(payload),
  });
  if (!eventId) return Response.json({ ok: true, duplicate: true });   // already received
  if (!account) {
    // Stored for diagnosis, applied to nothing: an event whose phone_number_id is not connected must
    // never be attributed to another account.
    await waDb().from(WA.webhookEvents).update({ processed_at: new Date().toISOString(), error: "No connected account for this phone_number_id." }).eq("id", eventId);
    return Response.json({ ok: true, unmatched: true });
  }

  try {
    const result = await processPayload(account, payload);
    await waDb().from(WA.webhookEvents).update({
      processed_at: new Date().toISOString(), error: result.errors.join(" · ").slice(0, 500),
    }).eq("id", eventId);
    return Response.json({ ok: true, ...result });
  } catch (e) {
    await waDb().from(WA.webhookEvents).update({
      error: (e instanceof Error ? e.message : "Processing failed.").slice(0, 500),
    }).eq("id", eventId);
    // Still 200: the payload is stored, and a retry would only duplicate work we have already recorded.
    return Response.json({ ok: true, stored: true, processed: false });
  }
}
