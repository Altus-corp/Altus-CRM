// Open/click tracking for emails sent by Marketing Manager + the per-campaign open & click report
// (which also includes opens/clicks imported from the Kartik Campaign Tracker).
import { randomBytes } from "node:crypto";
import type { Sql } from "@mm/lib/db";

export const newToken = () => randomBytes(12).toString("base64url");

/** Rewrites http(s) links through /api/track/click and appends a 1×1 open pixel. */
/** A tracking base recipients can actually reach (https/http on a public host). Local/private hosts → null. */
export function publicBase(base: string | null | undefined): string | null {
  try {
    const u = new URL(String(base ?? "").trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h === "0.0.0.0" || h === "::1" || h === "[::1]" || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return null;
    return u.toString().replace(/\/$/, "");
  } catch { return null; }
}

/** Rewrites links + adds the open pixel. Leaves the email untouched when the base URL is not publicly reachable,
 *  so a local setup never sends dead 127.0.0.1 links to real recipients. */
export function instrument(html: string, base: string, token: string) {
  const b = publicBase(base);
  if (!b) return html;
  const linked = html.replace(/href=(["'])(https?:\/\/[^"']+)\1/gi, (_all, q: string, url: string) =>
    `href=${q}${b}/api/track/click?t=${token}&amp;u=${encodeURIComponent(url.replace(/&amp;/g, "&"))}${q}`);
  const pixel = `<img src="${b}/api/track/open?t=${token}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0" />`;
  return /<\/body>/i.test(linked) ? linked.replace(/<\/body>/i, pixel + "</body>") : linked + pixel;
}

const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|slackbot|whatsapp|linkedin|barracuda|proofpoint|mimecast|scanner|python-requests|curl\//i;
type Msg = { id: number; contact_id: string | null; sender_account_id: string | null; sent_at: string | null; body_html: string | null };
async function messageByToken(db: Sql, token: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null;
  const [m] = await db.query<Msg>("select id::int,contact_id,sender_account_id,sent_at,body_html from messages where tracking_token=$1 limit 1", [token]);
  return m ?? null;
}
const isBot = (m: Msg, ua: string) => BOT_UA.test(ua) || (!!m.sent_at && Date.now() - new Date(m.sent_at).getTime() < 10000);

export async function recordOpen(db: Sql, token: string, ua: string, ip: string | null) {
  const m = await messageByToken(db, token); if (!m) return false;
  await db.query("insert into events(type,message_id,contact_id,sender_account_id,occurred_at,likely_bot,meta,source) values ('open',$1,$2,$3,now(),$4,$5::jsonb,'mm_pixel')",
    [m.id, m.contact_id, m.sender_account_id, isBot(m, ua), JSON.stringify({ ua: ua.slice(0, 300), ip })]);
  return true;
}
/** Returns the destination only when it is a link that was actually in that email (no open redirect). */
export async function recordClick(db: Sql, token: string, url: string, ua: string, ip: string | null) {
  const m = await messageByToken(db, token); if (!m) return null;
  if (!/^https?:\/\//i.test(url) || !(m.body_html ?? "").includes(encodeURIComponent(url))) return null;
  const [e] = await db.query<{ id: number }>("insert into events(type,message_id,contact_id,sender_account_id,occurred_at,likely_bot,meta,source) values ('click',$1,$2,$3,now(),$4,$5::jsonb,'mm_redirect') returning id::int",
    [m.id, m.contact_id, m.sender_account_id, isBot(m, ua), JSON.stringify({ ua: ua.slice(0, 300), ip, url })]);
  await db.query("insert into link_clicks(event_id,url,via,clicked_at) values ($1,$2,'redirect',now()) on conflict do nothing", [e.id, url]).catch(() => {});
  return url;
}

export type ReportRow = { contact_id: string; name: string | null; email: string; emails_sent: number; first_sent: string | null; opens: number; first_open: string | null; last_open: string | null;
  clicks: number; first_click: string | null; last_click: string | null; bot_events: number; events: { type: string; at: string; url: string | null; bot: boolean; step: number | null; source: string | null }[] };

export async function campaignReport(db: Sql, campaignId: string, opts: { bots?: boolean; onlyEngaged?: boolean; limit?: number } = {}) {
  // Every message of the campaign (Kartik-imported or sent here), then every open/click on those messages.
  // Imported tracker events without a message link are attributed by contact (enrolled in this campaign, after its first send).
  const rows = await db.query<{ contact_id: string; name: string | null; email: string; emails_sent: number; first_sent: string | null; events: ReportRow["events"] | null }>(`
    with msgs as (
      select m.id, m.contact_id, m.sent_at, m.step_no from messages m join enrollments en on en.id=m.enrollment_id
      where en.campaign_id=$1 and m.status='sent' and not m.is_dry_run
    ), people as (
      select contact_id, count(*)::int emails_sent, min(sent_at) first_sent from msgs group by contact_id
    ), ev as (
      select e.contact_id, e.type, e.occurred_at, coalesce(e.meta->>'url', lc.url) url, coalesce(e.likely_bot,false) bot, m.step_no step, e.source
      from events e join msgs m on m.id=e.message_id left join link_clicks lc on lc.event_id=e.id where e.type in ('open','click')
      union all
      select e.contact_id, e.type, e.occurred_at, coalesce(e.meta->>'url', lc.url), coalesce(e.likely_bot,false), null, e.source
      from events e join people p on p.contact_id=e.contact_id left join link_clicks lc on lc.event_id=e.id
      where e.message_id is null and e.type in ('open','click') and e.occurred_at >= p.first_sent
    )
    , agg as (
      select contact_id, json_agg(json_build_object('type',type,'at',occurred_at,'url',url,'bot',bot,'step',step,'source',source) order by occurred_at) events from ev group by contact_id
    )
    select p.contact_id, c.full_name name, c.email::text email, p.emails_sent, p.first_sent, agg.events
    from people p join contacts c on c.id=p.contact_id left join agg on agg.contact_id=p.contact_id`, [campaignId]);
  const out: ReportRow[] = rows.map((r) => {
    const all = r.events ?? []; const ev = opts.bots ? all : all.filter((e) => !e.bot);
    const o = ev.filter((e) => e.type === "open"), k = ev.filter((e) => e.type === "click");
    return { contact_id: r.contact_id, name: r.name, email: r.email, emails_sent: r.emails_sent, first_sent: r.first_sent, opens: o.length, first_open: o[0]?.at ?? null, last_open: o.at(-1)?.at ?? null,
      clicks: k.length, first_click: k[0]?.at ?? null, last_click: k.at(-1)?.at ?? null, bot_events: all.length - all.filter((e) => !e.bot).length, events: ev };
  }).sort((a, b) => b.opens + b.clicks * 10 - (a.opens + a.clicks * 10) || a.email.localeCompare(b.email));
  const recipients = out.length, uo = out.filter((r) => r.opens).length, uc = out.filter((r) => r.clicks).length;
  const summary = { recipients, emails_sent: out.reduce((n, r) => n + r.emails_sent, 0), unique_opens: uo, total_opens: out.reduce((n, r) => n + r.opens, 0), unique_clicks: uc,
    total_clicks: out.reduce((n, r) => n + r.clicks, 0), open_rate: recipients ? uo / recipients : 0, click_rate: recipients ? uc / recipients : 0,
    click_to_open_rate: uo ? uc / uo : 0, bot_events_excluded: opts.bots ? 0 : out.reduce((n, r) => n + r.bot_events, 0) };
  const people = opts.onlyEngaged ? out.filter((r) => r.opens || r.clicks) : out;
  return { campaign_id: campaignId, summary, recipients: people.slice(0, opts.limit ?? 5000), note: "Times are UTC ISO strings; the app shows them in IST. Likely bot/scanner events are excluded unless ?bots=1." };
}
