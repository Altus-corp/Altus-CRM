// Proof-video picture for emails: the video's YouTube thumbnail with a play button on it, so the email shows a
// picture people recognise as a video (mail apps don't play video or run code). Public on purpose, because mail
// apps fetch it without signing in; it only ever fetches YouTube's own thumbnail for a valid 11-character video id.
import { ImageResponse } from "next/og";

const W = 640, H = 360;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = raw.replace(/\.(png|jpg)$/i, "");
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return new Response("Not found", { status: 404 });
  // hqdefault always exists; maxresdefault is sharper but missing on some videos.
  let src = `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
  const head = await fetch(src, { method: "HEAD" }).catch(() => null);
  if (!head || !head.ok) src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  const img = await fetch(src).catch(() => null);
  if (!img || !img.ok) return new Response("Not found", { status: 404 });
  const dataUrl = `data:image/jpeg;base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
  return new ImageResponse(
    <div style={{ width: W, height: H, display: "flex", position: "relative", background: "#16251C" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dataUrl} width={W} height={H} style={{ width: W, height: H, objectFit: "cover" }} alt="" />
      <div style={{ position: "absolute", left: 0, top: 0, width: W, height: H, display: "flex", background: "linear-gradient(180deg, rgba(22,37,28,0) 55%, rgba(22,37,28,0.45) 100%)" }} />
      <div style={{ position: "absolute", left: W / 2 - 44, top: H / 2 - 44, width: 88, height: 88, borderRadius: 44, background: "rgba(250,246,236,0.95)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 8px 24px rgba(0,0,0,0.35)" }}>
        <div style={{ width: 0, height: 0, marginLeft: 8, borderTop: "18px solid transparent", borderBottom: "18px solid transparent", borderLeft: "30px solid #1F6B45", display: "flex" }} />
      </div>
    </div>,
    { width: W, height: H, headers: { "Cache-Control": "public, max-age=2592000, s-maxage=2592000, immutable" } },
  );
}
