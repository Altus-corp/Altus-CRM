// A video link inside a "what to send" email or page: records the click (so the CRM learns), then opens the video.
// It only ever opens the stored video of a proof item that was sent under this link.
import { database } from "@mm/lib/db";

export async function GET(_r: Request, { params }: { params: Promise<{ token: string; asset: string }> }) {
  const { token, asset } = await params;
  const id = Number(asset);
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(token) || !Number.isInteger(id)) return new Response("Not found", { status: 404 });
  const db = database();
  const [row] = await db.query<{ video_link: string | null }>(
    `with s as (update proof_sends set clicked_at = coalesce(clicked_at, now()) where token = $1 and $2 = any(asset_ids) returning id)
     select a.video_link from proof_assets a where a.id = $2 and exists (select 1 from s)`, [token, id]).catch(() => []);
  const link = row?.video_link ?? "";
  if (!/^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(link)) return Response.redirect(new URL(`/p/${token}`, _r.url), 302);
  return Response.redirect(link, 302);
}
