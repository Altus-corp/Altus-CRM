import { MM_BASE } from "@mm/lib/base";
import { ask, AskError, buildContext } from "@mm/lib/ask";
import { overview } from "@mm/lib/overview";
import { drill, contactTimeline, parseSpec, DrillError } from "@mm/lib/drill";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Database } from "@mm/lib/db";
import { activity, approvals, audit, decrypt, encrypt, getSetting, last4, publicAccount, setSetting, sha256, defaultApprovals } from "@mm/lib/app";
import { dnsCheck, testBrevo, testImap, testResend, testSmtp } from "@mm/lib/connect";
import { metricCatalog, runMetric } from "@mm/lib/metrics";
import { simulate, type Workflow } from "@mm/lib/simulate";
import { blocksToHtml, copyWarnings, type Block } from "@mm/lib/email-render";
import { createBufferPost, fetchOrgsAndChannels, fetchPosts } from "@mm/lib/buffer";
import { reimport } from "@mm/lib/reimport";
import { getIntegration } from "@mm/lib/integrations";
import { getConfig } from "@mm/lib/config";
import { runtime } from "@mm/lib/runtime";
import { buildScope, parseScope, privileged, type Caller } from "@mm/lib/api/auth";
import { parseFilter, filterWhere } from "@mm/lib/contact-filter";
import { registerRound2, applyAttrsTags } from "@mm/lib/api/v1-round2";
import { getLinkedContacts } from "@mm/lib/contact-links";
import { registerRound4 } from "@mm/lib/api/v1-round4";
import { registerInbox } from "@mm/lib/api/v1-inbox";
import { registerSocialCalendars } from "@mm/lib/api/v1-social-calendars";
import { enrollCampaign } from "@mm/lib/engine";
import { overrideTimeline } from "@mm/lib/send-guard";

export class HttpError extends Error { constructor(public status: number, message: string, public data?: Record<string, unknown>) { super(message); } }
export type Ctx = { db: Database; params: Record<string, string>; query: URLSearchParams; body: Record<string, unknown>; caller: Caller; request: Request };
type Handler = (ctx: Ctx) => Promise<unknown>;
const routes: { method: string; parts: string[]; handler: Handler; doc: string }[] = [];
export function route(method: string, path: string, doc: string, handler: Handler) { routes.push({ method, parts: path.split("/").filter(Boolean), handler, doc }); }

export const str = (v: unknown, max = 5000) => (typeof v === "string" ? v.slice(0, max) : v == null ? null : String(v).slice(0, max));
export const int = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d; };
export const need = (v: unknown, name: string) => { if (v == null || v === "") throw new HttpError(400, `${name} is required`); return v; };
export const uuid = (v: string) => { if (!/^[0-9a-f-]{36}$/i.test(v)) throw new HttpError(404, "Not found"); return v; };
export const page = (q: URLSearchParams) => ({ limit: Math.min(500, Math.max(1, int(q.get("limit"), 50))), offset: Math.max(0, int(q.get("offset"), 0)) });
export async function requireApproval(db: Database, flag: keyof typeof defaultApprovals, body: Record<string, unknown>) {
  const a = await approvals(db);
  if (!a[flag]) throw new HttpError(403, `This action needs the "${flag}" approval, which is off. Turn it on in Settings → Approvals first.`);
  if (body.approve !== true) throw new HttpError(403, "Pass approve: true to confirm this action.");
}
export const accountCols = "id,key,email,display_name,kind,managed_by_kartik,direct_send,daily_cap,send_window_start::text,send_window_end::text,min_gap_seconds,status,smtp_host,smtp_port,smtp_security,imap_host,imap_port,username,secret_last4,secret_ciphertext,note,last_test,created_at,updated_at";

// ---------------- meta ----------------
route("GET", "", "API index", async () => ({ name: "Marketing Manager API", version: 1, routes: routes.map((r) => `${r.method} /api/v1/${r.parts.join("/")} — ${r.doc}`) }));
route("GET", "stats", "Headline stats (all time and today)", async ({ db, query }) => {
  const f = { account: query.get("account"), campaign: query.get("campaign"), days: query.get("days") ? int(query.get("days"), 30) : null };
  const keys = ["sent_total", "bounces_total", "replies_total", "opens_total", "clicks_total", "bounce_rate", "reply_rate", "contacts_total", "suppression_total"];
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = ((await runMetric(db, k, f)) as { value: number }).value;
  out.cap_today = await runMetric(db, "cap_today", f);
  out.reimport = await getSetting(db, "reimport", {});
  return out;
});
route("GET", "metrics", "List available metrics", async () => metricCatalog);
route("GET", "overview", "Home overview board: funnel, sends by account, weekday opens/replies, 12-week trend, period comparison (?days=30)", async ({ db, query }) => overview(db, int(query.get("days"), 30)));
route("GET", "drill", "Drill-down (read-only): who is behind a number. ?metric=sent|delivered|open|click|reply|bounce|opt_out|enrolled|dns&unit=people|events&from=&to=&date=&week=&dow=&account=&campaign=&step=&sentFrom=&sentTo=&minCount=&category=&q=&sort=&dir=&page=&size=", async ({ db, query }) => {
  try { return await drill(db, parseSpec(Object.fromEntries(query.entries()))); } catch (e) { if (e instanceof DrillError) throw new HttpError(400, e.message); throw e; }
});
route("GET", "drill/contact/:id", "Contact timeline for the drill-down drawer (read-only): emails, opens, clicks, replies, bounces, do-not-send, tags, campaigns", async ({ db, params }) => {
  try { return await contactTimeline(db, params.id); } catch (e) { if (e instanceof DrillError) throw new HttpError(404, e.message); throw e; }
});
route("GET", "metrics/:id", "Run a metric (?account=&campaign=&days=)", async ({ db, params, query }) =>
  runMetric(db, params.id, { account: query.get("account") || null, campaign: query.get("campaign") || null, days: query.get("days") ? int(query.get("days"), 30) : null }));

// ---------------- activity / ingest ----------------
route("GET", "activity", "Live activity feed (?since=id)", async ({ db, query }) =>
  db.query("select id::int,kind,title,detail,account_key,campaign_id,source,created_at from activity_events where id > $1 order by id desc limit $2", [int(query.get("since"), 0), Math.min(200, int(query.get("limit"), 50))]));
route("POST", "events", "Push events (campaign_run, send, bounce, reply, note) so they appear live", async ({ db, body, caller }) => {
  const items = Array.isArray(body.events) ? body.events as Record<string, unknown>[] : [body];
  let n = 0;
  for (const e of items.slice(0, 500)) {
    const kind = str(e.kind ?? e.type, 40) ?? "note";
    if (!["campaign_run", "send", "bounce", "reply", "note", "error", "social"].includes(kind)) throw new HttpError(400, `Unknown event kind ${kind}`);
    await activity(db, kind, str(e.title, 300) ?? kind, (e.detail as Record<string, unknown>) ?? {}, { account: str(e.account, 40), campaign: null, source: caller.via === "key" ? `api:${caller.name}` : "admin" });
    n++;
  }
  return { accepted: n };
});
route("POST", "admin/reimport", "Re-import Kartik campaign data now (read-only copy)", async ({ db }) => reimport(db, "manual"));
route("GET", "admin/reimport", "Last re-import status", async ({ db }) => getSetting(db, "reimport", {}));

// ---------------- accounts ----------------
route("GET", "accounts", "Sending accounts (no secrets)", async ({ db }) =>
  (await db.query<Record<string, unknown>>(`select ${accountCols},
    (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and (m.sent_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date) sent_today
    from sender_accounts a where status<>'disabled' order by managed_by_kartik desc, created_at`)).map(publicAccount));
route("POST", "accounts", "Add a sending account (smtp | brevo | resend). Always created paused.", async ({ db, body }) => {
  const cfg = await getConfig(db);
  const kind = String(need(body.kind, "kind"));
  if (!["smtp", "brevo", "resend"].includes(kind)) throw new HttpError(400, "kind must be smtp, brevo or resend");
  const email = String(need(body.email, "email")).trim().toLowerCase();
  const secret = String(need(body.secret, kind === "smtp" ? "app password" : "API key"));
  const key = (kind + "-" + email.replace(/[^a-z0-9]+/g, "-")).slice(0, 60);
  const note = kind === "brevo" ? "Brevo is not used for campaign sends (standing rule). Stays paused." : "Created paused. Activate only after a template and recipients are ready.";
  const [row] = await db.query<{ id: string }>(`insert into sender_accounts(key,email,display_name,kind,daily_cap,send_window_start,send_window_end,min_gap_seconds,status,
      smtp_host,smtp_port,smtp_security,imap_host,imap_port,username,secret_ciphertext,secret_last4,note)
    values ($1,$2,$3,$4,$5,$6::time,$7::time,$8,'paused',$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
    [key, email, str(body.display_name, 120) ?? email, kind, int(body.daily_cap, cfg.default_daily_cap), str(body.window_start, 5) ?? cfg.default_window_start, str(body.window_end, 5) ?? cfg.default_window_end, int(body.min_gap_seconds, 60),
      kind === "smtp" ? str(need(body.smtp_host, "smtp_host"), 200) : null, kind === "smtp" ? int(body.smtp_port, 587) : null, kind === "smtp" ? (str(body.smtp_security, 10) ?? "starttls") : null,
      kind === "smtp" ? str(body.imap_host, 200) : null, kind === "smtp" ? int(body.imap_port, 993) : null, kind === "smtp" ? (str(body.username, 200) ?? email) : null,
      encrypt(secret), last4(secret), note]);
  await audit(db, "account.create", "sender_account", row.id, { kind, email });
  await activity(db, "note", `Sending account added (paused): ${email}`, { kind });
  return { id: row.id, status: "paused" };
});
route("PATCH", "accounts/:id", "Update caps, window, gap, names (and optionally replace secret)", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const [acc] = await db.query<{ managed_by_kartik: boolean }>("select managed_by_kartik from sender_accounts where id=$1", [id]);
  if (!acc) throw new HttpError(404, "Not found");
  if (acc.managed_by_kartik) throw new HttpError(409, "This account is managed by the Kartik sender and is read-only here.");
  await db.query(`update sender_accounts set display_name=coalesce($2,display_name), daily_cap=coalesce($3,daily_cap), send_window_start=coalesce($4::time,send_window_start),
    send_window_end=coalesce($5::time,send_window_end), min_gap_seconds=coalesce($6,min_gap_seconds), smtp_host=coalesce($7,smtp_host), smtp_port=coalesce($8,smtp_port),
    imap_host=coalesce($9,imap_host), imap_port=coalesce($10,imap_port), username=coalesce($11,username), updated_at=now() where id=$1`,
    [id, str(body.display_name, 120), body.daily_cap != null ? int(body.daily_cap, 50) : null, str(body.window_start, 5), str(body.window_end, 5),
      body.min_gap_seconds != null ? int(body.min_gap_seconds, 60) : null, str(body.smtp_host, 200), body.smtp_port != null ? int(body.smtp_port, 587) : null,
      str(body.imap_host, 200), body.imap_port != null ? int(body.imap_port, 993) : null, str(body.username, 200)]);
  if (typeof body.secret === "string" && body.secret) await db.query("update sender_accounts set secret_ciphertext=$2, secret_last4=$3 where id=$1", [id, encrypt(body.secret), last4(body.secret)]);
  await audit(db, "account.update", "sender_account", id, { fields: Object.keys(body).filter((k) => k !== "secret") });
  return { ok: true };
});
route("POST", "accounts/:id/pause", "Pause an account", async ({ db, params }) => {
  const id = uuid(params.id);
  const [acc] = await db.query<{ managed_by_kartik: boolean; email: string }>("select managed_by_kartik,email from sender_accounts where id=$1", [id]);
  if (!acc) throw new HttpError(404, "Not found");
  if (acc.managed_by_kartik) throw new HttpError(409, "Kartik-managed accounts are paused/resumed on Kartik's own sender, not here.");
  await db.query("update sender_accounts set status='paused', updated_at=now() where id=$1", [id]);
  await audit(db, "account.pause", "sender_account", id); await activity(db, "note", `Paused ${acc.email}`);
  return { ok: true, status: "paused" };
});
route("POST", "accounts/:id/resume", "Activate an account (only with template + recipients, never Brevo)", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const [acc] = await db.query<{ managed_by_kartik: boolean; kind: string; email: string; secret_ciphertext: string | null }>("select managed_by_kartik,kind,email,secret_ciphertext from sender_accounts where id=$1", [id]);
  if (!acc) throw new HttpError(404, "Not found");
  if (acc.managed_by_kartik) throw new HttpError(409, "Kartik-managed accounts are controlled by Kartik's own sender.");
  if (acc.kind === "brevo") throw new HttpError(409, "Brevo stays paused: standing rule, no Brevo for campaign sends.");
  if (!acc.secret_ciphertext) throw new HttpError(409, "Add credentials first.");
  const campaigns = await db.query<{ id: string; workflow: Workflow }>("select id,workflow from campaigns where legacy_source is null");
  let ready = false;
  for (const c of campaigns) {
    const sends = (c.workflow?.nodes ?? []).filter((n) => (n.type === "send" || n.type === "followup") && n.data.accountId === id && n.data.templateId);
    const trig = (c.workflow?.nodes ?? []).find((n) => n.type === "trigger");
    if (sends.length && trig?.data.listId) {
      const [m] = await db.query<{ n: number }>("select count(*)::int n from list_members where list_id=$1::uuid", [trig.data.listId]);
      if (m.n > 0) { ready = true; break; }
    }
  }
  if (!ready) throw new HttpError(409, "Not ready: this account needs a campaign workflow that uses it with a template and a list with recipients.");
  if (body.approve !== true) throw new HttpError(403, "Pass approve: true to confirm activation.");
  await db.query("update sender_accounts set status='active', updated_at=now() where id=$1", [id]);
  await audit(db, "account.activate", "sender_account", id); await activity(db, "note", `Activated ${acc.email} (live sending still needs per-campaign enablement)`);
  return { ok: true, status: "active" };
});
route("POST", "accounts/:id/test", "Connection test: SMTP+IMAP login or API key check. Sends nothing.", async ({ db, params }) => {
  const id = uuid(params.id);
  const [a] = await db.query<Record<string, string | number | null>>(`select ${accountCols} from sender_accounts where id=$1`, [id]);
  if (!a) throw new HttpError(404, "Not found");
  if (!a.secret_ciphertext) throw new HttpError(409, a.managed_by_kartik ? "No credentials stored yet: Settings → Import credentials from Kartik." : "No credentials stored");
  const secret = decrypt(String(a.secret_ciphertext));
  const results = [];
  if (a.kind === "smtp" || (a.kind === "kartik" && a.smtp_host)) {
    results.push({ check: "smtp", ...(await testSmtp({ host: String(a.smtp_host), port: Number(a.smtp_port), security: String(a.smtp_security), user: String(a.username), pass: secret })) });
    if (a.imap_host) results.push({ check: "imap", ...(await testImap({ host: String(a.imap_host), port: Number(a.imap_port ?? 993), user: String(a.username), pass: secret })) });
  } else if (a.kind === "brevo") results.push({ check: "brevo", ...(await testBrevo(secret)) });
  else if (a.kind === "resend") results.push({ check: "resend", ...(await testResend(secret)) });
  await db.query("update sender_accounts set last_test=$2::jsonb where id=$1", [id, JSON.stringify(results)]);
  return { results };
});
route("GET", "dns/:domain", "SPF / DKIM / DMARC lookup (DNS only)", async ({ params }) => dnsCheck(params.domain));
route("DELETE", "accounts/:id", "Remove an account (needs allow_delete approval)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_delete", body);
  const id = uuid(params.id);
  await db.query("update sender_accounts set status='disabled', secret_ciphertext=null, updated_at=now() where id=$1 and not managed_by_kartik", [id]);
  await audit(db, "account.remove", "sender_account", id); return { ok: true };
});

// Drop orphaned / self-looping / duplicate lines so a stale edge can never break a dry run or the engine.
const NODE_ALIAS: Record<string, string> = { email: "send", send_email: "send", follow_up: "followup", delay: "wait", audience: "trigger", end: "stop" };
function cleanWorkflow(body: Record<string, unknown>) {
  const nodes = ((Array.isArray(body.nodes) ? body.nodes : []) as { id: string; type?: unknown }[])
    .map((n) => (n && typeof n.type === "string" && NODE_ALIAS[n.type] ? { ...n, type: NODE_ALIAS[n.type] } : n));
  const ids = new Set(nodes.map((n) => n?.id));
  const seen = new Set<string>();
  const edges = ((Array.isArray(body.edges) ? body.edges : []) as { id?: string; source: string; target: string; sourceHandle?: string | null }[])
    .filter((e) => e && ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
    .filter((e) => { const k = `${e.source}|${e.sourceHandle ?? ""}|${e.target}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { nodes, edges };
}
// ---------------- campaigns & workflows ----------------
const campaignSelect = `select c.id,c.name,c.offer,c.description,c.legacy_source,c.legacy_key,c.live_enabled,c.color,c.created_at,c.updated_at,c.start_at,c.end_at,
  case when c.legacy_source='kartik' then (case when max(m.sent_at) > now() - interval '3 days' then 'running' else 'completed' end) else c.status end status,
  count(distinct en.contact_id)::int audience, count(m.id) filter (where m.status='sent')::int sent,
  min(m.sent_at) first_sent, max(m.sent_at) last_sent,
  (select a.key from sender_accounts a where a.id = min(en.sender_account_id::text)::uuid) account
  from campaigns c left join enrollments en on en.campaign_id=c.id left join messages m on m.enrollment_id=en.id`;
route("GET", "campaigns", "All campaigns (app + live Kartik batches)", async ({ db }) =>
  db.query(`${campaignSelect} group by c.id order by coalesce(max(m.sent_at), c.created_at) desc`));
route("GET", "campaigns/:id", "One campaign with workflow and step stats", async ({ db, params }) => {
  const id = uuid(params.id);
  const [c] = await db.query<Record<string, unknown>>(`${campaignSelect} where c.id=$1 group by c.id`, [id]);
  if (!c) throw new HttpError(404, "Not found");
  const [w] = await db.query<{ workflow: Workflow }>("select workflow from campaigns where id=$1", [id]);
  const steps = await db.query(`select s.step_no, count(m.id) filter (where m.status='sent')::int sent, max(m.sent_at) last_sent
    from sequence_steps s left join messages m on m.step_id=s.id where s.campaign_id=$1 group by s.step_no order by s.step_no`, [id]);
  return { ...c, workflow: w.workflow, steps };
});
route("POST", "campaigns", "Create a campaign (draft)", async ({ db, body }) => {
  const [row] = await db.query<{ id: string }>(`insert into campaigns(name,offer,description,status,start_at,end_at,color,workflow) values ($1,$2,$3,coalesce($4,'draft'),$5,$6,$7,coalesce($8::jsonb,'{"nodes":[],"edges":[]}'::jsonb)) returning id`,
    [str(need(body.name, "name"), 200), str(body.offer, 60), str(body.description, 2000), body.status && ["draft", "scheduled", "paused"].includes(String(body.status)) ? body.status : null,
      str(body.start_at, 40), str(body.end_at, 40), str(body.color, 20), body.workflow ? JSON.stringify(cleanWorkflow(body.workflow as Record<string, unknown>)) : null]);
  await activity(db, "campaign_run", `Campaign created: ${String(body.name)}`, {}, { campaign: row.id });
  return { id: row.id };
});
route("PATCH", "campaigns/:id", "Update campaign fields / status (draft, scheduled, paused, completed, archived)", async ({ db, params, body }) => {
  const id = uuid(params.id);
  if (body.status === "running") throw new HttpError(409, "Use POST campaigns/:id/start (needs the Send email approval) to run a campaign.");
  if (body.live_enabled === true) await requireApproval(db, "allow_send", body);
  await db.query(`update campaigns set name=coalesce($2,name), offer=coalesce($3,offer), description=coalesce($4,description), status=coalesce($5,status),
    start_at=coalesce($6::timestamptz,start_at), end_at=coalesce($7::timestamptz,end_at), color=coalesce($8,color), live_enabled=coalesce($9,live_enabled), updated_at=now()
    where id=$1 and legacy_source is null`, [id, str(body.name, 200), str(body.offer, 60), str(body.description, 2000),
    body.status && ["draft", "scheduled", "paused", "completed", "archived"].includes(String(body.status)) ? body.status : null,
    str(body.start_at, 40), str(body.end_at, 40), str(body.color, 20), typeof body.live_enabled === "boolean" ? body.live_enabled : null]);
  return { ok: true };
});
route("PUT", "campaigns/:id/workflow", "Save the workflow graph {nodes, edges}", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const wf = cleanWorkflow(body);
  if (JSON.stringify(wf).length > 500000) throw new HttpError(413, "Workflow too large");
  const r = await db.query("update campaigns set workflow=$2::jsonb, updated_at=now() where id=$1 and legacy_source is null returning id", [id, JSON.stringify(wf)]);
  if (!r.length) throw new HttpError(409, "Kartik campaigns are read-only here.");
  return { ok: true };
});
route("POST", "campaigns/:id/simulate", "Dry-run simulation: counts and dates per step", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const [c] = await db.query<{ workflow: Workflow; start_at: string | null }>("select workflow,start_at from campaigns where id=$1", [id]);
  if (!c) throw new HttpError(404, "Not found");
  const wf = body.nodes ? { nodes: body.nodes as Workflow["nodes"], edges: body.edges as Workflow["edges"] } : c.workflow;
  return simulate(db, structuredClone(wf), c.start_at);
});
route("POST", "campaigns/:id/run", "Start live sending: enroll the audience and mark running {approve:true} (needs allow_send; the engine master switch decides when mail actually goes)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_send", body);
  const id = uuid(params.id);
  const r = await enrollCampaign(db, id).catch((e) => { throw new HttpError(409, (e as Error).message); });
  await db.query("update campaigns set status='running', live_enabled=true, updated_at=now() where id=$1 and legacy_source is null", [id]);
  await audit(db, "campaign.start", "campaign", id, r);
  return { ok: true, ...r, note: "Enrolled and running. Emails go out only while the Direct sending engine is ON, inside the send window." };
});
route("DELETE", "campaigns/:id", "Delete a draft campaign (needs allow_delete)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_delete", body);
  await db.query("delete from campaigns where id=$1 and legacy_source is null", [uuid(params.id)]); return { ok: true };
});

// ---------------- templates ----------------
route("GET", "templates", "Email templates", async ({ db }) => db.query("select id,name,subject,mode,updated_at,created_at from email_templates order by updated_at desc"));
route("GET", "templates/:id", "One template (blocks + html)", async ({ db, params }) => {
  const [t] = await db.query("select * from email_templates where id=$1", [uuid(params.id)]); if (!t) throw new HttpError(404, "Not found"); return t;
});
function templateHtml(body: Record<string, unknown>, footer?: string) {
  return body.mode === "html" ? String(body.html ?? "") : blocksToHtml((body.blocks as Block[]) ?? [], footer);
}
route("POST", "templates", "Create a template {name, subject, mode: blocks|html, blocks?, html?}", async ({ db, body }) => {
  const html = templateHtml(body, (await getConfig(db)).email_footer);
  const [row] = await db.query<{ id: string }>("insert into email_templates(name,subject,mode,blocks,html) values ($1,$2,$3,$4::jsonb,$5) returning id",
    [str(need(body.name, "name"), 200), str(body.subject, 300) ?? "", body.mode === "html" ? "html" : "blocks", JSON.stringify(body.blocks ?? []), html]);
  return { id: row.id, warnings: copyWarnings(html + " " + String(body.subject ?? ""), await getConfig(db)) };
});
route("PATCH", "templates/:id", "Update a template", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const html = body.mode || body.blocks || body.html ? templateHtml(body, (await getConfig(db)).email_footer) : null;
  await db.query(`update email_templates set name=coalesce($2,name), subject=coalesce($3,subject), mode=coalesce($4,mode), blocks=coalesce($5::jsonb,blocks), html=coalesce($6,html), updated_at=now() where id=$1`,
    [id, str(body.name, 200), str(body.subject, 300), body.mode === "html" || body.mode === "blocks" ? body.mode : null, body.blocks ? JSON.stringify(body.blocks) : null, html]);
  return { ok: true, warnings: copyWarnings((html ?? "") + " " + String(body.subject ?? ""), await getConfig(db)) };
});
route("DELETE", "templates/:id", "Delete a template (needs allow_delete)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_delete", body); await db.query("delete from email_templates where id=$1", [uuid(params.id)]); return { ok: true };
});
route("GET", "ai/context", "The exact read-only data snapshot the Overview AI box answers from (admin / full-access key only)", async ({ db, caller }) => {
  if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
  return buildContext(db);
});
route("POST", "ai/ask", "Ask your data (read-only). {question} → {answer, numbers, links}. Uses the AI keys from Settings; never changes anything.", async ({ db, body }) => {
  try { return await ask(db, String(need(body.question, "question"))); }
  catch (e) { if (e instanceof AskError) throw new HttpError(e.status, e.message); throw e; }
});
route("POST", "ai/draft", "AI-assisted email draft. Provider order from Settings (ai_provider: auto tries OpenAI, DeepSeek, Groq; falls through on a rejected key)", async ({ db, body }) => {
  const prompt = String(need(body.prompt, "prompt")).slice(0, 4000);
  const cfg = await getConfig(db);
  const sys = cfg.ai_system_prompt.replace(/\{company\}/g, cfg.company_name).replace(/\{founder\}/g, cfg.founder_name).replace(/\{product\}/g, cfg.product_name).replace(/\{banned\}/g, cfg.banned_terms.join(", ")) + " Return JSON {subject, paragraphs: string[], button_label?, button_url?}.";
  const all = { openai: [cfg.ai_openai_url, cfg.ai_openai_model], deepseek: [cfg.ai_deepseek_url, cfg.ai_deepseek_model], groq: [cfg.ai_groq_url, cfg.ai_groq_model] } as Record<string, [string, string]>;
  const order = cfg.ai_provider === "auto" ? ["openai", "deepseek", "groq"] : [cfg.ai_provider];
  const errors: string[] = [];
  for (const name of order) {
    const key = all[name] && await getIntegration(db, name); if (!key) continue;
    const [url, model] = all[name];
    const r = await fetch(url, {
      method: "POST", headers: { Authorization: `Bearer ${key.trim()}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ model, temperature: 0.6, response_format: { type: "json_object" }, messages: [{ role: "system", content: sys }, { role: "user", content: prompt }] }),
    });
    if (!r.ok) { errors.push(`${name}: HTTP ${r.status}${r.status === 401 ? " (key rejected)" : ""}`); if (r.status === 401 || r.status === 403 || r.status === 404) continue; break; }
    const j = await r.json() as { choices: { message: { content: string } }[] };
    const txt = j.choices[0].message.content.replace(/^```(json)?|```$/g, "").trim();
    const draft = JSON.parse(txt) as { subject: string; paragraphs: string[]; button_label?: string; button_url?: string };
    return { ...draft, provider: name, warnings: copyWarnings(draft.subject + " " + (draft.paragraphs ?? []).join(" "), cfg) };
  }
  if (!errors.length) throw new HttpError(409, "No AI key stored. Add OPENAI_API_KEY, DEEPSEEK_API_KEY or GROQ_API_KEY and run Settings → Import keys.");
  throw new HttpError(502, "AI provider failed — " + errors.join("; "));
});

// ---------------- lists & contacts ----------------
route("GET", "lists", "Lists with member counts", async ({ db }) =>
  db.query("select l.id,l.name,l.kind,l.source_file,l.created_at,(select count(*)::int from list_members m where m.list_id=l.id) members from lists l order by l.created_at desc"));
route("POST", "lists", "Create a static list {name}", async ({ db, body }) => {
  const [row] = await db.query<{ id: string }>("insert into lists(name,kind) values ($1,'static') returning id", [str(need(body.name, "name"), 200)]); return { id: row.id };
});
route("POST", "lists/:id/members", "Add contacts to a list {contacts:[{email,first_name,...}]} — do-not-send addresses are skipped", async ({ db, params, body }) => {
  const id = uuid(params.id);
  const rows = (Array.isArray(body.contacts) ? body.contacts : []) as Record<string, unknown>[];
  if (rows.length > 20000) throw new HttpError(413, "Max 20,000 contacts per call");
  const source = str(body.source, 120) ?? "import:app";
  let added = 0, created = 0; const skipped: { email: string; reason: string }[] = [];
  const seen = new Set<string>();
  const suppressed = new Set((await db.query<{ email: string }>("select lower(email) email from suppression")).map((r) => r.email));
  for (const r of rows) {
    const email = String(r.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { if (email) skipped.push({ email, reason: "invalid email" }); continue; }
    if (seen.has(email)) { skipped.push({ email, reason: "duplicate in file" }); continue; }
    seen.add(email);
    if (suppressed.has(email)) { skipped.push({ email, reason: "on do-not-send list" }); continue; }
    let companyId: string | null = null;
    if (r.company) { const [co] = await db.query<{ id: string | null }>("select marketing.company_id($1) id", [String(r.company).slice(0, 200)]); companyId = co?.id ?? null; }
    // People are CRM leads: an email already on a lead uses that lead; a new one is added to the CRM (unassigned).
    const [had] = await db.query<{ id: string }>("select id from contacts where email=$1 order by created_at, id limit 1", [email]);
    const [c] = had ? [{ id: had.id, inserted: false }] : (await db.query<{ id: string }>(`insert into contacts(email,first_name,last_name,full_name,phone,job_title,company_id,city,source)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [email, str(r.first_name, 100), str(r.last_name, 100), str(r.full_name ?? [r.first_name, r.last_name].filter(Boolean).join(" "), 200), str(r.phone, 40), str(r.job_title, 120), companyId, str(r.city, 100), source])).map((x) => ({ id: x.id, inserted: true }));
    if (c.inserted) created++;
    await applyAttrsTags(db, c.id, r);
    const ins = await db.query("insert into list_members(list_id,contact_id) values ($1,$2) on conflict do nothing returning list_id", [id, c.id]);
    if (ins.length) added++;
  }
  await activity(db, "note", `Imported ${added} contacts into a list (${skipped.length} skipped)`, { list: id });
  return { added, created, skipped: skipped.length, skipped_detail: skipped.slice(0, 200) };
});
route("GET", "contacts", "Contacts (?q=&source=&status=replied|bounced|suppressed|never_sent&list=&limit=&offset=)", async ({ db, query }) => {
  const { limit, offset } = page(query);
  const v: unknown[] = []; const w: string[] = [];
  const q = query.get("q"); if (q) { v.push("%" + q + "%"); w.push(`(c.email ilike $${v.length} or c.full_name ilike $${v.length} or co.name ilike $${v.length})`); }
  const s = query.get("source"); if (s === "__none__") w.push("c.source is null"); else if (s) { v.push(s); w.push(`c.source=$${v.length}`); }
  const l = query.get("list"); if (l) { v.push(l); w.push(`c.id in (select contact_id from list_members where list_id=$${v.length}::uuid)`); }
  const fl = parseFilter(query.get("filter")); if (fl) w.push(filterWhere(fl, v));
  const st = query.get("status");
  if (st === "replied") w.push("exists(select 1 from events e where e.contact_id=c.id and e.type='reply')");
  if (st === "bounced") w.push("exists(select 1 from events e where e.contact_id=c.id and e.type='bounce')");
  if (st === "suppressed") w.push("exists(select 1 from suppression s where s.email=c.email)");
  if (st === "never_sent") w.push("not exists(select 1 from messages m where m.contact_id=c.id and m.status='sent')");
  const where = w.length ? "where " + w.join(" and ") : "";
  const [t] = await db.query<{ n: number }>(`select count(*)::int n from contacts c left join companies co on co.id=c.company_id ${where}`, v);
  v.push(limit, offset);
  const rows = await db.query(`select c.id,c.email,c.full_name,c.first_name,c.last_name,c.custom,
      (select coalesce(array_agg(t.name order by t.name),'{}') from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id) tags,c.phone,c.job_title,c.city,c.source,co.name company,
      (select count(*)::int from messages m where m.contact_id=c.id and m.status='sent') sent,
      (select max(m.sent_at) from messages m where m.contact_id=c.id and m.status='sent') last_sent,
      exists(select 1 from events e where e.contact_id=c.id and e.type='reply') replied,
      exists(select 1 from events e where e.contact_id=c.id and e.type='bounce') bounced,
      exists(select 1 from suppression s where s.email=c.email) suppressed
    from contacts c left join companies co on co.id=c.company_id ${where} order by c.updated_at desc, c.email limit $${v.length - 1} offset $${v.length}`, v);
  return { total: t.n, rows };
});
route("GET", "contacts/sources", "Distinct contact sources", async ({ db }) => db.query("select coalesce(source,'__none__') source, count(*)::int n from contacts group by 1 order by 2 desc"));
route("GET", "contacts/:id", "One contact with full timeline", async ({ db, params }) => {
  const id = uuid(params.id);
  const [c] = await db.query<Record<string, unknown>>(`select c.*, co.name company, s.category suppression_category, s.remarks suppression_remarks, s.added_at suppressed_at
    from contacts c left join companies co on co.id=c.company_id left join suppression s on s.email=c.email where c.id=$1`, [id]);
  if (!c) throw new HttpError(404, "Not found");
  const tagRows = await db.query<{ name: string }>("select t.name from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=$1 order by t.name", [id]);
  (c as Record<string, unknown>).tags = tagRows.map((t) => t.name);
  const linked = await getLinkedContacts(db, id);
  const allIds = [id, ...linked.map((l) => l.id)];
  const allEmails = [String(c.email).toLowerCase(), ...linked.map((l) => l.email.toLowerCase())];
  const messages = await db.query(`select m.id::int, m.step_no, m.legacy_list, m.recipient_email::text, m.subject, m.status, m.error, m.sent_at, m.logged_at, m.rfc_message_id, m.is_dry_run, a.key account, a.email account_email, cp.name campaign
    from messages m left join sender_accounts a on a.id=m.sender_account_id left join enrollments en on en.id=m.enrollment_id left join campaigns cp on cp.id=en.campaign_id
    where m.contact_id = any($1::uuid[]) order by coalesce(m.sent_at,m.logged_at) desc`, [allIds]);
  const events = await db.query<{ id: number; type: string; occurred_at: string; likely_bot: boolean; meta: Record<string, unknown>; source: string; account: string | null }>(`select e.id::int, e.type, e.occurred_at, e.likely_bot, e.meta, e.source, a.key account from events e left join sender_accounts a on a.id=e.sender_account_id
    where e.contact_id = any($1::uuid[]) and e.type<>'sent' order by e.occurred_at desc`, [allIds]);
  const [hasInbox] = await db.query<{ t: string | null }>("select to_regclass('public.inbox_detections')::text t");
  if (hasInbox?.t) {
    const dets = await db.query<{ id: number; kind: string; from_email: string | null; target_email: string | null; received_at: string; subject: string | null; snippet: string | null; remarks: string | null; account: string | null }>(
      `select d.id::int, d.kind, d.from_email::text, d.target_email::text, d.received_at, d.subject, d.snippet, d.remarks, a.key account
       from inbox_detections d left join sender_accounts a on a.id=d.sender_account_id
       where d.kind not in ('bounce', 'bounce_delay')
         and (d.contact_id = any($1::uuid[]) or lower(d.from_email::text) = any($2::text[]) or lower(d.target_email::text) = any($2::text[]))
       order by d.received_at desc`,
      [allIds, allEmails],
    );
    const replyDet = dets.find((d) => d.kind === "reply" && (d.snippet || d.remarks));
    let enrichedFlag = false;
    for (const ev of events) {
      if (ev.type === "reply" && ev.meta?.flag_only && replyDet) {
        ev.meta = { ...ev.meta, snippet: replyDet.snippet ?? replyDet.remarks, subject: replyDet.subject, from: replyDet.from_email, target_email: replyDet.target_email };
        enrichedFlag = true;
      }
    }
    if (replyDet && !enrichedFlag && !events.some((e) => e.type === "reply" && e.meta?.snippet)) {
      events.unshift({
        id: -replyDet.id,
        type: "reply",
        occurred_at: replyDet.received_at,
        likely_bot: false,
        meta: { snippet: replyDet.snippet ?? replyDet.remarks, subject: replyDet.subject, from: replyDet.from_email, target_email: replyDet.target_email },
        source: "inbox_detections",
        account: replyDet.account,
      });
    }
  }
  events.unshift(...(await overrideTimeline(db, String(c.email))) as never[]);
  const enrollments = await db.query(`select en.status, en.stopped_reason, cp.name campaign, a.key account from enrollments en join campaigns cp on cp.id=en.campaign_id join sender_accounts a on a.id=en.sender_account_id where en.contact_id = any($1::uuid[])`, [allIds]);
  const lists = await db.query("select l.id,l.name from list_members lm join lists l on l.id=lm.list_id where lm.contact_id = any($1::uuid[])", [allIds]);
  return { contact: c, messages, events, enrollments, lists, linked_contacts: linked };
});

// ---------------- sends, bounces, replies, suppression ----------------
route("GET", "sends", "Sent emails (?account=&campaign=&days=&limit=&offset=)", async ({ db, query }) => {
  const { limit, offset } = page(query);
  const v: unknown[] = []; const w = ["m.status in ('sent','failed','ambiguous','suppressed','skipped')"];
  if (query.get("account")) { v.push(query.get("account")); w.push(`a.key=$${v.length}`); }
  if (query.get("campaign")) { v.push(query.get("campaign")); w.push(`en.campaign_id=$${v.length}::uuid`); }
  if (query.get("days")) { v.push(int(query.get("days"), 7)); w.push(`m.sent_at > now() - ($${v.length}::int * interval '1 day')`); }
  v.push(limit, offset);
  return db.query(`select m.id::int, c.email, a.key account, m.step_no, m.subject, m.status, m.sent_at, cp.name campaign from messages m
    left join contacts c on c.id=m.contact_id left join sender_accounts a on a.id=m.sender_account_id left join enrollments en on en.id=m.enrollment_id left join campaigns cp on cp.id=en.campaign_id
    where ${w.join(" and ")} order by coalesce(m.sent_at,m.logged_at) desc nulls last limit $${v.length - 1} offset $${v.length}`, v);
});
for (const [path, type] of [["bounces", "bounce"], ["replies", "reply"], ["opens", "open"], ["clicks", "click"]] as const) {
  route("GET", path, `${type} events (?account=&days=&limit=)`, async ({ db, query }) => {
    const { limit, offset } = page(query); const v: unknown[] = [type]; const w = ["e.type=$1"];
    if (query.get("account")) { v.push(query.get("account")); w.push(`a.key=$${v.length}`); }
    if (query.get("days")) { v.push(int(query.get("days"), 7)); w.push(`e.occurred_at > now() - ($${v.length}::int * interval '1 day')`); }
    v.push(limit, offset);
    return db.query(`select e.id::int, c.email, a.key account, e.occurred_at, e.meta, e.likely_bot, e.source from events e left join contacts c on c.id=e.contact_id
      left join sender_accounts a on a.id=e.sender_account_id where ${w.join(" and ")} order by e.occurred_at desc limit $${v.length - 1} offset $${v.length}`, v);
  });
}
route("GET", "suppression", "Do-not-send list (?q=&limit=&offset=)", async ({ db, query }) => {
  const { limit, offset } = page(query); const q = query.get("q");
  return db.query(`select email,category,reason_raw,remarks,added_at,added_by from suppression where ($1::text is null or email ilike '%'||$1||'%') order by added_at desc limit $2 offset $3`, [q, limit, offset]);
});
route("POST", "suppression", "Add to do-not-send {email, category, remarks} (remark required)", async ({ db, body }) => {
  const email = String(need(body.email, "email")).trim().toLowerCase();
  const remarks = String(need(body.remarks, "remarks")).trim();
  const category = String(body.category ?? "manual");
  if (!["hard_bounce", "soft_bounce_final", "opt_out", "not_interested", "complaint", "manual"].includes(category)) throw new HttpError(400, "Invalid category");
  await db.query(`insert into suppression(email,category,remarks,added_at,added_by) values ($1,$2,$3,now(),'user:app') on conflict(email) do update set remarks=suppression.remarks || ' | ' || excluded.remarks`, [email, category, remarks]);
  await activity(db, "note", `Added ${email} to do-not-send`, { category });
  return { ok: true, note: "Added here. The Kartik sender keeps its own list on Kartik; sync it there separately." };
});

// ---------------- dashboards ----------------
route("GET", "dashboards", "Saved dashboards", async ({ db }) => db.query("select id,name,theme,updated_at,jsonb_array_length(widgets)::int widgets from dashboards order by created_at"));
route("GET", "dashboards/:id", "One dashboard", async ({ db, params }) => { const [d] = await db.query("select * from dashboards where id=$1", [uuid(params.id)]); if (!d) throw new HttpError(404, "Not found"); return d; });
route("POST", "dashboards", "Create a dashboard {name, theme?, widgets?, layout?}", async ({ db, body }) => {
  const [row] = await db.query<{ id: string }>("insert into dashboards(name,theme,widgets,layout) values ($1,$2,$3::jsonb,$4::jsonb) returning id",
    [str(need(body.name, "name"), 120), str(body.theme, 20) ?? "forest", JSON.stringify(body.widgets ?? []), JSON.stringify(body.layout ?? [])]);
  return { id: row.id };
});
route("PUT", "dashboards/:id", "Save dashboard {name?, theme?, widgets, layout}", async ({ db, params, body }) => {
  await db.query("update dashboards set name=coalesce($2,name), theme=coalesce($3,theme), widgets=coalesce($4::jsonb,widgets), layout=coalesce($5::jsonb,layout), updated_at=now() where id=$1",
    [uuid(params.id), str(body.name, 120), str(body.theme, 20), body.widgets ? JSON.stringify(body.widgets) : null, body.layout ? JSON.stringify(body.layout) : null]);
  return { ok: true };
});
route("DELETE", "dashboards/:id", "Delete a dashboard (needs allow_delete)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_delete", body); await db.query("delete from dashboards where id=$1", [uuid(params.id)]); return { ok: true };
});

// ---------------- settings: api keys & approvals ----------------
route("GET", "settings/approvals", "Approval flags", async ({ db }) => approvals(db));
route("PUT", "settings/approvals", "Set approval flags {allow_send, allow_publish, allow_delete} (admin or full-access key)", async ({ db, body, caller }) => {
  if (!privileged(caller)) throw new HttpError(403, "Approval flags can only be changed by the admin login or a full-access API key.");
  const next = { allow_send: body.allow_send === true, allow_publish: body.allow_publish === true, allow_delete: body.allow_delete === true };
  await setSetting(db, "approvals", next); await audit(db, "settings.approvals", "settings", null, next); return next;
});
route("GET", "settings/api-keys", "API keys (hashes never returned)", async ({ db }) => db.query("select id,name,prefix,scope,created_at,last_used_at,revoked_at from api_keys order by created_at desc"));
route("POST", "settings/api-keys", "Create an API key {name, scope: read|standard|full, areas?: string[]} (admin or full-access key). The key is shown once.", async ({ db, body, caller }) => {
  if (!privileged(caller)) throw new HttpError(403, "API keys can only be created by the admin login or a full-access API key.");
  const token = "mm_" + randomBytes(24).toString("base64url"); const scope = buildScope(body.scope, body.areas);
  const [row] = await db.query<{ id: string }>("insert into api_keys(name,prefix,key_hash,scope) values ($1,$2,$3,$4) returning id", [str(need(body.name, "name"), 80), token.slice(0, 9), sha256(token), scope]);
  await audit(db, "api_key.create", "api_key", row.id, { name: body.name, scope });
  return { id: row.id, key: token, note: "Copy this now. It won't be shown again." };
});
route("PATCH", "settings/api-keys/:id", "Change an API key's permissions {scope: read|standard|full, areas?: string[]} (admin or full-access key). The key itself is never shown.", async ({ db, params, body, caller }) => {
  if (!privileged(caller)) throw new HttpError(403, "API key permissions can only be changed by the admin login or a full-access API key.");
  const id = uuid(params.id); const scope = buildScope(body.scope, body.areas);
  const rows = await db.query<{ id: string }>("update api_keys set scope=$2 where id=$1 and revoked_at is null returning id", [id, scope]);
  if (!rows.length) throw new HttpError(404, "Key not found or already revoked");
  await audit(db, "api_key.scope", "api_key", id, { scope });
  return { id, scope };
});
route("GET", "settings/api-key-areas", "Areas an API key can be limited to", async () =>
  [...new Set(routes.map((r) => r.parts[0]).filter((p) => p && !p.startsWith(":")))].sort());
route("POST", "settings/api-keys/:id/revoke", "Revoke an API key (admin or full-access key)", async ({ db, params, caller }) => {
  if (!privileged(caller)) throw new HttpError(403, "API keys can only be revoked by the admin login or a full-access API key.");
  await db.query("update api_keys set revoked_at=now() where id=$1", [uuid(params.id)]); return { ok: true };
});

// ---------------- buffer / social ----------------
route("GET", "buffer/accounts", "Connected Buffer accounts and channels", async ({ db }) =>
  db.query("select id,name,token_last4,organizations,channels,last_synced_at,last_error,created_at from buffer_accounts order by created_at"));
route("POST", "buffer/accounts", "Connect a Buffer account {name, token}", async ({ db, body }) => {
  const token = String(need(body.token, "token")).trim();
  const { orgs, channels } = await fetchOrgsAndChannels(token).catch((e) => { throw new HttpError(400, e.message); });
  const [row] = await db.query<{ id: string }>("insert into buffer_accounts(name,token_ciphertext,token_last4,organizations,channels,last_synced_at) values ($1,$2,$3,$4::jsonb,$5::jsonb,now()) returning id",
    [str(body.name, 120) ?? "Buffer", encrypt(token), last4(token), JSON.stringify(orgs), JSON.stringify(channels)]);
  await activity(db, "social", `Buffer account connected (${channels.length} channels)`);
  return { id: row.id, organizations: orgs.length, channels: channels.length };
});
async function bufferToken(db: Database, id: string) {
  const [b] = await db.query<{ token_ciphertext: string; organizations: { id: string }[]; channels: { id: string; organizationId: string }[] }>("select token_ciphertext,organizations,channels from buffer_accounts where id=$1", [uuid(id)]);
  if (!b) throw new HttpError(404, "Buffer account not found");
  return { token: decrypt(b.token_ciphertext), orgs: b.organizations, channels: b.channels };
}
route("PATCH", "buffer/accounts/:id", "Rename a Buffer account {name}", async ({ db, params, body }) => {
  const name = String(need(body.name, "name")).trim().slice(0, 120);
  const [r] = await db.query<{ id: string }>("update buffer_accounts set name=$2 where id=$1 returning id", [uuid(params.id), name]);
  if (!r) throw new HttpError(404, "Not found");
  return { ok: true, name };
});
route("POST", "buffer/accounts/:id/sync", "Refresh Buffer channels", async ({ db, params }) => {
  const { token } = await bufferToken(db, params.id);
  try { const { orgs, channels } = await fetchOrgsAndChannels(token);
    await db.query("update buffer_accounts set organizations=$2::jsonb, channels=$3::jsonb, last_synced_at=now(), last_error=null where id=$1", [params.id, JSON.stringify(orgs), JSON.stringify(channels)]);
    return { channels: channels.length };
  } catch (e) { await db.query("update buffer_accounts set last_error=$2 where id=$1", [params.id, (e as Error).message]); throw new HttpError(502, (e as Error).message); }
});
route("DELETE", "buffer/accounts/:id", "Disconnect a Buffer account (needs allow_delete)", async ({ db, params, body }) => {
  await requireApproval(db, "allow_delete", body); await db.query("delete from buffer_accounts where id=$1", [uuid(params.id)]); return { ok: true };
});
route("GET", "buffer/accounts/:id/posts", "Buffer posts from the API (?status=sent|scheduled) incl. metrics", async ({ db, params, query }) => {
  const { token, orgs } = await bufferToken(db, params.id);
  const status = query.get("status") === "scheduled" ? "scheduled" : "sent";
  const out = [];
  for (const o of orgs) out.push(...(await fetchPosts(token, o.id, status).catch((e) => { throw new HttpError(502, (e as Error).message); })));
  return out;
});
route("GET", "social/posts", "Social posts created here", async ({ db }) => db.query("select * from social_posts order by created_at desc limit 200"));
route("POST", "social/posts", "Create a social post {buffer_account_id, channel_ids, text, media:[{url,type}], mode: addToQueue|shareNow|shareNext|customScheduled, due_at?, publish?: true}", async ({ db, body }) => {
  const text = String(need(body.text, "text"));
  const channels = Array.isArray(body.channel_ids) ? (body.channel_ids as string[]).slice(0, 30) : [];
  const media = Array.isArray(body.media) ? (body.media as { url: string; type: "image" | "video" }[]).slice(0, 10) : [];
  const mode = ["addToQueue", "shareNow", "shareNext", "customScheduled"].includes(String(body.mode)) ? String(body.mode) : "addToQueue";
  const [row] = await db.query<{ id: string }>("insert into social_posts(buffer_account_id,channel_ids,text,media,mode,due_at,status) values ($1,$2,$3,$4::jsonb,$5,$6,'draft') returning id",
    [body.buffer_account_id ? uuid(String(body.buffer_account_id)) : null, channels, text, JSON.stringify(media), mode, str(body.due_at, 40)]);
  if (body.publish !== true) return { id: row.id, status: "draft" };
  return publishPost(db, row.id, body);
});
async function publishPost(db: Database, id: string, body: Record<string, unknown>) {
  const a = await approvals(db);
  if (!a.allow_publish || body.approve !== true) {
    await db.query("update social_posts set status='pending_approval', updated_at=now() where id=$1", [id]);
    return { id, status: "pending_approval", message: "Saved. Publishing needs the allow_publish approval (Settings) and approve: true." };
  }
  const [p] = await db.query<{ buffer_account_id: string; channel_ids: string[]; text: string; media: { url: string; type: "image" | "video" }[]; mode: string; due_at: string | null }>("select * from social_posts where id=$1", [id]);
  if (!p.buffer_account_id || !p.channel_ids.length) throw new HttpError(400, "Pick a Buffer account and at least one channel");
  const { token } = await bufferToken(db, p.buffer_account_id);
  const ids: string[] = []; let error: string | null = null;
  for (const ch of p.channel_ids) {
    try { ids.push((await createBufferPost(token, { channelId: ch, text: p.text, mode: p.mode, dueAt: p.due_at ? new Date(p.due_at).toISOString() : null, media: p.media })).id); }
    catch (e) { error = (e as Error).message; }
  }
  const status = error && !ids.length ? "error" : p.mode === "customScheduled" ? "scheduled" : p.mode === "shareNow" ? "sent" : "queued";
  await db.query("update social_posts set status=$2, buffer_post_ids=$3::jsonb, error=$4, updated_at=now() where id=$1", [id, status, JSON.stringify(ids), error]);
  await activity(db, "social", `Social post ${status} on ${ids.length} channel(s)`, { error });
  return { id, status, buffer_post_ids: ids, error };
}
route("POST", "social/posts/:id/publish", "Publish a saved post to Buffer (needs allow_publish + approve: true)", async ({ db, params, body }) => publishPost(db, uuid(params.id), body));
route("POST", "media", "Upload media (multipart 'file'); returns a local URL", async () => { throw new HttpError(400, "Use multipart upload"); });

// ---------------- dispatcher ----------------
registerRound2();
registerRound4();
registerInbox();
registerSocialCalendars();
export const routeTable = () => routes.map((r) => ({ method: r.method, path: r.parts.join("/"), doc: r.doc }));

export async function dispatch(db: Database, request: Request, path: string[], caller: Caller) {
  const rc = await getConfig(db); runtime.buffer_api_url = rc.buffer_api_url.replace(/\/$/, ""); runtime.resend_api_url = rc.resend_api_url.replace(/\/$/, "");
  const method = request.method.toUpperCase();
  const ordered = [...routes].sort((a, b) => a.parts.filter((x) => x.startsWith(":")).length - b.parts.filter((x) => x.startsWith(":")).length);
  for (const r of ordered) {
    if (r.method !== method || r.parts.length !== path.length) continue;
    const params: Record<string, string> = {}; let ok = true;
    for (let i = 0; i < r.parts.length; i++) {
      if (r.parts[i].startsWith(":")) params[r.parts[i].slice(1)] = decodeURIComponent(path[i]);
      else if (r.parts[i] !== path[i]) { ok = false; break; }
    }
    if (!ok) continue;
    if (caller.via === "key") {
      const sc = parseScope(caller.scope);
      if (sc.level === "read" && method !== "GET" && method !== "HEAD") throw new HttpError(403, "This API key is read-only.");
      const area = r.parts[0] ?? "";
      if (area && sc.areas.length && !sc.areas.includes(area)) throw new HttpError(403, `This API key isn't allowed to use ${area}.`);
    }
    if (method === "POST" && path.join("/") === "media") return uploadMedia(request);
    let body: Record<string, unknown> = {};
    if (method !== "GET" && method !== "HEAD") { const text = await request.text(); if (text) { try { body = JSON.parse(text); } catch { throw new HttpError(400, "Body must be JSON"); } } }
    return r.handler({ db, params, query: new URL(request.url).searchParams, body, caller, request });
  }
  throw new HttpError(404, "No such endpoint. GET /api/v1 lists them all.");
}

async function uploadMedia(request: Request) {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Send a multipart field named file");
  if (file.size > 100 * 1024 * 1024) throw new HttpError(413, "Max 100 MB");
  if (!/^(image|video)\//.test(file.type)) throw new HttpError(400, "Only images and videos");
  const ext = (file.name.split(".").pop() ?? "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5);
  const name = randomBytes(10).toString("hex") + "." + ext;
  const dir = resolve(".local/uploads"); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, name), Buffer.from(await file.arrayBuffer()));
  return { name, url: `${MM_BASE}/api/media/${name}`, type: file.type.startsWith("video") ? "video" : "image",
    note: "Buffer needs a public URL. Local uploads work once the app is deployed, or paste a public URL instead." };
}
