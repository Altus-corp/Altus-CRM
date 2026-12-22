import { filterWhere, parseFilter } from "@mm/lib/contact-filter";
import type { Sql } from "@mm/lib/db";

export interface WfNode { id: string; type: string; data: Record<string, unknown> }
export interface WfEdge { id?: string; source: string; target: string; sourceHandle?: string | null }
export interface Workflow { nodes: WfNode[]; edges: WfEdge[] }

const IST_OFFSET = 330 * 60000;
function nextWindowStart(from: Date) {
  const ist = new Date(from.getTime() + IST_OFFSET);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 11, 30) - IST_OFFSET);
  return d.getTime() > from.getTime() ? d : new Date(d.getTime() + 86400000);
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

async function rates(db: Sql, accountId: string | null) {
  const where = accountId ? "and sender_account_id=$1::uuid" : "";
  const v = accountId ? [accountId] : [];
  const [r] = await db.query<{ sent: number; replied: number; bounced: number; opened: number; clicked: number }>(`select
    (select count(distinct contact_id)::int from messages where status='sent' and not is_dry_run ${where}) sent,
    (select count(distinct contact_id)::int from events where type='reply' ${where}) replied,
    (select count(distinct contact_id)::int from events where type='bounce' ${where}) bounced,
    (select count(distinct contact_id)::int from events where type='open' and not coalesce(likely_bot,false) ${where}) opened,
    (select count(distinct contact_id)::int from events where type='click' and not coalesce(likely_bot,false) ${where}) clicked`, v);
  const s = r?.sent || 0;
  return { basis: s, replied: s ? r.replied / s : 0, bounced: s ? r.bounced / s : 0, opened: s ? r.opened / s : 0, clicked: s ? r.clicked / s : 0 };
}

export async function audienceSize(db: Sql, data: Record<string, unknown>) {
  if (data.listId) {
    const [r] = await db.query<{ total: number; blocked: number }>(`select count(*)::int total,
      count(*) filter (where exists(select 1 from suppression s where s.email=c.email))::int blocked
      from list_members lm join contacts c on c.id=lm.contact_id where lm.list_id=$1::uuid`, [data.listId]);
    return { total: r?.total ?? 0, blocked: r?.blocked ?? 0 };
  }
  if (data.segmentId || data.filter) {
    let f = parseFilter(data.filter);
    if (data.segmentId) { const [seg] = await db.query<{ segment_query: unknown }>("select segment_query from lists where id=$1::uuid and kind='segment'", [data.segmentId]); f = parseFilter(seg?.segment_query); }
    const v: unknown[] = [];
    const [r] = await db.query<{ total: number; blocked: number }>(`select count(*)::int total,
      count(*) filter (where exists(select 1 from suppression s where s.email=c.email))::int blocked from contacts c where ${filterWhere(f, v)}`, v);
    return { total: r?.total ?? 0, blocked: r?.blocked ?? 0 };
  }
  if (data.source) {
    if (data.source === "__none__") { const [r] = await db.query<{ total: number; blocked: number }>(`select count(*)::int total, count(*) filter (where exists(select 1 from suppression s where s.email=c.email))::int blocked from contacts c where c.source is null`); return { total: r?.total ?? 0, blocked: r?.blocked ?? 0 }; }
    const [r] = await db.query<{ total: number; blocked: number }>(`select count(*)::int total,
      count(*) filter (where exists(select 1 from suppression s where s.email=c.email))::int blocked from contacts c where c.source=$1`, [data.source]);
    return { total: r?.total ?? 0, blocked: r?.blocked ?? 0 };
  }
  return { total: 0, blocked: 0 };
}

export async function simulate(db: Sql, wf: Workflow, startAt?: string | null) {
  const steps: { nodeId: string; type: string; label: string; count: number; date: string; note?: string }[] = [];
  const warnings: string[] = [];
  const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
  const out = (id: string) => wf.edges.filter((e) => e.source === id);
  const trigger = wf.nodes.find((n) => n.type === "trigger");
  if (!trigger) return { steps, warnings: ["Add an Audience trigger to start the workflow."], totals: { emails: 0, social: 0 } };
  const accounts = new Map((await db.query<{ id: string; key: string; display_name: string | null; daily_cap: number; status: string; kind: string; managed_by_kartik: boolean }>(
    "select id,key,display_name,daily_cap,status,kind,managed_by_kartik from sender_accounts")).map((a) => [a.id, a]));
  const templates = new Set((await db.query<{ id: string }>("select id from email_templates")).map((t) => t.id));
  const aud = await audienceSize(db, trigger.data);
  let firstAccount: string | null = null;
  const totals = { emails: 0, social: 0 };
  const start = startAt ? new Date(startAt) : nextWindowStart(new Date());
  const visited = new Set<string>();
  const queue: { id: string; count: number; date: Date }[] = [{ id: trigger.id, count: aud.total - aud.blocked, date: start }];
  steps.push({ nodeId: trigger.id, type: "trigger", label: "Audience", count: aud.total - aud.blocked, date: start.toISOString(),
    note: `${aud.total} contacts, ${aud.blocked} skipped (on do-not-send list)` });
  if (!aud.total) warnings.push("The audience is empty. Pick a list with contacts.");
  while (queue.length) {
    const cur = queue.shift()!;
    if (visited.has(cur.id + "@" + cur.count)) continue;
    visited.add(cur.id + "@" + cur.count);
    for (const edge of out(cur.id)) {
      const n = nodes.get(edge.target);
      if (!n) continue;
      const count = cur.count;
      let date = cur.date, note: string | undefined;
      const d = n.data;
      if (n.type === "send" || n.type === "followup") {
        const acc = accounts.get(String(d.accountId ?? ""));
        if (!acc) warnings.push(`"${String(d.label ?? n.type)}" has no sending account.`);
        if (!d.templateId || !templates.has(String(d.templateId))) warnings.push(`"${String(d.label ?? n.type)}" has no template.`);
        if (acc) {
          if (n.type === "send" && !firstAccount) firstAccount = acc.id;
          if (n.type === "followup" && firstAccount && acc.id !== firstAccount) warnings.push("Follow-ups must go from the same address as the first email.");
          if (acc.kind === "brevo") warnings.push(`${acc.display_name ?? acc.key}: Brevo is not used for campaign sends (standing rule).`);
          if (acc.managed_by_kartik) warnings.push(`${acc.display_name ?? acc.key} is managed by the Kartik sender; this app will not send from it.`);
          const daysNeeded = Math.max(1, Math.ceil(count / Math.max(1, acc.daily_cap)));
          note = `${count} emails over ${daysNeeded} day(s) at cap ${acc.daily_cap}/day`;
          totals.emails += count;
        }
      } else if (n.type === "wait") {
        const days = Number(d.days ?? 7);
        if (d.mode === "until_day") { const target = addDays(start, days); if (target > date) date = target; note = `Wait until day ${days} after the first email`; }
        else { date = addDays(date, days); note = `Wait ${days} day(s)`; }
      } else if (n.type === "condition") {
        let r = await rates(db, firstAccount);
        if (!r.basis) r = await rates(db, null);
        const check = String(d.check ?? "replied");
        const base = check === "clicked_no_reply" ? (r.clicked ?? 0) * (1 - (r.replied ?? 0)) : check === "reply_intent" || check === "reply_keywords" ? (r.replied ?? 0) : (r[check as "replied" | "opened" | "clicked" | "bounced"] ?? 0);
        const key = check === "reply_intent" ? `reply intent: ${String(d.intent ?? "?")}` : check === "reply_keywords" ? `reply contains: ${String(d.keywords ?? "")}` : check.replace(/_/g, " ");
        const yes = Math.round(count * base);
        steps.push({ nodeId: n.id, type: n.type, label: `If ${key}`, count, date: date.toISOString(),
          note: `Estimate from real history (${r.basis} contacts): yes ≈ ${yes}, no ≈ ${count - yes}` });
        for (const e2 of out(n.id)) {
          const branchCount = e2.sourceHandle === "yes" ? yes : count - yes;
          queue.push({ id: n.id + "::" + e2.target, count: branchCount, date });
          wf.edges.push({ source: n.id + "::" + e2.target, target: e2.target });
        }
        continue;
      } else if (n.type === "social") {
        totals.social += 1; note = `Social post to ${(d.channelIds as string[] | undefined)?.length ?? 0} channel(s) (needs publish approval)`;
      } else if (n.type === "stop") {
        note = `${count} contacts end here`;
      }
      steps.push({ nodeId: n.id, type: n.type, label: String(d.label ?? n.type), count, date: date.toISOString(), note });
      if (n.type !== "stop") queue.push({ id: n.id, count, date });
    }
  }
  return { steps, warnings: [...new Set(warnings)], totals };
}
