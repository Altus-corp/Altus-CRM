// "What to send next" (NGOG): for one lead, works out where they are (new lead, registered, follow-up after a
// call, no answer, missed the session, thinking it over, meeting set, not spoken in 90+ days, client), picks
// the proof that fits them (an industry video, two Google reviews, one LinkedIn review, the Google rating) and
// orders the 3 ready messages per channel. It learns: every send is logged (marketing.proof_sends), and the
// scoring run (scoreProofSends) credits a message and its proof when the lead opens, views, clicks or moves
// forward. Picks use Thompson sampling on those counts, so what works gets picked more, while new options
// still get tried.
import { createHash, randomBytes } from "node:crypto";
import { database } from "@mm/lib/db";

export type Situation = "new_lead" | "registered" | "follow_up" | "no_answer" | "missed_session" | "considering" | "meeting_set" | "reconnect" | "client" | "blocked";
export const SITUATION_LABEL: Record<Situation, string> = {
  new_lead: "New lead, not spoken yet", registered: "Registered for the session", follow_up: "Follow-up after a call",
  no_answer: "Called, no answer", missed_session: "Missed the session", considering: "Thinking it over",
  meeting_set: "Meeting or demo booked", reconnect: "Not spoken in 90+ days", client: "Client", blocked: "Don't send",
};

export type LeadFacts = {
  leadId: string; assignmentId: string; first: string; name: string; email: string; phone: string; company: string;
  product: string; stage: string; resolution: string; createdAt: string; source: string;
  lastCallAt: string | null; calls: number; lastConnectedAt: string | null; eventDate: string | null;
  callSummary: string | null; text: string; // everything we know about their business, for industry matching
};

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const days = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : Infinity);

/** Where the lead is, from their last call outcome, life cycle stage, dates and source. */
export function situationFor(f: LeadFacts): { key: Situation; why: string } {
  const r = norm(f.resolution), s = norm(f.stage);
  const has = (...w: string[]) => w.some((x) => r.includes(x));
  if (has("not interested", "dnd", "lost", "wrong number", "don't follow", "dont follow")) return { key: "blocked", why: `Marked "${f.resolution}"` };
  if (has("won", "already client", "agreement signed", "delivered", "already done", "graduate")) return { key: "client", why: `Marked "${f.resolution}"` };
  const lastTouch = Math.min(days(f.lastCallAt), days(f.createdAt));
  if (lastTouch >= 90) return { key: "reconnect", why: f.lastCallAt ? `Last call ${Math.round(days(f.lastCallAt))} days ago` : `Added ${Math.round(days(f.createdAt))} days ago, never called` };
  if (has("demo scheduled", "meeting scheduled")) return { key: "meeting_set", why: `Marked "${f.resolution}"` };
  if (has("did not attend", "invite again", "abandoned", "meeting cancelled") || s.includes("did not attend") || s.includes("not attended")) return { key: "missed_session", why: f.resolution ? `Marked "${f.resolution}"` : `Stage ${f.stage}` };
  if (has("pitched", "demo done", "meeting done", "proposal", "negotiation", "agreement sent", "verbal", "tentative") || s.includes("attended") || s.startsWith("post ")) return { key: "considering", why: f.resolution ? `Marked "${f.resolution}"` : `Stage ${f.stage}` };
  if (has("registered") || ((s.startsWith("pre ") || s.startsWith("during ")) && f.eventDate && days(f.eventDate) <= 0.5)) return { key: "registered", why: f.eventDate ? `Session on ${new Date(f.eventDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : `Marked "${f.resolution}"` };
  if (has("ringing", "busy", "did not pick")) return { key: "no_answer", why: `Last call: ${f.resolution}` };
  if (has("follow up", "call back", "get back", "call for next")) return { key: "follow_up", why: `Last call: ${f.resolution}` };
  if (!f.calls) return { key: "new_lead", why: f.source ? `New lead from ${f.source.replace(/_/g, " ")}` : "New lead, not called yet" };
  const cs = norm(f.callSummary);
  if (cs && /(not interested|don't call|do not call)/.test(cs)) return { key: "blocked", why: "The last call says not interested" };
  return { key: f.lastConnectedAt ? "follow_up" : "no_answer", why: f.lastConnectedAt ? "Spoke on the last call" : "Last call didn't connect" };
}

/** Which set of messages a product uses: the sessions (PSO, BSSO, PS, BSS), Ambassadors, or consulting
 * (Retainer, Altus OS, Keynote and enquiries from mananvasa.com and altuscorp.in). */
export type Track = "session" | "ambassador" | "consulting";
export const trackFor = (product: string): Track => (/^AMBASSADOR$/i.test(product) ? "ambassador" : /^(RETAINER|ALTUS_OS|OS|KEYNOTE)$/i.test(product) ? "consulting" : "session");
export const programFor = (product: string) => {
  const t = trackFor(product);
  if (t === "ambassador") return { key: "AMB" as const, track: t, name: "the Ambassador program", settings: "" };
  if (t === "consulting") return { key: "CONS" as const, track: t, name: /KEYNOTE/i.test(product) ? "a keynote session" : /OS/i.test(product) ? "Altus OS" : "business consulting", settings: "" };
  return /^BSS/i.test(product) ? { key: "BSS" as const, track: t, name: "Business Scale-Up Shastra", settings: "BSSO" } : { key: "PSO" as const, track: t, name: "Productivity Shastra", settings: "PSO" };
};
// Moments a track has no messages of its own for use another of its messages.
const FALLBACK: Record<string, string> = { registered: "follow_up", missed_session: "follow_up", meeting_set: "follow_up", blocked: "follow_up" };

// ---------- learning ----------
/** A stable random number in [0,1) for this lead, day and arm, so the screen doesn't reshuffle on every click. */
function rand(seed: string) { const h = createHash("sha256").update(seed).digest(); return h.readUInt32BE(0) / 2 ** 32; }
/** One draw from Beta(a, b) using two seeded gamma draws (Marsaglia and Tsang). */
function betaDraw(a: number, b: number, seed: string) {
  let i = 0; const u = () => Math.min(1 - 1e-12, Math.max(1e-12, rand(seed + ":" + i++)));
  const normal = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  const gamma = (k: number): number => {
    if (k < 1) return gamma(k + 1) * Math.pow(u(), 1 / k);
    const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (let n = 0; n < 50; n++) { const x = normal(), v = Math.pow(1 + c * x, 3); if (v > 0 && Math.log(u()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
    return k;
  };
  const x = gamma(a), y = gamma(b); return x / (x + y);
}
type Stat = { trials: number; wins: number };
const draw = (st: Stat | undefined, seed: string) => betaDraw(1 + (st?.wins ?? 0), 1 + Math.max(0, (st?.trials ?? 0) - (st?.wins ?? 0)), seed);

// ---------- data ----------
export type Asset = { id: number; kind: "google_review" | "linkedin_review" | "video"; person: string; headline: string | null; body: string | null; rating: number | null; image_path: string | null; thumb_path: string | null; video_link: string | null; industries: string[]; quality: number };
export type QuickMessage = { id: number; track: string; situation: string; channel: "email" | "whatsapp"; variant: number; name: string; subject: string | null; body: string };
type Niche = { value: string; match_words: string | null; pso_line: string | null; bss_line: string | null; video_name: string | null; video_link: string | null };

// The review photos and videos ship with the code (public/proof, app/lib/proof/assets-seed.json, made by
// scripts/proof-library/build.py from the review photos). The first request after a new version fills
// marketing.proof_assets, matched by source_file, so a fresh database (a new server, the VPS) gets them too;
// admins' hide/show and industry changes stay as they are.
let seeded: Promise<void> | null = null;
async function ensureSeeded() {
  const db = database();
  const { default: seed } = await import("./assets-seed.json");
  const [cur] = await db.query<{ value: string }>(`select value from proof_settings where key = 'assets_seed_version'`);
  if (cur?.value === seed.version) return;
  await db.transaction(async (tx) => {
    for (const a of seed.assets as (Omit<Asset, "id"> & { source_file: string; position: number })[]) {
      await tx.query(`insert into proof_assets (kind, person, headline, body, rating, image_path, thumb_path, video_link, industries, quality, source_file, position)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        on conflict (source_file) do update set person = excluded.person, headline = excluded.headline, body = excluded.body, rating = excluded.rating,
          image_path = excluded.image_path, thumb_path = excluded.thumb_path, video_link = excluded.video_link, quality = excluded.quality, position = excluded.position`,
        [a.kind, a.person, a.headline, a.body, a.rating, a.image_path, a.thumb_path, a.video_link, a.industries, a.quality, a.source_file, a.position]);
    }
    await tx.query(`insert into proof_settings (key, value) values ('assets_seed_version', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [seed.version]);
  });
}

export async function loadLibrary() {
  const db = database();
  if (!seeded) seeded = ensureSeeded().catch((e) => { seeded = null; throw e; });
  await seeded;
  const [assets, messages, niches, stats, settings, rating] = await Promise.all([
    db.query<Asset>(`select id, kind, person, headline, body, rating, image_path, thumb_path, video_link, industries, quality from proof_assets where active order by position, id`),
    db.query<QuickMessage>(`select id, track, situation, channel, variant, name, subject, body from quick_messages where active order by track, situation, channel, variant`),
    db.query<Niche>(`select value, match_words, pso_line, bss_line, video_name, video_link from template_niche_proof order by position, id`),
    db.query<{ arm_type: string; arm_id: number; context: string; trials: number; wins: number }>(`select arm_type, arm_id, context, trials, wins from reco_stats`),
    db.query<{ program: string; register_link: string | null; next_date: string | null; session_time: string | null }>(`select program, register_link, next_date::text, session_time from session_auto_settings`).catch(() => []),
    db.query<{ value: string }>(`select value from proof_settings where key = 'google_rating_line'`).catch(() => []),
  ]);
  const statMap = new Map(stats.map((s) => [`${s.arm_type}:${s.arm_id}:${s.context}`, { trials: Number(s.trials), wins: Number(s.wins) }]));
  return { assets, messages, niches, statMap, settings, ratingLine: rating[0]?.value ?? "" };
}
export type Library = Awaited<ReturnType<typeof loadLibrary>>;

function nicheFor(text: string, niches: Niche[]) {
  const t = norm(text); if (!t) return null;
  return niches.find((n) => (n.match_words ?? "").split(",").map((w) => w.trim().toLowerCase()).filter((w) => w.length > 2).some((w) => t.includes(w))) ?? null;
}

export type Plan = {
  situation: Situation; moment: string; why: string; program: ReturnType<typeof programFor>; industry: string | null;
  proof: Asset[]; proofLine: string; email: (QuickMessage & { score: number })[]; whatsapp: (QuickMessage & { score: number })[];
  sentBefore: number[];
};

/** Everything the CRM shows for one lead: where they are, the proof to send, and the messages in the order to try. */
export function planFor(f: LeadFacts, lib: Library, sentBefore: { asset_ids: number[] }[]): Plan {
  const { key, why } = situationFor(f);
  const program = programFor(f.product);
  const niche = nicheFor(f.text, lib.niches);
  const industry = niche?.value ?? null;
  const day = new Date().toISOString().slice(0, 10);
  const seen = new Set(sentBefore.flatMap((s) => s.asset_ids));
  // Learning is kept per moment (per track and moment for Ambassadors and consulting) and per moment and niche.
  const moment = program.track === "session" ? key : `${program.track}/${key}`;
  const ctxs = [moment, industry ? `${moment}|${industry}` : ""].filter(Boolean);
  const score = (type: string, id: number) => Math.max(...ctxs.map((c) => draw(lib.statMap.get(`${type}:${id}:${c}`), `${f.leadId}:${day}:${type}:${id}:${c}`)));
  const indText = norm([industry, niche?.match_words].join(" "));
  // Their own niche comes first (worth more than any learning score); learning then orders within the niche.
  const fits = (a: Asset) => (industry && a.industries.includes(industry) ? 1 : 0) + (indText && a.headline && indText.split(/[ ,]+/).some((w) => w.length > 3 && norm(a.headline).includes(w)) ? 0.3 : 0);
  const rank = (kind: Asset["kind"]) => lib.assets.filter((a) => a.kind === kind)
    .map((a) => ({ a, s: score("asset", a.id) + fits(a) + a.quality / 400 - (seen.has(a.id) ? 0.6 : 0) }))
    .sort((x, y) => y.s - x.s).map((x) => x.a);
  const videos = rank("video");
  const nicheVideo = niche?.video_link ? videos.find((v) => v.video_link === niche.video_link && !seen.has(v.id)) : undefined;
  const proof = [nicheVideo ?? videos[0], ...rank("google_review").slice(0, 2), ...rank("linkedin_review").slice(0, 1)].filter(Boolean) as Asset[];
  const proofLine = (program.key === "BSS" ? niche?.bss_line : niche?.pso_line) || (niche?.pso_line ?? "") || "Business owners across 200+ industries have used this to grow without working longer hours.";
  const forTrack = lib.messages.filter((m) => (m.track ?? "session") === program.track);
  const has = (sit: string) => forTrack.some((m) => m.situation === sit);
  const use = key !== "blocked" && has(key) ? key : has(FALLBACK[key] ?? "") ? FALLBACK[key] : "follow_up";
  const msgs = (ch: "email" | "whatsapp") => forTrack.filter((m) => m.channel === ch && m.situation === use)
    .map((m) => ({ ...m, score: score("message", m.id) })).sort((x, y) => y.score - x.score);
  return { situation: key, moment, why, program, industry, proof, proofLine, email: msgs("email"), whatsapp: msgs("whatsapp"), sentBefore: [...seen] };
}

// ---------- rendering ----------
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// On a preview build the files under /proof only exist on that preview, so point there.
const previewBase = () => process.env.VERCEL_ENV === "preview" && process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : "";
export const appBase = () => (previewBase() || (process.env.APP_URL ?? "").trim().replace(/^APP_URL=/i, "").trim() || "https://crm.altuscorp.in").replace(/\/+$/, "");
const ytId = (link?: string | null) => (link ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? "";
export const newSendToken = () => randomBytes(9).toString("base64url");

export type Fill = { first_name: string; Program: string; Session_Line: string; Register_Link: string; Proof_Line: string; Rating_Line: string; Proof_Link: string; My_Name: string; My_Phone: string };
export function fillValues(f: LeadFacts, plan: Plan, lib: Library, me: { name: string; phone: string }, token: string): Fill {
  const set = lib.settings.find((s) => s.program === plan.program.settings);
  const when = f.eventDate ? new Date(f.eventDate) : set?.next_date ? new Date(set.next_date) : null;
  const dateText = when && when.getTime() > Date.now() - 86_400_000 ? when.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }) : "";
  return {
    first_name: f.first || "there", Program: plan.program.name,
    Session_Line: dateText ? `It is on ${dateText}${set?.session_time ? ` at ${set.session_time}` : ""}.` : "",
    Register_Link: set?.register_link || (plan.program.key === "BSS" ? "https://businessscaleupshastra.com" : plan.program.track === "session" ? "https://productivityshastra.com/register" : "https://altuscorp.in"),
    Proof_Line: plan.proofLine, Rating_Line: lib.ratingLine, Proof_Link: `${appBase()}/p/${token}`,
    My_Name: me.name, My_Phone: me.phone,
  };
}
const TAG = /\{\{\s*([A-Za-z_]+)\s*\}\}/g;
export const fillText = (s: string, v: Fill) => s.replace(TAG, (_m, k: string) => (v as Record<string, string>)[k] ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
export const whatsappText = (body: string, v: Fill) => fillText(body, v).replace(/\*\*(.+?)\*\*/g, "*$1*");
export const emailPlain = (body: string, v: Fill) => fillText(body, v).replace(/\*\*(.+?)\*\*/g, "$1");

/** The email as HTML: the message, then the proof (video picture with a play button, review photos), in the
 * cream, gold and green design of the template library. */
export function emailHtml(body: string, v: Fill, proof: Asset[], token: string, preheader = "") {
  const base = appBase();
  const para = (p: string) => {
    let h = escHtml(p).replace(/\*\*(.+?)\*\*/g, '<strong style="color:#1F6B45;">$1</strong>');
    h = h.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:#1F6B45;font-weight:600;">${u.includes("/p/") ? "See their stories" : u.replace(/^https?:\/\//, "")}</a>`);
    return `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#22302A;">${h.replace(/\n/g, "<br>")}</p>`;
  };
  const text = fillText(body, v).split(/\n{2,}/).map(para).join("");
  const go = (a: Asset) => `${base}/p/${token}/go/${a.id}`;
  const video = proof.find((a) => a.kind === "video");
  const reviews = proof.filter((a) => a.kind !== "video" && a.image_path);
  const vid = video && ytId(video.video_link) ? `<tr><td style="padding:0 28px 18px 28px;"><a href="${go(video)}" style="text-decoration:none;display:block;"><img src="${base}/api/email-thumb/${ytId(video.video_link)}" width="544" alt="Play the video: ${escHtml(video.person)}" style="width:100%;max-width:544px;height:auto;border-radius:12px;display:block;border:0;"></a>
    <p style="margin:8px 0 0 0;font-size:14px;color:#1F6B45;font-weight:700;"><a href="${go(video)}" style="color:#1F6B45;text-decoration:none;">&#9654; Watch ${escHtml(video.person)} share their story</a></p></td></tr>` : "";
  const revs = reviews.length ? `<tr><td style="padding:4px 28px 6px 28px;"><p style="margin:0 0 10px 0;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#8A6D1A;font-weight:700;">What business owners say${v.Rating_Line ? " &middot; " + escHtml(v.Rating_Line) : ""}</p></td></tr>` +
    reviews.map((a) => `<tr><td style="padding:0 28px 14px 28px;"><a href="${base}/p/${token}" style="text-decoration:none;display:block;"><img src="${base}${a.image_path}" width="544" alt="${escHtml(a.person)}'s review" style="width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #E6DCC3;display:block;"></a></td></tr>`).join("") : "";
  const cta = `<tr><td style="padding:6px 28px 26px 28px;"><a href="${base}/p/${token}" style="display:inline-block;background:#1F6B45;color:#FAF6EC;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">See all their stories</a></td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#F4EFE3;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4EFE3;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFDF7;border-radius:16px;border-top:4px solid #C9A227;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="padding:28px 28px 6px 28px;">${text}</td></tr>${vid}${revs}${cta}
</table><img src="${base}/p/${token}/o.gif" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;"></td></tr></table></body></html>`;
}

// ---------- learning: credit what worked ----------
const POSITIVE = ["registered", "demo scheduled", "meeting scheduled", "verbal", "won", "agreement", "proposal", "demo done", "meeting done", "attended", "call back", "follow up"];
/** Credits sends that are at least 3 days old: half a point when the lead opened the email, viewed their stories
 * or played a video; a full point when they moved forward (a better call outcome or stage) within 7 days. */
export async function scoreProofSends(limit = 300) {
  const db = database();
  const due = await db.query<{ id: number; lead_id: string; assignment_id: string | null; situation: string; message_id: number | null; asset_ids: number[]; industry: string | null; created_at: string; opened_at: string | null; viewed_at: string | null; clicked_at: string | null }>(
    `select id, lead_id::text, assignment_id::text, situation, message_id, asset_ids, industry, created_at, opened_at, viewed_at, clicked_at from proof_sends
     where scored_at is null and created_at < now() - interval '3 days' order by created_at limit $1`, [limit]);
  let scored = 0;
  for (const s of due) {
    const moved = await db.query<{ n: number }>(
      `select count(*)::int n from public.lead_activities a left join public.lead_resolutions r on r.id = a.resolution_id
       where a.lead_id = $1 and a.created_at > $2 and a.created_at < $2::timestamptz + interval '7 days'
         and (a.activity_type = 'stage_updated' or (a.activity_type in ('resolution_updated','call') and lower(coalesce(r.name,'')) similar to $3))`,
      [s.lead_id, s.created_at, `%(${POSITIVE.join("|")})%`]).catch(() => [{ n: 0 }]);
    const engaged = !!(s.opened_at || s.viewed_at || s.clicked_at);
    const reward = Math.min(1, (engaged ? 0.5 : 0) + ((moved[0]?.n ?? 0) > 0 ? 1 : 0));
    const ctxs = [s.situation, s.industry ? `${s.situation}|${s.industry}` : null].filter(Boolean) as string[];
    const arms: [string, number][] = [...(s.message_id ? [["message", s.message_id] as [string, number]] : []), ...s.asset_ids.map((a) => ["asset", a] as [string, number])];
    await db.transaction(async (tx) => {
      for (const [t, id] of arms) for (const c of ctxs)
        await tx.query(`insert into reco_stats (arm_type, arm_id, context, trials, wins) values ($1,$2,$3,1,$4)
          on conflict (arm_type, arm_id, context) do update set trials = reco_stats.trials + 1, wins = reco_stats.wins + $4, updated_at = now()`, [t, id, c, reward]);
      await tx.query(`update proof_sends set reward = $2, scored_at = now(), progressed_at = case when $3 then now() else progressed_at end where id = $1`, [s.id, reward, (moved[0]?.n ?? 0) > 0]);
    });
    scored++;
  }
  return { scored };
}
