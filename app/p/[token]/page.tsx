// The page a lead opens from "See all their stories": the video and review photos picked for them, then more
// stories from business owners. Public on purpose (the lead has no login); it only ever shows what was sent
// under this link, and records that it was opened so the CRM learns what works.
import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { database } from "@mm/lib/db";

export const metadata: Metadata = { title: "Stories from business owners", robots: { index: false, follow: false } };

type A = { id: number; kind: string; person: string; headline: string | null; image_path: string | null; video_link: string | null };
const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|slackbot|whatsapp|linkedin|barracuda|proofpoint|mimecast|scanner|python-requests|curl\//i;
const yt = (l?: string | null) => (l ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? "";

async function Stories({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Link previews (WhatsApp, LinkedIn, mail scanners) fetch the page too; only a person's visit counts as viewed.
  const bot = BOT_UA.test((await headers()).get("user-agent") ?? "");
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(token)) return <Missing />;
  const db = database();
  const [send] = await db.query<{ id: number; lead_id: string; asset_ids: number[]; situation: string; industry: string | null; first: string | null; product: string | null }>(
    `update proof_sends s set viewed_at = case when $2 then s.viewed_at else coalesce(s.viewed_at, now()) end from public.leads l
      where s.token = $1 and l.id = s.lead_id
      returning s.id, s.lead_id::text, s.asset_ids, s.situation, s.industry, l.first_name first,
        (select p.code from public.lead_product_assignments a join public.lead_products p on p.id = a.product_id where a.id = s.assignment_id) product`, [token, bot]).catch(() => []);
  if (!send) return <Missing />;
  const picked = await db.query<A>(`select id, kind, person, headline, image_path, video_link from proof_assets where id = any($1::int[])`, [send.asset_ids]);
  const order = new Map(send.asset_ids.map((id, i) => [id, i]));
  picked.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const more = await db.query<A>(`select id, kind, person, headline, image_path, video_link from proof_assets where active and kind <> 'video' and not (id = any($1::int[]))
    order by md5(id::text || $2) limit 8`, [send.asset_ids, token]);
  // Two more testimonial videos from the same niche, when there are any.
  const moreVideos = send.industry ? await db.query<A>(`select id, kind, person, headline, image_path, video_link from proof_assets
    where active and kind = 'video' and $1 = any(industries) and not (id = any($2::int[])) order by quality desc, md5(id::text || $3) limit 2`, [send.industry, send.asset_ids, token]) : [];
  const [rating] = await db.query<{ value: string }>(`select value from proof_settings where key = 'google_rating_line'`).catch(() => []);
  const bss = /^BSS/i.test(send.product ?? "");
  const [set] = await db.query<{ register_link: string | null }>(`select register_link from session_auto_settings where program = $1`, [bss ? "BSSO" : "PSO"]).catch(() => []);
  const register = set?.register_link || (bss ? "https://businessscaleupshastra.com" : "https://productivityshastra.com/register");
  const videos = [...picked, ...moreVideos].filter((a) => a.kind === "video" && yt(a.video_link));
  const reviews = [...picked.filter((a) => a.kind !== "video"), ...more].filter((a) => a.image_path);
  return <main className="pp">
    <header className="pp-h">
      <p className="pp-eyebrow">No Gyaan Only Gain</p>
      <h1>{send.first ? `${send.first}, here` : "Here"} is what business owners like you say</h1>
      {rating?.value && <p className="pp-rating"><span aria-hidden="true">★★★★★</span> {rating.value}</p>}
    </header>
    {videos.map((v) => <section key={v.id} className="pp-video">
      <div className="pp-frame"><iframe src={`https://www.youtube-nocookie.com/embed/${yt(v.video_link)}?rel=0`} title={`${v.person} shares their story`} allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowFullScreen /></div>
      <p><b>{v.person}</b>{v.headline ? ` · ${v.headline}` : ""}</p>
    </section>)}
    <section className="pp-grid">{reviews.map((r) => <figure key={r.id}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={r.image_path!} alt={`${r.person}'s ${r.kind === "linkedin_review" ? "LinkedIn" : "Google"} review`} loading="lazy" />
      <figcaption>{r.person}{r.kind === "linkedin_review" ? " · LinkedIn" : " · Google"}</figcaption>
    </figure>)}</section>
    <footer className="pp-f"><a className="pp-cta" href={register}>{bss ? "Reserve your seat for Business Scale-Up Shastra" : "Reserve your seat for Productivity Shastra"}</a></footer>
  </main>;
}

function Missing() {
  return <main className="pp"><header className="pp-h"><h1>This link has expired</h1><p>Ask the person who sent it for a new one.</p></header></main>;
}

const CSS = `
body{background:#F4EFE3;margin:0}
.pp{max-width:880px;margin:0 auto;padding:28px 16px 48px;font-family:Arial,Helvetica,sans-serif;color:#22302A}
.pp-h{text-align:center;margin-bottom:22px}.pp-h h1{font-size:28px;line-height:1.25;margin:6px 0 10px;color:#1F6B45}
.pp-eyebrow{margin:0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#8A6D1A;font-weight:700}
.pp-rating{margin:0;font-size:15px}.pp-rating span{color:#C9A227;letter-spacing:2px}
.pp-video{background:#FFFDF7;border-radius:16px;border-top:4px solid #C9A227;padding:14px;margin-bottom:18px;box-shadow:0 6px 24px rgba(31,107,69,.08)}
.pp-video p{margin:10px 2px 2px;font-size:15px}.pp-frame{position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#16251C}
.pp-frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.pp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}
.pp-grid figure{margin:0;background:#FFFDF7;border:1px solid #E6DCC3;border-radius:14px;overflow:hidden}
.pp-grid img{display:block;width:100%;height:auto}.pp-grid figcaption{padding:8px 12px;font-size:13px;color:#5A6B61}
.pp-f{text-align:center;margin-top:26px}.pp-cta{display:inline-block;background:#1F6B45;color:#FAF6EC;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px}
@media (max-width:520px){.pp-h h1{font-size:22px}.pp-grid{grid-template-columns:1fr}}`;

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return <><style>{CSS}</style><Suspense fallback={<main className="pp" />}><Stories params={params} /></Suspense></>;
}
