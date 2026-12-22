// Direct sending engine: enrolls campaign audiences and walks each contact through the workflow graph
// (send → wait → condition → follow-up …). OFF by default (Settings → Direct sending engine) so it never
// collides with the Kartik sender. Every send passes: master switch + "allow_send" approval, campaign running,
// send window/days, account active + daily cap + min gap, do-not-send / replied / bounced checks, and
// per-enrollment-per-node dedupe (unique index). Dry runs evaluate everything and send nothing.
import { randomBytes } from "node:crypto";
import type { Database, Sql } from "@mm/lib/db";
import { activity, approvals, decrypt } from "@mm/lib/app";
import { getConfig, type AppConfig } from "@mm/lib/config";
import { applyMerge, blocksToHtml, type Block } from "@mm/lib/email-render";
import { filterWhere, parseFilter } from "@mm/lib/contact-filter";
import { classify, getKeywords } from "@mm/lib/reply-keywords";
import { deliver } from "@mm/lib/transport";
import { instrument, newToken, publicBase } from "@mm/lib/tracking";
import type { Workflow, WfNode } from "@mm/lib/simulate";

const IST = 330 * 60000;
export function istNow(d = new Date()) { const t = new Date(d.getTime() + IST); return { hhmm: t.toISOString().slice(11, 16), day: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; }
export function inWindow(cfg: AppConfig, d = new Date()) {
  const n = istNow(d); const days = Array.isArray(cfg.engine_send_days) ? cfg.engine_send_days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
  return days.includes(n.day) && n.hhmm >= cfg.engine_window_start && n.hhmm < cfg.engine_window_end;
}
function nextWindowOpen(cfg: AppConfig, from = new Date()) {
  for (let i = 0; i < 8 * 24 * 4; i++) { const d = new Date(from.getTime() + i * 15 * 60000); if (inWindow(cfg, d)) return d; }
  return new Date(from.getTime() + 86400000);
}
const istDayStartUtc = (d = new Date()) => new Date(Date.parse(istNow(d).date + "T00:00:00Z") - IST);

export async function audienceWhere(db: Sql, data: Record<string, unknown>, v: unknown[]) {
  if (data.listId) { v.push(data.listId); return `c.id in (select contact_id from list_members where list_id=$${v.length}::uuid)`; }
  if (data.segmentId || data.filter) {
    let f = parseFilter(data.filter);
    if (data.segmentId) { const [seg] = await db.query<{ segment_query: unknown }>("select segment_query from lists where id=$1::uuid", [data.segmentId]); f = parseFilter(seg?.segment_query); }
    return filterWhere(f, v);
  }
  if (data.source) { if (data.source === "__none__") return "c.source is null"; v.push(data.source); return `c.source=$${v.length}`; }
  return "false";
}

type Camp = { id: string; name: string; status: string; live_enabled: boolean; start_at: string | null; workflow: Workflow };
const firstSend = (wf: Workflow) => wf.nodes.find((n) => n.type === "send");

export async function enrollCampaign(db: Database, campaignId: string) {
  const [c] = await db.query<Camp>("select id,name,status,live_enabled,start_at,workflow from campaigns where id=$1 and legacy_source is null", [campaignId]);
  if (!c) throw new Error("Campaign not found (Kartik campaigns are read-only here)");
  const trig = c.workflow.nodes.find((n) => n.type === "trigger");
  if (!trig) throw new Error("Add an Audience trigger to the workflow first");
  const send = firstSend(c.workflow);
  if (!send?.data.accountId) throw new Error("The first Send email step needs a sending account");
  const v: unknown[] = [c.id, send.data.accountId, trig.id, c.start_at];
  const where = await audienceWhere(db, trig.data, v);
  const rows = await db.query<{ n: number }>(`with ins as (
    insert into enrollments(campaign_id,contact_id,sender_account_id,status,engine,current_node,next_run_at)
    select $1::uuid, c.id, $2::uuid, 'active', true, $3, coalesce($4::timestamptz, now()) from contacts c
    where ${where}
      and not exists (select 1 from suppression s where s.email=c.email)
      and not exists (select 1 from events e where e.contact_id=c.id and e.type in ('reply','bounce','opt_out','unsubscribe'))
      ${(await getConfig(db)).engine_skip_previously_emailed ? "and not exists (select 1 from messages m where (m.contact_id=c.id or lower(m.recipient_email)=lower(c.email)) and m.status='sent')" : ""}
    on conflict (campaign_id, contact_id) do nothing returning 1) select count(*)::int n from ins`, v);
  const [t] = await db.query<{ n: number }>("select count(*)::int n from enrollments where campaign_id=$1", [c.id]);
  await activity(db, "campaign_run", `Enrolled ${rows[0]?.n ?? 0} contacts into ${c.name} (nothing sent yet)`, { campaign: c.id });
  return { enrolled: rows[0]?.n ?? 0, total: t?.n ?? 0 };
}

type Enr = { id: string; campaign_id: string; contact_id: string; sender_account_id: string; current_node: string | null; started_at: string | null; thread_rfc: string | null; first_subject: string | null };
type Step = { enrollment: string; email?: string; campaign: string; node?: string; action: string; detail?: string };

async function evalCondition(db: Sql, n: WfNode, e: Enr): Promise<boolean> {
  const since = e.started_at ?? "1970-01-01";
  const has = async (types: string[]) => (await db.query<{ x: boolean }>(`select exists(select 1 from events where contact_id=$1 and type = any($2) and occurred_at >= $3::timestamptz and not coalesce(likely_bot,false)) x`, [e.contact_id, types, since]))[0]?.x ?? false;
  const check = String(n.data.check ?? "replied");
  if (check === "clicked_no_reply") return (await has(["click"])) && !(await has(["reply"]));
  if (check === "reply_intent" || check === "reply_keywords") {
    const texts = (await db.query<{ t: string }>(`select coalesce(subject,'') || ' ' || coalesce(snippet,'') t from replies where contact_id=$1 and received_at >= $2::timestamptz
      union all select coalesce(meta->>'snippet','') from events where contact_id=$1 and type='reply' and occurred_at >= $2::timestamptz`, [e.contact_id, since])).map((r) => r.t).join("\n");
    if (!texts.trim()) return false;
    if (check === "reply_keywords") return String(n.data.keywords ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).some((k) => texts.toLowerCase().includes(k));
    return classify(texts, await getKeywords(db as Database)).includes(String(n.data.intent ?? ""));
  }
  const map: Record<string, string[]> = { replied: ["reply"], opened: ["open"], clicked: ["click"], bounced: ["bounce"] };
  return has(map[check] ?? ["reply"]);
}

async function render(db: Sql, cfg: AppConfig, n: WfNode, e: Enr) {
  const [t] = await db.query<{ subject: string; mode: string; html: string; blocks: Block[] }>("select subject,mode,html,blocks from email_templates where id=$1::uuid", [String(n.data.templateId ?? "00000000-0000-0000-0000-000000000000")]);
  if (!t) return null;
  const [c] = await db.query<Record<string, unknown>>("select c.*, co.name company from contacts c left join companies co on co.id=c.company_id where c.id=$1", [e.contact_id]);
  const vars = { ...((c?.custom as object) ?? {}), first_name: c?.first_name || String(c?.full_name ?? "").split(" ")[0] || null, last_name: c?.last_name, full_name: c?.full_name, email: c?.email, company: c?.company, city: c?.city, job_title: c?.job_title } as unknown as Record<string, string>;
  let subject = String(n.data.subject || t.subject || "");
  if (n.type === "followup" && n.data.thread !== false && e.first_subject) subject = (n.data.subject || t.subject) ? subject : cfg.engine_followup_subject_prefix + e.first_subject;
  const html = t.mode === "html" ? t.html : blocksToHtml(t.blocks ?? [], cfg.email_footer);
  return { to: String(c?.email ?? ""), subject: applyMerge(subject, vars, false), html: applyMerge(html, vars, false) };
}

const scope = globalThis as typeof globalThis & { mmEngineBusy?: boolean; mmEngineTimer?: NodeJS.Timeout };

export async function engineStatus(db: Sql) {
  const cfg = await getConfig(db); const ap = await approvals(db);
  const day = istDayStartUtc();
  const accounts = await db.query(`select a.id,a.key,a.email,a.kind,a.status,a.managed_by_kartik,a.daily_cap,a.min_gap_seconds,(a.secret_ciphertext is not null) has_secret,a.last_test,
    (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and m.sent_at >= $1) sent_today,
    (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and m.sent_at >= $1 and m.engine_node is not null) engine_sent_today
    from sender_accounts a order by a.key`, [day]);
  const [q] = await db.query<{ active: number; due: number; campaigns: number }>(`select count(*) filter (where e.status='active')::int active,
    count(*) filter (where e.status='active' and e.next_run_at <= now())::int due, count(distinct e.campaign_id) filter (where c.status='running')::int campaigns
    from enrollments e join campaigns c on c.id=e.campaign_id where e.engine`);
  const runs = await db.query("select id,started_at,finished_at,trigger,dry_run,processed,sent,skipped,failed,note from engine_runs order by id desc limit 10");
  const blockers: string[] = [];
  if (!cfg.engine_enabled) blockers.push("Engine master switch is OFF (paused until switch-over from the Kartik sender)");
  if (!ap.allow_send) blockers.push('"Send email" approval is off');
  const warnings: string[] = [];
  if (cfg.tracking_enabled && !publicBase(cfg.tracking_base_url)) warnings.push(`Tracking base URL (${cfg.tracking_base_url}) is not publicly reachable, so emails go out WITHOUT open pixel / click tracking (links stay direct). Set tracking_base_url to the public https address to track.`);
  if (!inWindow(cfg)) blockers.push(`Outside the send window (${cfg.engine_window_start}–${cfg.engine_window_end} IST)`);
  return { enabled: cfg.engine_enabled, allow_send: ap.allow_send, in_window: inWindow(cfg), now_ist: istNow().hhmm, window: [cfg.engine_window_start, cfg.engine_window_end], send_days: cfg.engine_send_days,
    tick_seconds: cfg.engine_tick_seconds, batch_size: cfg.engine_batch_size, allow_kartik_accounts: cfg.engine_allow_kartik_accounts, brevo_sending_enabled: cfg.brevo_sending_enabled,
    will_send: blockers.length === 0, blockers, warnings, tracking_active: !!(cfg.tracking_enabled && publicBase(cfg.tracking_base_url)), queue: q, accounts, runs, timer: !!scope.mmEngineTimer };
}

export type TickResult = { skipped?: number | string; dry_run?: boolean; processed?: number; sent?: number; would_send?: number; failed?: number; note?: string | null; steps?: Step[] };
export async function tick(db: Database, opts: { dryRun?: boolean; trigger?: string; campaignId?: string; limit?: number } = {}): Promise<TickResult> {
  if (scope.mmEngineBusy) return { skipped: "busy" };
  scope.mmEngineBusy = true;
  const dry = !!opts.dryRun; const steps: Step[] = []; let sent = 0, skipped = 0, failed = 0, processed = 0;
  try {
    const cfg = await getConfig(db); const ap = await approvals(db);
    const gateOff = !cfg.engine_enabled ? "engine switched off" : !ap.allow_send ? "Send email approval off" : null;
    if (gateOff && !dry) return { skipped: gateOff };
    const windowOpen = inWindow(cfg);
    const limit = Math.max(1, Math.min(500, opts.limit ?? Number(cfg.engine_batch_size) ?? 20));
    const v: unknown[] = [dry ? 200 : limit * 3]; let extra = "";
    if (opts.campaignId) { v.push(opts.campaignId); extra = `and e.campaign_id=$2`; }
    const due = await db.query<Enr & { camp: Camp }>(`select e.id,e.campaign_id,e.contact_id,e.sender_account_id,e.current_node,e.started_at,e.thread_rfc,e.first_subject,
      json_build_object('id',c.id,'name',c.name,'status',c.status,'live_enabled',c.live_enabled,'start_at',c.start_at,'workflow',c.workflow) camp
      from enrollments e join campaigns c on c.id=e.campaign_id
      where e.engine and e.status='active' and coalesce(e.next_run_at, now()) <= now() ${dry ? "" : "and c.status='running' and c.live_enabled"} ${extra}
      order by e.next_run_at nulls first limit $1`, v);
    const accCache = new Map<string, Record<string, unknown> | null>();
    const day = istDayStartUtc();
    const account = async (id: string) => {
      if (!accCache.has(id)) {
        const [a] = await db.query<Record<string, unknown>>(`select a.*, (select count(*)::int from messages m where m.sender_account_id=a.id and m.status in ('sent','sending') and m.sent_at >= $2) sent_today,
          (select max(sent_at) from messages m where m.sender_account_id=a.id and m.status='sent') last_sent from sender_accounts a where a.id=$1`, [id, day]);
        accCache.set(id, a ?? null);
      }
      return accCache.get(id)!;
    };
    for (const e of due) {
      if (!dry && sent >= limit) break;
      processed++;
      const wf = e.camp.workflow; const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
      const out = (id: string) => wf.edges.filter((x) => x.source === id);
      let cur = e.current_node ? nodes.get(e.current_node) : wf.nodes.find((n) => n.type === "trigger");
      let hops = 0; let parked = false;
      const set = async (fields: Record<string, unknown>) => {
        if (dry) return;
        const keys = Object.keys(fields); if (!keys.length) return;
        await db.query(`update enrollments set ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")} where id=$1`, [e.id, ...keys.map((k) => fields[k])]);
      };
      const log = (action: string, node?: WfNode, detail?: string) => steps.push({ enrollment: e.id, campaign: e.camp.name, node: node ? `${node.type}:${String(node.data.label ?? node.id)}` : undefined, action, detail });
      while (cur && hops++ < 25 && !parked) {
        let nextId: string | undefined;
        if (cur.type === "condition") {
          const yes = await evalCondition(db, cur, e);
          nextId = out(cur.id).find((x) => (x.sourceHandle ?? "yes") === (yes ? "yes" : "no"))?.target;
          log(`condition ${yes ? "yes" : "no"}`, cur);
        } else nextId = out(cur.id)[0]?.target;
        const next = nextId ? nodes.get(nextId) : undefined;
        if (!next || next.type === "stop") { await set({ status: "completed", current_node: next?.id ?? cur.id, next_run_at: null, stopped_reason: "workflow finished" }); log("completed", next ?? cur); parked = true; break; }
        if (next.type === "wait") {
          const days = Number(next.data.days ?? cfg.default_wait_days);
          const base = next.data.mode === "until_day" && e.started_at ? new Date(e.started_at) : new Date();
          const at = new Date(base.getTime() + days * 86400000);
          await set({ current_node: next.id, next_run_at: at.toISOString() }); log("wait", next, `until ${at.toISOString()}`); parked = true; break;
        }
        if (next.type === "condition") { await set({ current_node: next.id }); cur = next; continue; }
        if (next.type === "social" || next.type === "trigger") { log("skipped (social steps post from the Social page)", next); await set({ current_node: next.id }); cur = next; continue; }
        if (next.type === "send" || next.type === "followup") {
          // dedupe: already sent for this enrollment+node → move on
          const [dup] = await db.query<{ id: number }>("select id::int from messages where enrollment_id=$1 and engine_node=$2 and status in ('sent','sending') limit 1", [e.id, next.id]);
          if (dup) { log("already sent (dedupe)", next); skipped++; await set({ current_node: next.id }); cur = next; continue; }
          const retry = async (why: string, at: Date) => { log("held", next, why); skipped++; await set({ next_run_at: at.toISOString() }); parked = true; };
          if (!windowOpen && !dry) { await retry("outside send window", nextWindowOpen(cfg)); break; }
          const accId = next.type === "followup" ? e.sender_account_id : String(next.data.accountId ?? e.sender_account_id);
          const a = await account(accId);
          if (!a) { await retry("sending account missing", new Date(Date.now() + 3600000)); break; }
          const accBlock = !a.secret_ciphertext ? "account has no stored credentials" : a.status !== "active" ? `account ${String(a.key)} is ${String(a.status)}` :
            (a.managed_by_kartik || a.kind === "kartik") && !cfg.engine_allow_kartik_accounts ? `account ${String(a.key)} is still run by the Kartik sender` :
            a.kind === "brevo" && !cfg.brevo_sending_enabled ? "Brevo sending is paused" : null;
          if (accBlock) { await retry(accBlock, new Date(Date.now() + 30 * 60000)); break; }
          if (Number(a.sent_today) >= Number(a.daily_cap)) { await retry(`daily cap ${String(a.daily_cap)} reached for ${String(a.key)}`, nextWindowOpen(cfg, new Date(istDayStartUtc().getTime() + 86400000))); break; }
          const gap = Number(a.min_gap_seconds ?? 0) * 1000; const last = a.last_sent ? new Date(String(a.last_sent)).getTime() : 0;
          if (!dry && gap && Date.now() - last < gap) { await retry("min gap between sends", new Date(last + gap)); break; }
          const [blk] = await db.query<{ email: string; sup: boolean; rep: boolean; bou: boolean }>(`select c.email, exists(select 1 from suppression s where s.email=c.email) sup,
            exists(select 1 from events x where x.contact_id=c.id and x.type in ('reply','opt_out','unsubscribe')) rep, exists(select 1 from events x where x.contact_id=c.id and x.type='bounce') bou from contacts c where c.id=$1`, [e.contact_id]);
          if (!blk || blk.sup || blk.rep || blk.bou) {
            const st = !blk ? "stopped" : blk.sup ? "suppressed" : blk.rep ? "replied" : "bounced";
            await set({ status: st, stopped_reason: `stopped before ${next.type}: ${st}`, next_run_at: null }); log(`stopped: ${st}`, next); skipped++; parked = true; break;
          }
          const msg = await render(db, cfg, next, e);
          if (!msg || !msg.subject.trim()) { await retry("step has no template / subject", new Date(Date.now() + 3600000)); break; }
          if (/\{\{/.test(msg.subject + msg.html)) { await retry("unresolved merge field", new Date(Date.now() + 3600000)); break; }
          if (dry) { log("WOULD SEND", next, `${String(a.email)} → ${msg.to}: ${msg.subject}`); steps[steps.length - 1].email = msg.to; sent++; parked = true; break; }
          const domain = String(a.email).split("@")[1] ?? "localhost";
          const rfc = `<mm-${Date.now()}-${randomBytes(6).toString("hex")}@${domain}>`;
          const token = newToken();
          if (cfg.tracking_enabled) msg.html = instrument(msg.html, cfg.tracking_base_url, token);
          const stepNo = next.type === "send" ? 1 : Math.min(3, wf.nodes.filter((n) => n.type === "followup").findIndex((n) => n.id === next.id) + 2);
          let mid: number;
          try {
            const [m] = await db.query<{ id: number }>(`insert into messages(enrollment_id,contact_id,sender_account_id,legacy_list,rfc_message_id,in_reply_to,subject,body_html,status,scheduled_for,sent_at,logged_at,is_dry_run,external_key,recipient_email,engine_node,step_no,tracking_token)
              values ($1,$2,$3,$4,$5,$6,$7,$8,'sending',now(),now(),now(),false,$9,$10,$11,$12,$13) returning id::int`,
              [e.id, e.contact_id, a.id, `engine:${e.campaign_id}`, rfc, next.type === "followup" ? e.thread_rfc : null, msg.subject, msg.html, "engine:" + rfc, msg.to, next.id, stepNo, cfg.tracking_enabled ? token : null]);
            mid = m.id;
          } catch { log("already sending (dedupe)", next); skipped++; parked = true; break; }
          try {
            const r = await deliver(a as never, decrypt(String(a.secret_ciphertext)), { to: msg.to, subject: msg.subject, html: msg.html, messageId: rfc, inReplyTo: next.type === "followup" ? e.thread_rfc : null }, { brevoEnabled: cfg.brevo_sending_enabled, brevoUrl: cfg.brevo_api_url });
            await db.query("update messages set status='sent', provider=$2, sent_at=now() where id=$1", [mid, r.provider]);
            await db.query("insert into events(type,message_id,contact_id,sender_account_id,occurred_at,source,external_key) values ('sent',$1,$2,$3,now(),'app',$4) on conflict do nothing", [mid, e.contact_id, a.id, "engine:" + rfc]);
            a.sent_today = Number(a.sent_today) + 1; a.last_sent = new Date().toISOString();
            const first = next.type === "send" && !e.thread_rfc;
            await set({ current_node: next.id, next_run_at: new Date().toISOString(), ...(first ? { thread_rfc: rfc, first_subject: msg.subject, started_at: new Date().toISOString() } : {}) });
            if (first) { e.thread_rfc = rfc; e.first_subject = msg.subject; e.started_at = new Date().toISOString(); }
            log("sent", next, `${String(a.email)} → ${msg.to}`); sent++; cur = next;
            if (gap) { parked = true; break; }
          } catch (err) {
            const em = (err as Error).message.slice(0, 300);
            await db.query("update messages set status='failed', error=$2 where id=$1", [mid, em]);
            const [f] = await db.query<{ n: number }>("select count(*)::int n from messages where enrollment_id=$1 and engine_node=$2 and status='failed'", [e.id, next.id]);
            if ((f?.n ?? 0) >= Number(cfg.engine_max_attempts)) await set({ status: "stopped", stopped_reason: `send failed ${f.n}x: ${em}`, next_run_at: null });
            else await set({ next_run_at: new Date(Date.now() + 15 * 60000).toISOString() });
            log("failed", next, em); failed++; parked = true; break;
          }
          continue;
        }
        cur = next;
      }
    }
    const note = dry ? "dry run — nothing sent" : gateOff ?? (windowOpen ? null : "outside send window");
    if (processed || opts.trigger !== "timer") await db.query("insert into engine_runs(trigger,dry_run,processed,sent,skipped,failed,note,detail,finished_at) values ($1,$2,$3,$4,$5,$6,$7,$8,now())",
      [opts.trigger ?? "manual", dry, processed, sent, skipped, failed, note, JSON.stringify(steps.slice(0, 200))]);
    if (sent && !dry) await activity(db, "send", `Engine sent ${sent} email${sent > 1 ? "s" : ""}`, { sent, failed });
    return { dry_run: dry, processed, [dry ? "would_send" : "sent"]: sent, skipped, failed, note, steps: steps.slice(0, 200) };
  } finally { scope.mmEngineBusy = false; }
}

export function startEngineTimer(getDb: () => Promise<Database>) {
  if (scope.mmEngineTimer) return;
  let last = 0;
  scope.mmEngineTimer = setInterval(async () => {
    try {
      const db = await getDb(); const cfg = await getConfig(db);
      if (!cfg.engine_enabled) return;
      if (Date.now() - last < Math.max(15, Number(cfg.engine_tick_seconds) || 60) * 1000) return;
      last = Date.now();
      await tick(db, { trigger: "timer" });
    } catch (e) { console.error("engine tick", (e as Error).message); }
  }, 15000);
  scope.mmEngineTimer.unref?.();
}
