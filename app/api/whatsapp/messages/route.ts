// One conversation's thread. Loaded on demand rather than with the module payload — message history is
// the one part of this module that grows without bound.
import { WA } from "@/app/lib/whatsapp/config";
import { isMissingTable, waDb } from "@/app/lib/whatsapp/db";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";

export async function GET(request: Request) {
  try {
    await requireWaUser();
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId") ?? "";
    if (!conversationId) return Response.json({ ok: false, error: "No conversation requested." }, { status: 400 });
    const account = await requireWaAccount(url.searchParams.get("accountId"), { allowInactive: true });
    if (!account) return Response.json({ ok: true, messages: [] });
    const db = waDb();
    // The conversation must belong to the resolved account: a conversation id from another account
    // returns 404 here rather than its messages.
    const { data: convo, error: convoError } = await db.from(WA.conversations).select("id").eq("id", conversationId).eq("whatsapp_account_id", account.id).maybeSingle();
    if (isMissingTable(convoError)) return Response.json({ ok: true, messages: [] });
    if (!convo) return Response.json({ ok: false, error: "That conversation is not available." }, { status: 404 });

    const { data, error } = await db.from(WA.messages)
      .select("id,conversation_id,direction,message_type,body,status,error_message,created_at,media_id")
      .eq("whatsapp_account_id", account.id).eq("conversation_id", conversationId)
      .order("created_at", { ascending: true }).limit(500);
    if (error) return Response.json({ ok: false, error: "The conversation could not be read." }, { status: 500 });
    const mediaIds = [...new Set((data ?? []).map((m) => m.media_id).filter(Boolean))] as string[];
    const media = mediaIds.length
      ? (await db.from(WA.media).select("id,cdn_url,file_name,meta_media_id").eq("whatsapp_account_id", account.id).in("id", mediaIds)).data ?? []
      : [];
    const mediaById = new Map(media.map((m) => [m.id as string, m]));
    return Response.json({
      ok: true,
      messages: (data ?? []).map((m) => {
        const file = m.media_id ? mediaById.get(m.media_id as string) : undefined;
        // An attachment the CRM uploaded has a public CDN URL. One the customer sent lives in Meta's
        // media store, so it is served through the proxy route instead — the token stays on the server.
        const url = file
          ? ((file.cdn_url as string) || (file.meta_media_id ? `/api/whatsapp/media/${file.id}?accountId=${encodeURIComponent(account.id)}` : ""))
          : "";
        return {
          id: String(m.id), conversationId: String(m.conversation_id), direction: m.direction, type: m.message_type,
          body: m.body ?? "", status: m.status, error: m.error_message ?? "",
          mediaUrl: url || null, mediaName: (file?.file_name as string) || (url ? "Attachment" : null),
          createdAt: String(m.created_at),
        };
      }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof WaError) return e.status === 503 ? Response.json({ ok: true, messages: [] }) : Response.json({ ok: false, error: e.message }, { status: e.status });
    return Response.json({ ok: false, error: "The conversation could not be read." }, { status: 500 });
  }
}
