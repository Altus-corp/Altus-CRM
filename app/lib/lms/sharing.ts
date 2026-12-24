import "server-only";
// LMS demo sharing (phase 4 · A5–A9). The send form is the only way a demo link leaves Altus: it checks
// the person against Do Not Call and Not interested / DND leads, joins an existing lead or creates one
// the same way the CRM's own "Add lead" does (an Ambassador's lead goes to his Sales Executive through
// the database's mark_ambassador_import trigger), then stores the send with one tracked link per video.
// Callers (app/crm/lms-actions.ts) have already resolved the user; every access level is checked here.
import { randomBytes } from "crypto";
import { indiaToday } from "@/app/lib/lead-event-schedule";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { LmsError, levelOf, type LmsUser } from "./guard";
import { openDemoFollowUp } from "./followup-open";
import { fieldKeyByLabel, leadFields } from "./lead-fields";
import {
  CHANNEL_LABEL, MAX_SHARE_VIDEOS, blocksSending, buildShareMessage, leadState, phoneKey, shareSubject, validEmail, validPhone,
  type LibVideo, type LibraryView, type ProspectCheck, type Recipient, type ShareChannel, type ShareFeedback, type ShareInput, type ShareResult,
  type ShareRow, type SharesView,
} from "./sharing-types";

export const SHARING_MIGRATION = "supabase/migrations/20261223_lms_sharing.sql";
export class SharingNotReady extends Error { constructor() { super(`Run ${SHARING_MIGRATION} in the Supabase SQL Editor first.`); } }

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOUR = 3600_000;

/** Public base of the CRM, as the CRM's own emails use it. Demo links point at /demo/<token> (phase 5). */
export function appUrl() {
  const raw = (process.env.APP_URL ?? "").trim().replace(/^APP_URL=/i, "").trim();
  return (raw || "https://crm.altuscorp.in").replace(/\/+$/, "");
}
export const demoLink = (token: string) => `${appUrl()}/demo/${token}`;
const newToken = () => randomBytes(16).toString("base64url"); // 22 characters, not guessable

export function chunks<T>(arr: T[], size = 200): T[][] { const out: T[][] = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out; }
const isAmbassadorImport = (u: LmsUser) => u.roles.includes("ambassador" as never) && !u.roles.includes("admin" as never);

/* ---------- who may see which sends (LMS rule "Sent counters, recipients") ---------- */
type Scope = null | { senders: string[]; owners: string[] };
/** null = everything (full). Ambassador: his own sends. Sales Executive: his own, his Ambassadors' and
 * leads he owns. Sales Manager: the same for everyone in his team. */
export async function scopeOf(u: LmsUser, level: string): Promise<Scope> {
  if (level === "full") return null;
  if (level === "own") return { senders: [u.userId], owners: [] };
  if (level !== "own_team" && level !== "team") throw new LmsError("You do not have access to demo sends.", 403);
  const people = level === "team" ? [...new Set([u.userId, ...(await getSalesManagerTeamMemberIds(u.userId))])] : [u.userId];
  const ambassadors: string[] = [];
  for (const c of chunks(people)) {
    const { data } = await lmsDb().from("ambassador_relationship_managers").select("ambassador_id").in("crm_user_id", c);
    (data ?? []).forEach((r: Raw) => ambassadors.push(s(r.ambassador_id)));
  }
  return { senders: [...new Set([...people, ...ambassadors])], owners: people };
}

export async function readShares(scope: Scope, select: string): Promise<Raw[]> {
  const out: Raw[] = [];
  for (let from = 0; ; from += 1000) {
    let q = lmsDb().from("lms_demo_shares").select(select).order("created_at", { ascending: false }).range(from, from + 999);
    if (scope) q = scope.owners.length ? q.or(`sender_id.in.(${scope.senders.join(",")}),owner_id.in.(${scope.owners.join(",")})`) : q.in("sender_id", scope.senders);
    const { data, error } = await q;
    if (isMissingTable(error)) throw new SharingNotReady();
    if (error) throw new Error("Demo sends could not be read.");
    const rows = (data ?? []) as unknown as Raw[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
export async function readShareVideos(shareIds: string[]): Promise<Raw[]> {
  const out: Raw[] = [];
  for (const c of chunks(shareIds)) {
    const { data, error } = await lmsDb().from("lms_demo_share_videos").select("id, share_id, demo_video_id, video_code, video_title, token, expires_at, opened_at, watch_pct").in("share_id", c);
    if (isMissingTable(error)) throw new SharingNotReady();
    if (error) throw new Error("Demo links could not be read.");
    out.push(...((data ?? []) as unknown as Raw[]));
  }
  return out;
}

/* ---------- phase 5: feedback, opt-outs, new-link requests (empty until that migration is run) ---------- */
const TEMP_RANK = { hot: 3, warm: 2, cold: 1 } as const;
export async function readFeedback(shareVideoIds: string[]): Promise<Map<string, ShareFeedback>> {
  const out = new Map<string, ShareFeedback>();
  for (const c of chunks([...new Set(shareVideoIds.filter(Boolean))])) {
    const { data, error } = await lmsDb().from("lms_feedback_responses").select("share_video_id, temperature, rating, call_requested, answers").in("share_video_id", c);
    if (error) return out;
    ((data ?? []) as Raw[]).forEach((r) => out.set(s(r.share_video_id), {
      temperature: (["hot", "warm", "cold"].includes(s(r.temperature)) ? s(r.temperature) : null) as ShareFeedback["temperature"],
      rating: r.rating == null ? null : Number(r.rating), call: !!r.call_requested,
      answers: (Array.isArray(r.answers) ? r.answers as Raw[] : []).map((a) => ({ label: s(a.label), answer: s(a.answer) })),
    }));
  }
  return out;
}
/** The warmest of several feedbacks (one prospect, several videos). */
export function bestFeedback(list: ShareFeedback[]): ShareFeedback | null {
  if (!list.length) return null;
  const rank = (f: ShareFeedback) => (f.temperature ? TEMP_RANK[f.temperature] : 0);
  const top = [...list].sort((a, b) => rank(b) - rank(a))[0];
  return { ...top, call: list.some((f) => f.call), answers: list.flatMap((f) => f.answers) };
}
export async function readOptouts(phoneKeys: string[], leadIds: string[]): Promise<{ phones: Set<string>; leads: Set<string> }> {
  const phones = new Set<string>(); const leads = new Set<string>();
  for (const c of chunks([...new Set(phoneKeys.filter(Boolean))])) {
    const { data, error } = await lmsDb().from("lms_demo_optouts").select("phone_key").in("phone_key", c);
    if (error) return { phones, leads };
    ((data ?? []) as Raw[]).forEach((r) => phones.add(s(r.phone_key)));
  }
  for (const c of chunks([...new Set(leadIds.filter(Boolean))])) {
    const { data, error } = await lmsDb().from("lms_demo_optouts").select("lead_id").in("lead_id", c);
    if (error) break;
    ((data ?? []) as Raw[]).forEach((r) => leads.add(s(r.lead_id)));
  }
  return { phones, leads };
}

/* ---------- leads ---------- */
export type LeadInfo = { id: string; no: string; stage: string | null; resolution: string | null; closed: boolean; dnd: boolean };
/** Stage, latest resolution and Do Not Call flag of each lead, read from the lead itself (stage only —
 * never notes or calls). A Not interested / DND on any of its products counts. */
export async function leadInfo(ids: string[]): Promise<Map<string, LeadInfo>> {
  const out = new Map<string, LeadInfo>();
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return out;
  const db = lmsDb();
  const leads: Raw[] = []; const assigns: Raw[] = []; const dnd = new Set<string>();
  for (const c of chunks(list)) {
    const [l, a, d] = await Promise.all([
      db.from("leads").select("id, lead_number, stage_id, latest_resolution_id, is_closed").in("id", c),
      db.from("lead_product_assignments").select("lead_id, latest_resolution_id").in("lead_id", c).eq("is_active", true),
      db.from("lead_do_not_call_entries").select("lead_id").in("lead_id", c),
    ]);
    leads.push(...((l.data ?? []) as Raw[])); assigns.push(...((a.data ?? []) as Raw[]));
    ((d.data ?? []) as Raw[]).forEach((r) => dnd.add(s(r.lead_id)));
  }
  const stageIds = [...new Set(leads.map((l) => s(l.stage_id)).filter(Boolean))];
  const resIds = [...new Set([...leads, ...assigns].map((l) => s(l.latest_resolution_id)).filter(Boolean))];
  const [st, rs] = await Promise.all([
    stageIds.length ? db.from("lead_stages").select("id, name").in("id", stageIds) : Promise.resolve({ data: [] }),
    resIds.length ? db.from("lead_resolutions").select("id, name").in("id", resIds) : Promise.resolve({ data: [] }),
  ]);
  const stage = new Map(((st.data ?? []) as Raw[]).map((r) => [s(r.id), s(r.name)]));
  const res = new Map(((rs.data ?? []) as Raw[]).map((r) => [s(r.id), s(r.name)]));
  const blockedBy = new Map<string, string>();
  assigns.forEach((a) => { const n = res.get(s(a.latest_resolution_id)); if (n && blocksSending(n)) blockedBy.set(s(a.lead_id), n); });
  for (const l of leads) {
    const id = s(l.id); const own = res.get(s(l.latest_resolution_id)) ?? null;
    out.set(id, { id, no: s(l.lead_number), stage: stage.get(s(l.stage_id)) ?? null, resolution: blockedBy.get(id) ?? own, closed: !!l.is_closed, dnd: dnd.has(id) });
  }
  return out;
}

type Match = { lead: Raw | null; blocked: ProspectCheck["blocked"]; blockLeadId: string | null };
/** Leads with this mobile (same key as the database's phone rule) or this email; merged leads point to
 * the lead they were merged into. */
async function matchProspect(phone: string, email: string): Promise<Match> {
  const db = lmsDb();
  const cols = "id, lead_number, first_name, last_name, phone_key, assigned_to, stage_id, product_id, latest_resolution_id, is_closed, merged_into_lead_id, ambassador_imported_by, created_at";
  const key = phoneKey(phone); const mail = email.trim().toLowerCase();
  // He pressed "Stop messages" on a watch page: nobody may send to him again (C1 rule 6).
  const opt: Raw[] = [];
  if (key.length >= 10) { const { data } = await db.from("lms_demo_optouts").select("lead_id").eq("phone_key", key).limit(1); opt.push(...((data ?? []) as Raw[])); }
  if (!opt.length && mail && validEmail(mail)) { const { data } = await db.from("lms_demo_optouts").select("lead_id").ilike("email", mail.replace(/[\\%_]/g, (m) => `\\${m}`)).limit(1); opt.push(...((data ?? []) as Raw[])); }
  if (opt.length) return { lead: null, blocked: "opted_out", blockLeadId: opt[0].lead_id ? s(opt[0].lead_id) : null };
  const found: Raw[] = [];
  if (key.length >= 10) { const { data } = await db.from("leads").select(cols).eq("phone_key", key).limit(20); found.push(...((data ?? []) as Raw[])); }
  if (mail && validEmail(mail)) { const { data } = await db.from("leads").select(cols).ilike("email", mail.replace(/[\\%_]/g, (m) => `\\${m}`)).limit(20); found.push(...((data ?? []) as Raw[])); }
  const targets = [...new Set(found.map((l) => s(l.merged_into_lead_id)).filter((x) => x && !found.some((f) => s(f.id) === x)))];
  if (targets.length) { const { data } = await db.from("leads").select(cols).in("id", targets); found.push(...((data ?? []) as Raw[])); }
  if (!found.length) return { lead: null, blocked: null, blockLeadId: null };
  const info = await leadInfo(found.map((l) => s(l.id)));
  const dnd = [...info.values()].find((i) => i.dnd);
  if (dnd) return { lead: null, blocked: "do_not_call", blockLeadId: dnd.id };
  const ni = [...info.values()].find((i) => blocksSending(i.resolution));
  if (ni) return { lead: null, blocked: "not_interested", blockLeadId: ni.id };
  const live = found.filter((l) => !l.merged_into_lead_id);
  const byPhone = live.find((l) => key.length >= 10 && phoneKey(s(l.phone_key ?? "")) === key);
  return { lead: byPhone ?? live[0] ?? null, blocked: null, blockLeadId: null };
}

async function ownerForNewLead(u: LmsUser): Promise<{ id: string | null; isSender: boolean }> {
  if (!isAmbassadorImport(u)) return { id: u.userId, isSender: true };
  const { data } = await lmsDb().rpc("resolve_ambassador_sales_owner", { target_ambassador_id: u.userId });
  return data ? { id: String(data), isSender: false } : { id: null, isSender: true };
}

/** Live check behind the send form's banner (A6). */
export async function checkProspect(u: LmsUser, phone: string, email: string): Promise<ProspectCheck> {
  if (levelOf(u, "demo_send") !== "yes") throw new LmsError("You cannot send demo videos.", 403);
  const m = await matchProspect(String(phone ?? "").slice(0, 30), String(email ?? "").slice(0, 254));
  if (m.blocked) return { blocked: m.blocked, existing: null, ownerName: null, ownerIsSender: false };
  if (m.lead) {
    const info = (await leadInfo([s(m.lead.id)])).get(s(m.lead.id));
    const [names, prod] = await Promise.all([
      profileNames([s(m.lead.assigned_to)]),
      m.lead.product_id ? lmsDb().from("lead_products").select("code").eq("id", s(m.lead.product_id)).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return {
      blocked: null, ownerName: null, ownerIsSender: false,
      existing: {
        leadNo: s(m.lead.lead_number), name: [m.lead.first_name, m.lead.last_name].filter(Boolean).join(" "),
        ownerName: m.lead.assigned_to ? names.get(s(m.lead.assigned_to)) ?? "CRM user" : null, stage: info?.stage ?? null,
        product: prod.data ? s((prod.data as Raw).code) : null,
      },
    };
  }
  const owner = await ownerForNewLead(u);
  const names = await profileNames([owner.id]);
  return { blocked: null, existing: null, ownerName: owner.id ? names.get(owner.id) ?? "CRM user" : null, ownerIsSender: owner.isSender };
}

/* ---------- A5 · library ---------- */
type DV = { id: string; code: string; title: string; description: string; tag: string; product_id: string | null; video_url: string | null; thumbnail_url: string | null; duration_sec: number | null; send_scope: string; send_user_ids: string[] | null; status: string };
const DV_COLS = "id, code, title, description, tag, product_id, video_url, thumbnail_url, duration_sec, send_scope, send_user_ids, status";
function maySend(u: LmsUser, v: DV) {
  if (v.status !== "active") return false;
  if (u.role === "admin") return true;
  if (v.send_scope === "everyone") return true;
  if (v.send_scope === "ambassadors") return u.role === "ambassador";
  if (v.send_scope === "staff") return u.role !== "ambassador";
  return (v.send_user_ids ?? []).includes(u.userId);
}
async function readDemoVideos(): Promise<DV[]> {
  const { data, error } = await lmsDb().from("lms_demo_videos").select(DV_COLS).eq("status", "active").order("code_no");
  if (isMissingTable(error)) throw new LmsError("Demo videos are not set up yet. Run supabase/migrations/20261223_lms_content.sql in the Supabase SQL Editor first.");
  if (error) throw new Error("Demo videos could not be read.");
  return (data ?? []) as unknown as DV[];
}
const monthStart = () => new Date(`${indiaToday().slice(0, 7)}-01T00:00:00+05:30`).toISOString();
export const prospectKey = (r: Raw) => (r.lead_id ? `l:${s(r.lead_id)}` : `p:${s(r.phone_key)}`);

export async function loadLibrary(u: LmsUser): Promise<LibraryView> {
  const canSend = levelOf(u, "demo_send") === "yes";
  const level = levelOf(u, "sent_counters");
  if (!canSend && level === "none") throw new LmsError("Demo videos are not open for your role.", 403);
  const db = lmsDb();
  const all = await readDemoVideos();
  const list = canSend ? all.filter((v) => maySend(u, v)) : all;
  const prodIds = [...new Set(list.map((v) => v.product_id).filter((x): x is string => !!x))];
  const { data: prods } = prodIds.length ? await db.from("lead_products").select("id, code").in("id", prodIds) : { data: [] };
  const code = new Map(((prods ?? []) as Raw[]).map((p) => [s(p.id), s(p.code)]));

  const times = new Map<string, number>(); const last = new Map<string, string>();
  const tiles = { sentMonth: 0, prospectsMonth: 0, openedProspects: 0, prospects: 0, inProgress: 0, meetings: 0, won: 0, feedback: 0, hot: 0 };
  if (level !== "none") {
    const shares = await readShares(await scopeOf(u, level), "id, sender_id, lead_id, phone_key, created_at");
    const byId = new Map(shares.map((r) => [s(r.id), r]));
    const vids = await readShareVideos([...byId.keys()]);
    const since = monthStart();
    const monthProspects = new Set<string>(); const openedMonth = new Set<string>();
    for (const v of vids) {
      const sh = byId.get(s(v.share_id)); if (!sh) continue;
      const vid = s(v.demo_video_id);
      times.set(vid, (times.get(vid) ?? 0) + 1);
      if (s(sh.sender_id) === u.userId && s(sh.created_at) > (last.get(vid) ?? "")) last.set(vid, s(sh.created_at));
      if (s(sh.created_at) >= since) {
        tiles.sentMonth++; monthProspects.add(prospectKey(sh));
        if (v.opened_at) openedMonth.add(prospectKey(sh));
      }
    }
    tiles.prospectsMonth = monthProspects.size; tiles.openedProspects = openedMonth.size;
    const fb = await readFeedback(vids.map((v) => s(v.id)));
    tiles.feedback = fb.size; tiles.hot = [...fb.values()].filter((f) => f.temperature === "hot").length;
    const leads = await leadInfo(shares.map((r) => s(r.lead_id)));
    tiles.prospects = new Set(shares.map(prospectKey)).size;
    for (const l of leads.values()) {
      const st = l.dnd ? "lost" : leadState(l.resolution, l.closed);
      if (st === "won") tiles.won++; else if (st === "meeting") { tiles.meetings++; tiles.inProgress++; } else if (st !== "lost") tiles.inProgress++;
    }
  }
  const videos: LibVideo[] = list.map((v) => ({
    id: v.id, code: v.code, title: v.title, description: v.description ?? "", tag: v.tag ?? "", productId: v.product_id, productCode: v.product_id ? code.get(v.product_id) ?? "" : "",
    videoUrl: v.video_url, thumbnailUrl: v.thumbnail_url, durationSec: v.duration_sec == null ? null : Number(v.duration_sec), timesSent: times.get(v.id) ?? 0, lastSentAt: last.get(v.id) ?? null,
  }));
  return {
    canSend, scope: level, videos, tiles,
    tags: [...new Set(videos.map((v) => v.tag).filter(Boolean))].sort(), products: [...new Set(videos.map((v) => v.productCode).filter(Boolean))].sort(),
    sender: { name: u.displayName || "Altus", isAmbassador: u.role === "ambassador" }, linkExpiryDays: u.settings.rules.linkExpiryDays,
  };
}

/* ---------- A6 · send ---------- */
function cleanInput(raw: ShareInput) {
  const t = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  const channel = (["whatsapp", "email", "link", "in_person"].includes(raw?.channel) ? raw.channel : "whatsapp") as ShareChannel;
  return {
    name: t(raw?.name, 160), phone: t(raw?.phone, 30), email: t(raw?.email, 254).toLowerCase(), company: t(raw?.company, 160), city: t(raw?.city, 80),
    relation: t(raw?.relation, 80), interests: [...new Set((Array.isArray(raw?.interests) ? raw.interests : []).map((x) => t(x, 40)).filter(Boolean))].slice(0, 10),
    channel, consent: raw?.consent === true, personal: String(raw?.personal ?? "").trim().slice(0, 500),
    videoIds: [...new Set((Array.isArray(raw?.videoIds) ? raw.videoIds : []).map(String).filter((x) => UUID.test(x)))],
  };
}
export function shareIssues(i: ReturnType<typeof cleanInput>): string[] {
  const out: string[] = [];
  if (i.name.length < 2) out.push("Enter the prospect's full name.");
  if (!validPhone(i.phone)) out.push("Enter a valid mobile number (10 digits, with country code if outside India).");
  if (i.email && !validEmail(i.email)) out.push("Enter a valid email address.");
  if (i.channel === "email" && !i.email) out.push("Email is required to send by email.");
  if (!i.consent) out.push("Tick that he agrees to receive follow-up videos and messages.");
  if (!i.videoIds.length) out.push("Pick at least one video.");
  if (i.videoIds.length > MAX_SHARE_VIDEOS) out.push(`Send at most ${MAX_SHARE_VIDEOS} videos at a time.`);
  return out;
}

/** Next working day (Mon–Sat) at the "First follow-up due" hour, India time. */
export function nextFollowUp(hour: number, now = new Date()) {
  const [y, m, d] = indiaToday(now).split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d + 1));
  if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  return new Date(`${day.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00+05:30`).toISOString();
}

/** Who gets the introducer credit when the lead already exists (LMS rule "Duplicate lead credit"). */
async function creditFor(u: LmsUser, lead: Raw): Promise<string> {
  const rule = u.settings.rules.duplicateCredit;
  if (rule === "latest_sender") return u.userId;
  const { data } = await lmsDb().from("lms_demo_shares").select("credit_to, created_at").eq("lead_id", s(lead.id)).not("credit_to", "is", null).order("created_at").limit(1);
  const first = (data ?? [])[0] as Raw | undefined;
  const introducer = lead.ambassador_imported_by ? s(lead.ambassador_imported_by) : null;
  if (rule === "existing_owner") return introducer ?? (first ? s(first.credit_to) : u.userId);
  const windowStart = Date.now() - u.settings.rules.duplicateCreditDays * 24 * HOUR;
  if (first && new Date(s(first.created_at)).getTime() >= windowStart) return s(first.credit_to);
  if (introducer && new Date(s(lead.created_at)).getTime() >= windowStart) return introducer;
  return u.userId;
}

async function createLead(u: LmsUser, i: ReturnType<typeof cleanInput>, productIds: string[], followUpAt: string) {
  const db = lmsDb();
  const [first, ...rest] = i.name.split(" ");
  const { data: stage } = await db.from("lead_stages").select("id").eq("product_id", productIds[0]).eq("is_active", true).order("position").limit(1).maybeSingle();
  const assignedAt = new Date().toISOString();
  // Introducer and city go into the lead fields the CRM admin configured, found by their label.
  const fields = await leadFields();
  const custom: Record<string, string> = { lead_source: "Ambassador demo" };
  custom[fieldKeyByLabel(fields, "Introducer Name") ?? "introducer_name"] = u.displayName || "CRM user";
  if (i.company) custom.company_name = i.company;
  if (i.city) custom[fieldKeyByLabel(fields, "City") ?? "city"] = i.city;
  if (i.relation) custom.how_known = i.relation;
  if (i.interests.length) custom.looking_for = i.interests.join(", ");
  // created_by = the sender: for an Ambassador the mark_ambassador_import trigger then routes the lead to
  // his Sales Executive and links him as its Ambassador, exactly as when he adds a lead in the CRM.
  const { data: lead, error } = await db.from("leads").insert({
    first_name: first, last_name: rest.join(" ") || null, email: i.email || null, phone: i.phone, product_id: productIds[0], stage_id: stage ? s((stage as Raw).id) : null,
    assigned_to: u.userId, assigned_at: assignedAt, created_by: u.userId, lead_database: "leads", channel_partner_ids: [], next_follow_up_at: followUpAt, custom_data: custom,
  }).select("id, lead_number, assigned_to, stage_id").single();
  if (error?.code === "23505") return null; // the same mobile was saved a moment ago: join that lead instead
  if (error || !lead) throw new Error(error?.message || "The lead could not be created.");
  const today = indiaToday();
  const { data: assignment } = await db.from("lead_product_assignments").select("id, assigned_to").eq("lead_id", s(lead.id)).eq("product_id", productIds[0]).maybeSingle();
  if (assignment) await db.from("lead_product_assignments").update({ focused_on: today, assignment_origin: "manual" }).eq("id", s(assignment.id));
  if (productIds.length > 1) {
    await db.from("lead_product_assignments").insert(productIds.slice(1).map((pid) => ({
      lead_id: s(lead.id), product_id: pid, assigned_to: assignment?.assigned_to ?? lead.assigned_to ?? u.userId, assigned_at: assignedAt,
      focused_on: today, assignment_origin: "manual", created_by: u.userId, next_follow_up_at: followUpAt,
    })));
  }
  return { lead: lead as Raw, assignmentId: assignment ? s(assignment.id) : null };
}

export async function createShare(u: LmsUser, raw: ShareInput): Promise<ShareResult> {
  if (levelOf(u, "demo_send") !== "yes") throw new LmsError("You cannot send demo videos.", 403);
  const i = cleanInput(raw);
  const issues = shareIssues(i);
  if (issues.length) throw new LmsError(issues.join(" "));
  const db = lmsDb();

  const all = await readDemoVideos();
  const byId = new Map(all.map((v) => [v.id, v]));
  const videos = i.videoIds.map((id) => byId.get(id)).filter((v): v is DV => !!v && maySend(u, v));
  if (videos.length !== i.videoIds.length) throw new LmsError("One of the videos is no longer available to send. Refresh the page and pick again.");
  const productIds = [...new Set(videos.map((v) => v.product_id).filter((x): x is string => !!x))];
  if (!productIds.length) throw new LmsError("These videos have no product set. Ask the admin to set one in the Demo video manager.");

  // Make sure the sharing tables exist before any lead is touched.
  const ready = await db.from("lms_demo_shares").select("id").limit(1);
  if (isMissingTable(ready.error)) throw new SharingNotReady();

  let m = await matchProspect(i.phone, i.email);
  if (m.blocked) {
    await db.from("lms_demo_share_blocks").insert({ sender_id: u.userId, prospect_name: i.name, phone_key: phoneKey(i.phone), email: i.email || null, reason: m.blocked, lead_id: m.blockLeadId, video_ids: videos.map((v) => v.id) });
    throw new LmsError("This person asked not to be contacted. Nothing was sent.");
  }

  const followUpAt = nextFollowUp(u.settings.rules.followUpHour);
  let leadId: string; let leadNo: string | null; let ownerId: string | null; let created = false; let assignmentId: string | null = null; let credit = u.userId;
  const made = m.lead ? null : await createLead(u, i, productIds, followUpAt);
  if (!m.lead && !made) { m = await matchProspect(i.phone, i.email); if (!m.lead) throw new Error("The lead could not be created. Try again."); }
  if (made) {
    leadId = s(made.lead.id); leadNo = s(made.lead.lead_number); ownerId = made.lead.assigned_to ? s(made.lead.assigned_to) : null; created = true; assignmentId = made.assignmentId;
  } else {
    const lead = m.lead!;
    leadId = s(lead.id); leadNo = s(lead.lead_number); ownerId = lead.assigned_to ? s(lead.assigned_to) : null;
    credit = await creditFor(u, lead);
    const { data: as } = await db.from("lead_product_assignments").select("id, product_id").eq("lead_id", leadId).eq("is_active", true);
    const list = (as ?? []) as Raw[];
    assignmentId = s((list.find((a) => productIds.includes(s(a.product_id))) ?? list[0])?.id) || null;
    // An Ambassador who gets the credit is linked to the lead as its Ambassador, as the CRM links one.
    if (credit === u.userId && u.role === "ambassador") await db.from("lead_channel_partners").upsert({ lead_id: leadId, ambassador_id: u.userId, assigned_by: u.userId, focused_on: indiaToday() }, { onConflict: "lead_id,ambassador_id", ignoreDuplicates: true });
  }

  const expires = new Date(Date.now() + u.settings.rules.linkExpiryDays * 24 * HOUR).toISOString();
  const links = videos.map((v) => ({ v, token: newToken() }));
  const message = buildShareMessage({ prospect: i.name, sender: u.displayName, personal: i.personal, links: links.map((l) => ({ title: l.v.title, url: demoLink(l.token) })) });
  const { data: shareId, error } = await db.rpc("lms_create_demo_share", {
    p_share: {
      sender_id: u.userId, sender_role: u.role, lead_id: leadId, lead_created: created, owner_id: ownerId, credit_to: credit, prospect_name: i.name, phone: i.phone,
      phone_key: phoneKey(i.phone), email: i.email || null, company: i.company || null, city: i.city || null, relation: i.relation || null, interests: i.interests,
      channel: i.channel, consent: i.consent, personal_line: i.personal || null, message,
    },
    p_videos: links.map((l) => ({ demo_video_id: l.v.id, video_code: l.v.code, video_title: l.v.title, token: l.token, expires_at: expires })),
  });
  if (isMissingTable(error) || error?.code === "42883" || error?.code === "PGRST202") throw new SharingNotReady();
  if (error || !shareId) throw new Error(created ? `Lead ${leadNo} was created, but the send could not be saved. Try again from Demo videos.` : "The send could not be saved. Try again.");

  // Automatic note on the lead: every video code, name and link, the channel and the time (A6 rule 6).
  const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date());
  const linkLines = links.map((l) => `${l.v.code} · ${l.v.title} · ${demoLink(l.token)}`);
  const by = u.displayName || "CRM user";
  const notes: Raw[] = [];
  if (created) notes.push({ activity_type: "lead_created", note: `Lead created from a demo send by ${by}. Lead source: Ambassador demo. First follow-up due ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(followUpAt))}.`, metadata: { source: "lms_demo", share_id: shareId } });
  notes.push({
    activity_type: "note", note: `Demo videos sent by ${by} via ${CHANNEL_LABEL[i.channel]} on ${when}:\n${linkLines.join("\n")}`,
    metadata: { source: "lms_demo", share_id: shareId, channel: i.channel, videos: links.map((l) => ({ code: l.v.code, title: l.v.title, url: demoLink(l.token) })) },
  });
  await db.from("lead_activities").insert(notes.map((n) => ({ ...n, lead_id: leadId, lead_product_assignment_id: assignmentId, created_by: u.userId, created_by_name: by })));
  // The lead's owner gets a demo follow-up to work (phase 6 · R4): due next working day at the
  // "First follow-up due" hour; a second send to the same person joins the follow-up already open.
  await openDemoFollowUp({
    leadId, assignmentId, shareId: String(shareId), ownerId, ambassadorId: u.role === "ambassador" ? u.userId : null, prospect: i.name, sender: by,
    videos: links.length, dueAt: created ? followUpAt : nextFollowUp(u.settings.rules.followUpHour), by: u.userId,
  });

  const [names, info] = await Promise.all([profileNames([ownerId]), leadInfo([leadId])]);
  return {
    shareId: String(shareId), created, leadNo, ownerName: ownerId ? names.get(ownerId) ?? "CRM user" : null, stage: info.get(leadId)?.stage ?? null, followUpAt: created ? followUpAt : null,
    prospect: i.name, phone: i.phone, email: i.email, channel: i.channel, links: links.map((l) => ({ code: l.v.code, title: l.v.title, url: demoLink(l.token) })),
    message, subject: shareSubject(u.displayName, links.length),
  };
}

/** WhatsApp / email opened or links copied from the confirmation (A7). Only the sender logs his own. */
export async function logShareEvent(u: LmsUser, shareId: string, kind: "whatsapp" | "email" | "copy") {
  if (!UUID.test(shareId) || !["whatsapp", "email", "copy"].includes(kind)) throw new LmsError("Unknown send.");
  const { data } = await lmsDb().from("lms_demo_shares").select("sender_id").eq("id", shareId).maybeSingle();
  if (!data || s((data as Raw).sender_id) !== u.userId) throw new LmsError("Unknown send.");
  await lmsDb().from("lms_demo_share_events").insert({ share_id: shareId, kind, by_user: u.userId });
}

/* ---------- A8 · recipients of one video ---------- */
export async function loadRecipients(u: LmsUser, videoId: string): Promise<Recipient[]> {
  const level = levelOf(u, "sent_counters");
  if (level === "none" || !UUID.test(videoId)) throw new LmsError("You do not have access to recipients.", 403);
  const { data, error } = await lmsDb().from("lms_demo_share_videos").select("id, share_id, opened_at, watch_pct").eq("demo_video_id", videoId);
  if (isMissingTable(error)) throw new SharingNotReady();
  const vids = (data ?? []) as Raw[];
  if (!vids.length) return [];
  const scope = await scopeOf(u, level);
  const wanted = new Set(vids.map((v) => s(v.share_id)));
  const shares = (await readShares(scope, "id, sender_id, lead_id, prospect_name, company, channel, created_at")).filter((r) => wanted.has(s(r.id)));
  const [leads, names, fb] = await Promise.all([leadInfo(shares.map((r) => s(r.lead_id))), profileNames(shares.map((r) => s(r.sender_id))), readFeedback(vids.map((v) => s(v.id)))]);
  const showSender = level !== "own";
  const staff = u.role !== "ambassador";
  const byShare = new Map(vids.map((v) => [s(v.share_id), v]));
  return shares.map((r) => {
    const v = byShare.get(s(r.id))!; const l = leads.get(s(r.lead_id));
    return {
      id: s(r.id), prospect: s(r.prospect_name), company: s(r.company), sentAt: s(r.created_at), channel: s(r.channel) as ShareChannel,
      opened: !!v.opened_at, openedAt: v.opened_at ? s(v.opened_at) : null, watchPct: Math.round(Number(v.watch_pct ?? 0)),
      stage: l?.stage ?? null, state: l ? (l.dnd ? "lost" : leadState(l.resolution, l.closed)) : "new",
      senderName: showSender && r.sender_id ? names.get(s(r.sender_id)) ?? "CRM user" : null, leadId: staff && r.lead_id ? s(r.lead_id) : null,
      feedback: fb.get(s(v.id)) ?? null,
    };
  });
}

/* ---------- A9 · my shares ---------- */
export async function loadShares(u: LmsUser): Promise<SharesView> {
  const level = levelOf(u, "sent_counters");
  const canSend = levelOf(u, "demo_send") === "yes";
  // Anyone who can send sees at least his own sends.
  const effective = level === "none" ? (canSend ? "own" : "none") : level;
  if (effective === "none") throw new LmsError("Demo sends are not open for your role.", 403);
  const rules = u.settings.rules;
  const shares = await readShares(await scopeOf(u, effective), "id, sender_id, lead_id, phone_key, prospect_name, phone, email, company, city, channel, stop_status, last_nudged_at, created_at");
  const vids = await readShareVideos(shares.map((r) => s(r.id)));
  const [leads, names, fb, optouts, events] = await Promise.all([
    leadInfo(shares.map((r) => s(r.lead_id))), profileNames(shares.map((r) => s(r.sender_id))), readFeedback(vids.map((v) => s(v.id))),
    readOptouts(shares.map((r) => s(r.phone_key)), shares.map((r) => s(r.lead_id))), readRelinkEvents(shares.map((r) => s(r.id))),
  ]);
  const vidsByShare = new Map<string, Raw[]>();
  vids.forEach((v) => { const k = s(v.share_id); vidsByShare.set(k, [...(vidsByShare.get(k) ?? []), v]); });

  const groups = new Map<string, Raw[]>();
  shares.forEach((r) => { const k = prospectKey(r); groups.set(k, [...(groups.get(k) ?? []), r]); }); // newest first
  const now = Date.now();
  const rows: ShareRow[] = [];
  for (const [key, list] of groups) {
    const latest = list[0]; const firstSent = list[list.length - 1];
    const vmap = new Map<string, { code: string; title: string; opened: boolean; watchPct: number }>();
    list.forEach((r) => (vidsByShare.get(s(r.id)) ?? []).forEach((v) => {
      const c = s(v.video_code); const prev = vmap.get(c);
      vmap.set(c, { code: c, title: s(v.video_title), opened: (prev?.opened ?? false) || !!v.opened_at, watchPct: Math.max(prev?.watchPct ?? 0, Math.round(Number(v.watch_pct ?? 0))) });
    }));
    const videos = [...vmap.values()].sort((a, b) => a.code.localeCompare(b.code));
    const l = leads.get(s(latest.lead_id));
    const state = l ? (l.dnd ? "lost" : leadState(l.resolution, l.closed)) : "new";
    const optedOut = list.some((r) => optouts.phones.has(s(r.phone_key)) || (!!r.lead_id && optouts.leads.has(s(r.lead_id))));
    const locked = state === "lost" || optedOut;
    const links = list.flatMap((r) => vidsByShare.get(s(r.id)) ?? []);
    const expired = links.length > 0 && links.every((v) => new Date(s(v.expires_at)).getTime() < now);
    const lastAsk = list.map((r) => events.asked.get(s(r.id)) ?? "").sort().pop() ?? "";
    const lastRenew = list.map((r) => events.renewed.get(s(r.id)) ?? "").sort().pop() ?? "";
    const stop = list.some((r) => r.stop_status === "stopped") ? "stopped" : list.some((r) => r.stop_status === "requested") ? "requested" : "none";
    const mine = list.some((r) => s(r.sender_id) === u.userId);
    const openedCount = videos.filter((v) => v.opened).length;
    const lastNudge = list.map((r) => s(r.last_nudged_at)).filter(Boolean).sort().pop() ?? null;
    const sinceSend = now - new Date(s(latest.created_at)).getTime();
    const sinceNudge = lastNudge ? now - new Date(lastNudge).getTime() : Infinity;
    const waitSend = rules.notOpenedNudgeHours * HOUR - sinceSend; const waitNudge = rules.nudgeCapDays * 24 * HOUR - sinceNudge;
    const nudgeable = mine && !locked && stop === "none" && openedCount === 0;
    const wait = Math.max(waitSend, waitNudge);
    rows.push({
      id: key, prospect: s(latest.prospect_name), company: s(latest.company), city: s(latest.city), phone: s(latest.phone), email: s(latest.email),
      videos, firstSentAt: s(firstSent.created_at), lastSentAt: s(latest.created_at), sends: list.length, channel: s(latest.channel) as ShareChannel,
      openedCount, stage: l?.stage ?? null, state, locked, stop, canNudge: nudgeable && wait <= 0,
      nudgeIn: nudgeable && wait > 0 ? new Date(now + wait).toISOString() : null, mine,
      senderNames: [...new Set(list.map((r) => (r.sender_id ? names.get(s(r.sender_id)) ?? "CRM user" : "Removed user")))],
      leadId: u.role !== "ambassador" && latest.lead_id ? s(latest.lead_id) : null, shareIds: list.map((r) => s(r.id)),
      feedback: bestFeedback(links.map((v) => fb.get(s(v.id))).filter((f): f is ShareFeedback => !!f)), optedOut,
      linkRequested: !!lastAsk && lastAsk > lastRenew && !locked, expired,
    });
  }
  rows.sort((a, b) => b.lastSentAt.localeCompare(a.lastSentAt));
  return { scope: effective, stopLevel: levelOf(u, "stop_nurture"), rows, isAmbassador: u.role === "ambassador", nudgeHours: rules.notOpenedNudgeHours, nudgeCapDays: rules.nudgeCapDays };
}

/** Latest "asked for a new link" (from the watch page) and "sent a new link" per send. */
async function readRelinkEvents(shareIds: string[]) {
  const asked = new Map<string, string>(); const renewed = new Map<string, string>();
  for (const c of chunks(shareIds)) {
    const { data, error } = await lmsDb().from("lms_demo_share_events").select("share_id, kind, created_at").in("share_id", c).in("kind", ["relink_requested", "relinked"]);
    if (error) break;
    ((data ?? []) as Raw[]).forEach((e) => { const m = e.kind === "relinked" ? renewed : asked; const k = s(e.share_id); if (s(e.created_at) > (m.get(k) ?? "")) m.set(k, s(e.created_at)); });
  }
  return { asked, renewed };
}

async function sharesFor(u: LmsUser, shareIds: string[], mineOnly: boolean) {
  const ids = [...new Set(shareIds.filter((x) => UUID.test(x)))].slice(0, 200);
  if (!ids.length) throw new LmsError("Pick a prospect first.");
  const level = levelOf(u, "sent_counters");
  const effective = mineOnly || level === "none" ? "own" : level;
  const scope = await scopeOf(u, effective);
  const { data, error } = await lmsDb().from("lms_demo_shares").select("id, sender_id, owner_id, lead_id, phone_key, prospect_name, phone, email, stop_status, last_nudged_at, nudge_count, created_at").in("id", ids).order("created_at", { ascending: false });
  if (isMissingTable(error)) throw new SharingNotReady();
  const rows = ((data ?? []) as Raw[]).filter((r) => !scope || scope.senders.includes(s(r.sender_id)) || scope.owners.includes(s(r.owner_id)));
  if (rows.length !== ids.length) throw new LmsError("Some of these sends are not yours to change.", 403);
  return rows;
}

/** "Nudge him" (A9): the same links again with a friendly line, only when nothing was opened. */
export async function nudgeShare(u: LmsUser, shareIds: string[]) {
  const rows = await sharesFor(u, shareIds, true);
  const rules = u.settings.rules;
  const latest = rows[0];
  const vids = await readShareVideos(rows.map((r) => s(r.id)));
  if (vids.some((v) => v.opened_at)) throw new LmsError("He has already opened a video — no nudge needed.");
  if (rows.some((r) => r.stop_status !== "none")) throw new LmsError("Follow-ups to this person are stopped.");
  await assertContactable(latest);
  if (Date.now() - new Date(s(latest.created_at)).getTime() < rules.notOpenedNudgeHours * HOUR) throw new LmsError(`A nudge opens ${rules.notOpenedNudgeHours} hours after sending.`);
  const lastNudge = rows.map((r) => s(r.last_nudged_at)).filter(Boolean).sort().pop();
  if (lastNudge && Date.now() - new Date(lastNudge).getTime() < rules.nudgeCapDays * 24 * HOUR) throw new LmsError(`You can nudge the same person once in ${rules.nudgeCapDays} days.`);

  // Newest link per video; links that have expired are given a fresh expiry so the nudge works.
  const byCode = new Map<string, Raw>();
  vids.forEach((v) => { if (!byCode.has(s(v.video_code)) || s(v.expires_at) > s(byCode.get(s(v.video_code))!.expires_at)) byCode.set(s(v.video_code), v); });
  const expires = new Date(Date.now() + rules.linkExpiryDays * 24 * HOUR).toISOString();
  const stale = [...byCode.values()].filter((v) => new Date(s(v.expires_at)).getTime() < Date.now()).map((v) => s(v.id));
  const db = lmsDb();
  if (stale.length) await db.from("lms_demo_share_videos").update({ expires_at: expires }).in("id", stale);
  const links = [...byCode.values()].sort((a, b) => s(a.video_code).localeCompare(s(b.video_code))).map((v) => ({ title: s(v.video_title), url: demoLink(s(v.token)) }));
  const message = buildShareMessage({ prospect: s(latest.prospect_name), sender: u.displayName, personal: "", links, nudge: true });
  await db.from("lms_demo_shares").update({ last_nudged_at: new Date().toISOString(), nudge_count: Number(latest.nudge_count ?? 0) + 1 }).eq("id", s(latest.id));
  await db.from("lms_demo_share_events").insert({ share_id: s(latest.id), kind: "nudge", by_user: u.userId });
  return { message, phone: s(latest.phone), email: s(latest.email), subject: shareSubject(u.displayName, links.length) };
}

async function assertContactable(share: Raw) {
  const info = (await leadInfo([s(share.lead_id)])).get(s(share.lead_id));
  if (info && (info.dnd || leadState(info.resolution, info.closed) === "lost")) throw new LmsError("This person asked not to be contacted. Sending is blocked.");
  const opt = await readOptouts([s(share.phone_key)], [s(share.lead_id)]);
  if (opt.phones.size || opt.leads.size) throw new LmsError("This person pressed Stop messages. Sending is blocked.");
}

/** "Send new link" (A9): every link sent to this prospect works again for the link-expiry rule, and the
 * same message goes out with them. For a prospect who asked for a new link, or whose links expired. */
export async function renewShare(u: LmsUser, shareIds: string[]) {
  const rows = await sharesFor(u, shareIds, true);
  const latest = rows[0];
  if (rows.some((r) => r.stop_status === "stopped")) throw new LmsError("Follow-ups to this person are stopped.");
  await assertContactable(latest);
  const vids = await readShareVideos(rows.map((r) => s(r.id)));
  const byCode = new Map<string, Raw>();
  vids.forEach((v) => { if (!byCode.has(s(v.video_code)) || s(v.expires_at) > s(byCode.get(s(v.video_code))!.expires_at)) byCode.set(s(v.video_code), v); });
  const expires = new Date(Date.now() + u.settings.rules.linkExpiryDays * 24 * HOUR).toISOString();
  const db = lmsDb();
  const ids = [...byCode.values()].map((v) => s(v.id));
  if (ids.length) await db.from("lms_demo_share_videos").update({ expires_at: expires }).in("id", ids);
  const links = [...byCode.values()].sort((a, b) => s(a.video_code).localeCompare(s(b.video_code))).map((v) => ({ title: s(v.video_title), url: demoLink(s(v.token)) }));
  const message = buildShareMessage({ prospect: s(latest.prospect_name), sender: u.displayName, personal: "", links, renew: true });
  await db.from("lms_demo_share_events").insert({ share_id: s(latest.id), kind: "relinked", by_user: u.userId });
  return { message, phone: s(latest.phone), email: s(latest.email), subject: shareSubject(u.displayName, links.length) };
}

/** "Request stop" (A9). With stop rights above "Request" (Sales Exec, Manager, Admin by default) the
 * follow-ups stop straight away; an Ambassador's request waits for his Sales Executive (phase 7). */
export async function stopShare(u: LmsUser, shareIds: string[]) {
  const level = levelOf(u, "stop_nurture");
  if (level === "none") throw new LmsError("You cannot stop follow-ups.", 403);
  const direct = level !== "request";
  const rows = await sharesFor(u, shareIds, !direct);
  const now = new Date().toISOString();
  const db = lmsDb();
  const ids = rows.filter((r) => (direct ? r.stop_status !== "stopped" : r.stop_status === "none")).map((r) => s(r.id));
  if (!ids.length) return direct ? "Follow-ups were already stopped." : "A stop was already requested.";
  const { error } = await db.from("lms_demo_shares").update(direct ? { stop_status: "stopped", stopped_at: now, stopped_by: u.userId } : { stop_status: "requested", stop_requested_at: now, stop_requested_by: u.userId }).in("id", ids);
  if (error) throw new Error("The stop could not be saved.");
  await db.from("lms_demo_share_events").insert(ids.map((id) => ({ share_id: id, kind: direct ? "stopped" : "stop_requested", by_user: u.userId })));
  return direct ? "Follow-ups to this person are stopped." : "Stop requested — your Sales Executive will confirm it.";
}
