import "server-only";
// Automated emails for Productivity Shastra Orientation (PSO) and Business Scale-Up Shastra Orientation (BSSO).
//
// Who gets what comes from the CRM's own leads: each active PSO / BSSO product assignment with an email address,
// its scheduled_event_date (the session date) and its stage. Each day the planner lines up, per lead and session:
//   registered   once, when the lead first has a session date 2 or more days away
//   three_days   3 days before the session        one_day   the day before the session
//   attended     once the stage is "… Attended"   no_show   once the stage is "… Not Attended" / "Did Not Attended"
// (attended and no_show only within 7 days after the session). The words are the template library's emails whose
// auto switch is on for that program and stage; with several on, each lead always gets the same one of them.
//
// Sending is a separate step with every gate Marketing Manager's engine has, plus this program's own switch:
// program switch on, engine master switch on, "Send email" approval on, inside the send window, sending account
// active with its password (and allowed if Kartik still runs it), under its daily cap, the address not on the DND
// list and never replied / bounced / opted out, and no merge field left empty. A send that fails a gate is "held"
// with the reason and tried again on the next run. A dry run plans and checks everything and sends nothing.
import { randomBytes } from "node:crypto";
import type { Database, Sql } from "@mm/lib/db";
import { activity, approvals, decrypt } from "@mm/lib/app";
import { getConfig } from "@mm/lib/config";
import { checkRecipient } from "@mm/lib/send-guard";
import { deliver } from "@mm/lib/transport";
import { instrument, newToken } from "@mm/lib/tracking";
import { inWindow, istNow } from "@mm/lib/engine";

export type Program = "PSO" | "BSSO";
export const PROGRAMS: Program[] = ["PSO", "BSSO"];
const LIB_PROGRAM: Record<Program, string> = { PSO: "PSO", BSSO: "BSS" };
export type Stage = "registered" | "three_days" | "one_day" | "no_show" | "attended";
export const STAGE_LABEL: Record<Stage, string> = { registered: "Registration confirmed", three_days: "3 days before", one_day: "1 day before", no_show: "Did not attend", attended: "Attended" };

export type Settings = {
  program: Program; enabled: boolean; sender_account_key: string; session_time: string | null; meeting_id: string | null; passcode: string | null;
  zoom_link: string | null; register_link: string | null; next_date: string | null; executive_name: string | null; executive_phone: string | null; updated_at: string;
};
export const SETTING_FIELDS = ["session_time", "meeting_id", "passcode", "zoom_link", "register_link", "next_date", "executive_name", "executive_phone"] as const;

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const fmtDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
/** Without a thumbnail the email keeps its text link to the video and leaves the picture out (never a broken image). */
export const dropThumb = (html: string) => html.replace(/<img\b[^>]*\{\{\s*Proof_Video_Thumb[^>]*>/g, "");

/** The CRM's picture of a proof video (YouTube thumbnail with a play button), app/api/email-thumb/[id]. */
export function youtubeId(link?: string | null) { const m = (link ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : ""; }
const appBase = () => ((process.env.APP_URL ?? "").trim().replace(/^APP_URL=/i, "").trim() || "https://crm.altuscorp.in").replace(/\/+$/, "");
const thumbUrl = (link?: string | null) => { const id = youtubeId(link); return id ? `${appBase()}/api/email-thumb/${id}` : ""; };
const TAG_RE = /\{\{\s*([A-Za-z_]+)(?:\|([^}]*))?\s*\}\}/g;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function getSettings(db: Sql): Promise<Settings[]> {
  return db.query<Settings>("select program,enabled,sender_account_key,session_time,meeting_id,passcode,zoom_link,register_link,next_date,executive_name,executive_phone,updated_at from session_auto_settings order by program");
}

type Cand = { assignment_id: string; lead_id: string; program: Program; stage_name: string | null; event_date: string | null; email: string; first_name: string | null; info: string | null; created_at: string };

/** Plans today's emails (idempotent: one row per lead, stage and session date). Returns how many were added. */
export async function plan(db: Sql, today = istNow().date) {
  const auto = await db.query<{ id: string; program: string; stage: string }>("select id::text id, program, stage from template_library where channel='email' and auto_enabled and email_template_id is not null order by variant");
  const pick = (program: Program, stage: Stage, key: string) => { const list = auto.filter((a) => a.program === LIB_PROGRAM[program] && a.stage === stage); return list.length ? list[hash(key) % list.length].id : null; };
  const cands = await db.query<Cand>(`
    select a.id::text assignment_id, a.lead_id::text lead_id, upper(btrim(p.code)) program, s.name stage_name, a.scheduled_event_date::text event_date,
      lower(btrim(l.email)) email, l.first_name, coalesce(l.custom_data::text,'') info, a.created_at::text created_at
    from public.lead_product_assignments a
    join public.lead_products p on p.id = a.product_id
    join public.leads l on l.id = a.lead_id
    left join public.lead_stages s on s.id = a.stage_id
    where upper(btrim(p.code)) in ('PSO','BSSO') and a.is_active and not coalesce(a.removed_from_crm,false) and l.merged_into_lead_id is null
      and l.email ~ '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$' and a.scheduled_event_date is not null
      and a.scheduled_event_date between ($1::date - 7) and ($1::date + 90)`, [today]);
  let added = 0;
  for (const c of cands) {
    if (!c.event_date) continue;
    const st = (c.stage_name ?? "").toLowerCase();
    const notAttended = /not attend|did not|no show/.test(st);
    const attended = !notAttended && /attended/.test(st);
    const due: Stage[] = [];
    if (c.event_date >= addDays(today, 2)) due.push("registered");
    if (c.event_date === addDays(today, 3)) due.push("three_days");
    if (c.event_date === addDays(today, 1)) due.push("one_day");
    if (c.event_date < today && c.event_date >= addDays(today, -7)) { if (attended) due.push("attended"); if (notAttended) due.push("no_show"); }
    for (const stage of due) {
      const lib = pick(c.program, stage, c.assignment_id);
      if (!lib) continue; // no template on auto for this stage: nothing planned
      const rows = await db.query(`insert into session_auto_sends(assignment_id,lead_id,program,stage,event_date,library_id,email,planned_for)
        values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (assignment_id,stage,event_date) do nothing returning id`, [c.assignment_id, c.lead_id, c.program, stage, c.event_date, lib, c.email, today]);
      added += rows.length;
    }
  }
  // A reminder that was never sent and whose day has passed is no use any more.
  await db.query(`update session_auto_sends set status='skipped', reason='its day passed before it could be sent', updated_at=now()
    where status in ('planned','held') and ((stage='three_days' and event_date - 3 < $1::date) or (stage='one_day' and event_date - 1 < $1::date) or (stage='registered' and event_date <= $1::date))`, [today]);
  return { added, candidates: cands.length };
}

type Due = { id: number; assignment_id: string; lead_id: string; program: Program; stage: Stage; event_date: string; library_id: string; email: string; first_name: string | null; info: string | null; subject: string | null; html: string | null };

/** Sends (or, in a dry run, checks) what is due. Never sends unless every gate is open. */
export async function send(db: Database, opts: { dryRun?: boolean; limit?: number } = {}) {
  const dry = !!opts.dryRun;
  const cfg = await getConfig(db); const ap = await approvals(db); const settings = await getSettings(db);
  const niches = await db.query<{ value: string; match_words: string | null; pso_line: string | null; bss_line: string | null; video_name: string | null; video_link: string | null }>("select value,match_words,pso_line,bss_line,video_name,video_link from template_niche_proof order by position, id");
  const today = istNow().date;
  const due = await db.query<Due>(`select q.id::int id, q.assignment_id::text assignment_id, q.lead_id::text lead_id, q.program, q.stage, q.event_date::text event_date, q.library_id::text library_id, q.email,
      l.first_name, coalesce(l.custom_data::text,'') info, coalesce(e.subject, t.subject) subject, e.html
    from session_auto_sends q left join template_library t on t.id=q.library_id left join email_templates e on e.id=t.email_template_id
    left join public.leads l on l.id=q.lead_id
    where q.status in ('planned','held') and q.planned_for <= $1::date order by q.planned_for, q.id limit $2`, [today, Math.max(1, Math.min(200, opts.limit ?? 40))]);
  const out: { id: number; email: string; program: string; stage: string; result: string }[] = [];
  const accounts = new Map<string, Record<string, unknown> | null>();
  const account = async (key: string) => {
    if (!accounts.has(key)) {
      const [a] = await db.query<Record<string, unknown>>(`select a.*, (select count(*)::int from messages m where m.sender_account_id=a.id and m.status in ('sent','sending') and m.sent_at >= now() - interval '1 day') sent_today
        from sender_accounts a where a.key=$1`, [key]);
      accounts.set(key, a ?? null);
    }
    return accounts.get(key)!;
  };
  const hold = async (d: Due, why: string) => { out.push({ id: d.id, email: d.email, program: d.program, stage: d.stage, result: "held: " + why }); if (!dry) await db.query("update session_auto_sends set status='held', reason=$2, updated_at=now() where id=$1", [d.id, why]); };
  let sent = 0;
  for (const d of due) {
    const s = settings.find((x) => x.program === d.program);
    if (!s) { await hold(d, "no settings for this program"); continue; }
    const gate = !s.enabled ? `${d.program} automation is off` : !cfg.engine_enabled ? "the sending engine master switch is off" : !ap.allow_send ? "the Send email approval is off" : !inWindow(cfg) ? "outside the send window" : null;
    if (gate && !dry) { await hold(d, gate); continue; }
    const a = await account(s.sender_account_key);
    const accBlock = !a ? `sending account ${s.sender_account_key} not found` : !a.secret_ciphertext ? `${String(a.email)} has no app password yet` : a.status !== "active" ? `${String(a.email)} is ${String(a.status)}` :
      (a.managed_by_kartik || a.kind === "kartik") && !cfg.engine_allow_kartik_accounts ? `${String(a.email)} is still marked as Kartik-managed` : Number(a.sent_today) >= Number(a.daily_cap) ? `daily cap reached for ${String(a.email)}` : null;
    const reasons = await checkRecipient(db, d.email);
    if (reasons.length) { out.push({ id: d.id, email: d.email, program: d.program, stage: d.stage, result: "skipped: " + reasons[0].label }); if (!dry) await db.query("update session_auto_sends set status='skipped', reason=$2, updated_at=now() where id=$1", [d.id, reasons[0].label]); continue; }
    if (!d.html || !d.subject) { await hold(d, "the template has no subject or design"); continue; }
    const text = (d.info ?? "").toLowerCase();
    const niche = niches.find((n) => (n.match_words ?? "").split(",").map((w) => w.trim().toLowerCase()).filter((w) => w.length > 2).some((w) => text.includes(w))) ?? niches.find((n) => /anyone else/i.test(n.value));
    const values: Record<string, string> = {
      first_name: (d.first_name ?? "").trim(), Date: fmtDate(d.event_date), Time: s.session_time ?? "", Meeting_ID: s.meeting_id ?? "", Passcode: s.passcode ?? "",
      Zoom_Link: s.zoom_link ?? "", Register_Link: s.register_link ?? "", Next_Date: s.next_date ?? "", Executive_Name: s.executive_name ?? "", Executive_Phone: s.executive_phone ?? "",
      Industry_Proof_Line: (d.program === "BSSO" ? niche?.bss_line : niche?.pso_line) ?? "", Proof_Video_Name: niche?.video_name ?? "", Proof_Video_Link: niche?.video_link ?? "",
      Proof_Video_Thumb: thumbUrl(niche?.video_link),
    };
    const missing = new Set<string>();
    const fill = (str: string, html: boolean) => str.replace(TAG_RE, (_m, name: string, fallback?: string) => { const v = (values[name] ?? "").trim() || (fallback ?? "").trim(); if (!v) missing.add(name.replace(/_/g, " ")); return html ? esc(v) : v; });
    const subject = fill(d.subject, false); let html = fill(values.Proof_Video_Thumb ? d.html : dropThumb(d.html), true);
    if (missing.size) { await hold(d, "missing " + [...missing].join(", ")); continue; }
    if (accBlock) { await hold(d, accBlock); continue; }
    if (dry) { out.push({ id: d.id, email: d.email, program: d.program, stage: d.stage, result: `ready: "${subject}" from ${String(a!.email)}${gate ? ` (waits because ${gate})` : ""}` }); continue; }
    const domain = String(a!.email).split("@")[1] ?? "localhost";
    const rfc = `<mm-auto-${Date.now()}-${randomBytes(6).toString("hex")}@${domain}>`;
    const token = newToken();
    if (cfg.tracking_enabled) html = instrument(html, cfg.tracking_base_url, token);
    const [m] = await db.query<{ id: number }>(`insert into messages(sender_account_id,legacy_list,rfc_message_id,subject,body_html,status,scheduled_for,sent_at,logged_at,is_dry_run,external_key,recipient_email,step_no,tracking_token)
      values ($1,$2,$3,$4,$5,'sending',now(),now(),now(),false,$6,$7,1,$8) returning id::int`,
      [a!.id, `session-auto:${d.program}:${d.stage}`, rfc, subject, html, "session-auto:" + d.id, d.email, cfg.tracking_enabled ? token : null]);
    try {
      const r = await deliver(a as never, decrypt(String(a!.secret_ciphertext)), { to: d.email, subject, html, messageId: rfc, inReplyTo: null }, { brevoEnabled: cfg.brevo_sending_enabled, brevoUrl: cfg.brevo_api_url });
      await db.query("update messages set status='sent', provider=$2, sent_at=now() where id=$1", [m.id, r.provider]);
      await db.query("update session_auto_sends set status='sent', message_id=$2, sent_at=now(), reason=null, updated_at=now() where id=$1", [d.id, m.id]);
      a!.sent_today = Number(a!.sent_today) + 1; sent++;
      out.push({ id: d.id, email: d.email, program: d.program, stage: d.stage, result: "sent" });
    } catch (err) {
      const em = (err as Error).message.slice(0, 300);
      await db.query("update messages set status='failed', error=$2 where id=$1", [m.id, em]);
      await db.query("update session_auto_sends set status='failed', reason=$2, updated_at=now() where id=$1", [d.id, em]);
      out.push({ id: d.id, email: d.email, program: d.program, stage: d.stage, result: "failed: " + em });
    }
  }
  if (sent) await activity(db, "send", `PSO / BSSO automation sent ${sent} email${sent > 1 ? "s" : ""}`, { sent });
  return { dry_run: dry, checked: due.length, sent, results: out };
}

/** Plan, then send what is due. Used by the scheduled run and by "Run now" (dry run unless asked to send). */
export async function run(db: Database, opts: { dryRun?: boolean } = {}) {
  const p = await plan(db);
  const s = await send(db, { dryRun: opts.dryRun });
  return { planned: p, ...s };
}

export async function overview(db: Sql) {
  const [settings, counts, recent, auto] = await Promise.all([
    getSettings(db),
    db.query<{ program: string; stage: string; status: string; n: number }>("select program, stage, status, count(*)::int n from session_auto_sends group by 1,2,3"),
    db.query(`select q.id::int id, q.program, q.stage, q.event_date::text event_date, q.email, q.status, q.reason, q.planned_for::text planned_for, q.sent_at,
        coalesce(nullif(trim(coalesce(l.first_name,'')||' '||coalesce(l.last_name,'')),''), q.email) name
      from session_auto_sends q left join public.leads l on l.id=q.lead_id order by q.updated_at desc limit 60`),
    db.query<{ program: string; stage: string; n: number }>("select program, stage, count(*)::int n from template_library where channel='email' and auto_enabled group by 1,2"),
  ]);
  return { settings, counts, recent, auto };
}
