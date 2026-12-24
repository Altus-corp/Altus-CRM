import "server-only";
// Demo follow-ups (phase 6 · R1 dashboard, R4 checklist). The LMS's own work list for demo leads — no
// WMS task: one open item per lead, opened by every demo send (followup-open.ts), made a priority when the
// prospect asks for a call, plus retries (prospect unreachable) and coaching items (an Ambassador's FAQ).
// Who sees what follows the LMS rule "Demo leads": Owned = items of leads he owns, Team = his team's,
// Full = all. Closing writes the call resolution, stage and next follow-up to the CRM lead through the
// CRM's own lead actions, so every rule, trigger and activity log of the CRM applies unchanged.
import { updateLeadResolutionInline, updateLeadStageInline } from "@/app/dashboard/leads/actions";
import type { MobileUser } from "@/app/lib/auth-token";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { LmsError, levelOf, type LmsUser } from "./guard";
import { closeIssues, FU_NEXT_LABEL, istDate, tellText, UNREACHABLE, type CloseResult, type FollowUpInput, type FollowUpRow, type FollowUpStats, type FollowUpsView, type FuKind, type FuNext } from "./sales-types";
import { bestFeedback, chunks, leadInfo, nextFollowUp, readFeedback, readOptouts, readShareVideos } from "./sharing";
import { blocksSending, leadState, type ShareFeedback } from "./sharing-types";

import { SalesNotReady } from "./followup-open";
export { SalesNotReady };

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOUR = 3600_000;
const CLOSED_DAYS = 60; // closed items listed (and counted) for this long
/** Lead activities that show a CRM user has started working the lead (a call, a resolution, a message…). */
const WORK = ["call", "resolution_updated", "whatsapp_message", "email", "google_meet_scheduled", "zoom_meeting_scheduled", "physical_meeting_invite_sent", "stage_updated", "follow_up_scheduled", "follow_up_rescheduled", "note"];
const NEXT: FuNext[] = ["meeting", "call_back", "more_videos", "not_interested", "dnd"];

/* ---------- scope ---------- */
/** null = everyone (Full). Owned: himself. Team: himself and his team. */
async function peopleFor(u: LmsUser): Promise<Set<string> | null> {
  const level = levelOf(u, "demo_leads");
  if (level === "full") return null;
  if (level === "owned") return new Set([u.userId]);
  if (level === "team") return new Set([u.userId, ...(await getSalesManagerTeamMemberIds(u.userId))]);
  throw new LmsError("Demo follow-ups are not open for your role.", 403);
}

async function readItems(filter: { ids?: string[] } = {}): Promise<Raw[]> {
  const db = lmsDb();
  const out: Raw[] = [];
  if (filter.ids) {
    for (const c of chunks(filter.ids)) {
      const { data, error } = await db.from("lms_followups").select("*").in("id", c);
      if (isMissingTable(error)) throw new SalesNotReady();
      if (error) throw new Error("Follow-ups could not be read.");
      out.push(...((data ?? []) as Raw[]));
    }
    return out;
  }
  const since = new Date(Date.now() - CLOSED_DAYS * 24 * HOUR).toISOString();
  for (const status of ["open", "closed"] as const) {
    for (let from = 0; ; from += 1000) {
      let q = db.from("lms_followups").select("*").eq("status", status).order("created_at", { ascending: false }).range(from, from + 999);
      if (status === "closed") q = q.gte("closed_at", since);
      const { data, error } = await q;
      if (isMissingTable(error)) throw new SalesNotReady();
      if (error) throw new Error("Follow-ups could not be read.");
      const rows = (data ?? []) as Raw[];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
  }
  return out;
}

/* ---------- building the rows ---------- */
async function build(items: Raw[]): Promise<FollowUpRow[]> {
  const db = lmsDb();
  const leadIds = [...new Set(items.map((i) => s(i.lead_id)).filter(Boolean))];
  const leads: Raw[] = []; const assigns: Raw[] = []; const shares: Raw[] = [];
  for (const c of chunks(leadIds)) {
    const [l, a, sh] = await Promise.all([
      db.from("leads").select("id, lead_number, first_name, last_name, phone, email, custom_data").in("id", c),
      db.from("lead_product_assignments").select("id, lead_id, product_id, stage_id, latest_resolution_id, assigned_to, is_active, assigned_at").in("lead_id", c),
      db.from("lms_demo_shares").select("id, lead_id, sender_id, sender_role, prospect_name, phone, phone_key, email, company, created_at").in("lead_id", c),
    ]);
    leads.push(...((l.data ?? []) as Raw[])); assigns.push(...((a.data ?? []) as Raw[])); shares.push(...((sh.data ?? []) as Raw[]));
  }
  const leadById = new Map(leads.map((l) => [s(l.id), l]));
  const info = await leadInfo(leadIds);
  const vids = await readShareVideos(shares.map((r) => s(r.id)));
  const [fb, opt] = await Promise.all([readFeedback(vids.map((v) => s(v.id))), readOptouts(shares.map((r) => s(r.phone_key)), leadIds)]);
  const stageIds = [...new Set(assigns.map((a) => s(a.stage_id)).filter(Boolean))];
  const resIds = [...new Set(assigns.map((a) => s(a.latest_resolution_id)).filter(Boolean))];
  const [st, rs] = await Promise.all([
    stageIds.length ? db.from("lead_stages").select("id, name").in("id", stageIds) : Promise.resolve({ data: [] }),
    resIds.length ? db.from("lead_resolutions").select("id, name").in("id", resIds) : Promise.resolve({ data: [] }),
  ]);
  const stageName = new Map(((st.data ?? []) as Raw[]).map((r) => [s(r.id), s(r.name)]));
  const resName = new Map(((rs.data ?? []) as Raw[]).map((r) => [s(r.id), s(r.name)]));

  // Coaching items: the video and the attempt's score.
  const videoIds = [...new Set(items.map((i) => s(i.video_id)).filter(Boolean))];
  const attemptIds = [...new Set(items.map((i) => s(i.attempt_id)).filter(Boolean))];
  const [lv, at] = await Promise.all([
    videoIds.length ? db.from("lms_learning_videos").select("id, title").in("id", videoIds) : Promise.resolve({ data: [] }),
    attemptIds.length ? db.from("lms_faq_attempts").select("id, score_pct").in("id", attemptIds) : Promise.resolve({ data: [] }),
  ]);
  const videoTitle = new Map(((lv.data ?? []) as Raw[]).map((r) => [s(r.id), s(r.title)]));
  const score = new Map(((at.data ?? []) as Raw[]).map((r) => [s(r.id), Number(r.score_pct)]));

  // "Started": saved on the item, or the first time a CRM user worked the lead after the item opened.
  const open = items.filter((i) => i.status === "open" && i.lead_id && !i.started_at);
  const firstWork = new Map<string, string>();
  if (open.length) {
    const since = open.map((i) => s(i.created_at)).sort()[0];
    const byLead = new Map(open.map((i) => [s(i.lead_id), i]));
    for (const c of chunks([...byLead.keys()])) {
      const { data } = await db.from("lead_activities").select("lead_id, created_at, created_by, metadata, activity_type").in("lead_id", c).in("activity_type", WORK).gte("created_at", since).not("created_by", "is", null).order("created_at");
      for (const a of (data ?? []) as Raw[]) {
        const it = byLead.get(s(a.lead_id)); if (!it) continue;
        const src = s((a.metadata as Raw | null)?.source);
        if (src.startsWith("lms_") || s(a.created_at) < s(it.created_at) || s(a.created_by) === s(it.ambassador_id)) continue;
        if (!firstWork.has(s(it.id))) firstWork.set(s(it.id), s(a.created_at));
      }
    }
  }

  const people = [...new Set([...items.flatMap((i) => [s(i.owner_id), s(i.ambassador_id), s(i.closed_by)]), ...assigns.map((a) => s(a.assigned_to))].filter(Boolean))];
  const [names, phones] = await Promise.all([profileNames(people), profilePhones(items.map((i) => s(i.ambassador_id)))]);

  const now = Date.now();
  const owner = new Map<string, string | null>();
  const rows: FollowUpRow[] = items.map((i) => {
    const kind = (["demo", "retry", "coaching", "action"].includes(s(i.kind)) ? s(i.kind) : "demo") as FuKind;
    const leadId = i.lead_id ? s(i.lead_id) : null;
    const lead = leadId ? leadById.get(leadId) : undefined;
    const la = assigns.filter((a) => s(a.lead_id) === leadId);
    const asg = la.find((a) => s(a.id) === s(i.assignment_id) && a.is_active) ?? la.find((a) => a.is_active) ?? la.find((a) => s(a.id) === s(i.assignment_id)) ?? null;
    const curOwner = asg?.assigned_to ? s(asg.assigned_to) : i.owner_id ? s(i.owner_id) : null;
    owner.set(s(i.id), kind === "coaching" || kind === "action" ? (i.owner_id ? s(i.owner_id) : null) : curOwner);
    const lsh = shares.filter((r) => s(r.lead_id) === leadId).sort((a, b) => s(b.created_at).localeCompare(s(a.created_at)));
    const links = vids.filter((v) => lsh.some((r) => s(r.id) === s(v.share_id)));
    const vmap = new Map<string, { code: string; title: string; opened: boolean; watchPct: number }>();
    links.forEach((v) => { const c = s(v.video_code); const p = vmap.get(c); vmap.set(c, { code: c, title: s(v.video_title), opened: (p?.opened ?? false) || !!v.opened_at, watchPct: Math.max(p?.watchPct ?? 0, Math.round(Number(v.watch_pct ?? 0))) }); });
    const videos = [...vmap.values()].sort((a, b) => a.code.localeCompare(b.code));
    const li = leadId ? info.get(leadId) : undefined;
    const resolution = asg?.latest_resolution_id ? resName.get(s(asg.latest_resolution_id)) ?? null : li?.resolution ?? null;
    const optedOut = lsh.some((r) => opt.phones.has(s(r.phone_key))) || (!!leadId && opt.leads.has(leadId));
    const blocked = li?.dnd ? "Do Not Call" : blocksSending(li?.resolution) ? li?.resolution ?? "Not interested" : optedOut ? "Pressed Stop messages" : null;
    const prospect = lead ? [lead.first_name, lead.last_name].filter(Boolean).join(" ") : s(lsh[0]?.prospect_name);
    const custom = (lead?.custom_data ?? {}) as Raw;
    const ambName = i.ambassador_id ? names.get(s(i.ambassador_id)) ?? "Ambassador" : null;
    const started = i.started_at ? s(i.started_at) : firstWork.get(s(i.id)) ?? null;
    const isOpen = i.status === "open";
    const title = kind === "demo" && videos.length && lsh.length && !i.priority
      ? `Follow up: ${prospect || "prospect"} got ${videos.length} demo video${videos.length === 1 ? "" : "s"} from ${ambName ?? names.get(s(lsh[lsh.length - 1].sender_id)) ?? "Altus"}`
      : s(i.title);
    return {
      id: s(i.id), kind, title, status: isOpen ? "open" : "closed",
      leadId, assignmentId: asg ? s(asg.id) : null, leadNo: s(lead?.lead_number) || li?.no || "", prospect: prospect || (kind === "coaching" ? ambName ?? "" : ""),
      phone: s(lead?.phone) || s(lsh[0]?.phone), email: s(lead?.email) || s(lsh[0]?.email), company: s(lsh.find((r) => r.company)?.company) || s(custom.company_name),
      productId: asg?.product_id ? s(asg.product_id) : null, stageId: asg?.stage_id ? s(asg.stage_id) : null, stage: asg?.stage_id ? stageName.get(s(asg.stage_id)) ?? null : li?.stage ?? null,
      resolutionId: asg?.latest_resolution_id ? s(asg.latest_resolution_id) : null, resolution, blocked,
      ownerId: owner.get(s(i.id)) ?? null, ownerName: owner.get(s(i.id)) ? names.get(owner.get(s(i.id))!) ?? "CRM user" : null,
      ambassadorId: i.ambassador_id ? s(i.ambassador_id) : null, ambassadorName: ambName, ambassadorPhone: i.ambassador_id ? phones.get(s(i.ambassador_id)) ?? "" : "",
      videos, feedback: bestFeedback(links.map((v) => fb.get(s(v.id))).filter((f): f is ShareFeedback => !!f)),
      createdAt: s(i.created_at), dueAt: s(i.due_at), priority: !!i.priority, startedAt: started, closedAt: i.closed_at ? s(i.closed_at) : null,
      closedByName: i.closed_by ? names.get(s(i.closed_by)) ?? "CRM user" : i.closed_at ? "Automatic" : null,
      overdue: isOpen && new Date(s(i.due_at)).getTime() < now,
      escalated: false, // set by the caller, which knows the escalation rule
      ambDone: !!i.amb_done, ambNote: s(i.amb_note), ambReason: s(i.amb_reason), prospectDone: !!i.prospect_done, prospectNote: s(i.prospect_note), prospectReason: s(i.prospect_reason),
      savedResolutionId: i.resolution_id ? s(i.resolution_id) : null, savedStageId: i.stage_id ? s(i.stage_id) : null,
      nextStep: NEXT.includes(s(i.next_step) as FuNext) ? (s(i.next_step) as FuNext) : null, nextAt: i.next_at ? s(i.next_at) : null,
      tellAmbassador: !!i.tell_ambassador, closeNote: s(i.close_note),
      videoTitle: i.video_id ? videoTitle.get(s(i.video_id)) ?? null : null,
      wrong: (Array.isArray(i.wrong) ? (i.wrong as Raw[]) : []).map((w) => ({ question: s(w.question), picked: Array.isArray(w.picked) ? (w.picked as unknown[]).map(s) : [], right: Array.isArray(w.right) ? (w.right as unknown[]).map(s) : [] })),
      scorePct: i.attempt_id ? score.get(s(i.attempt_id)) ?? null : null,
    };
  });
  return rows;
}

async function profilePhones(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of chunks([...new Set(ids.filter(Boolean))])) {
    const { data } = await lmsDb().from("profiles").select("id, phone").in("id", c);
    ((data ?? []) as Raw[]).forEach((p) => out.set(s(p.id), s(p.phone)));
  }
  return out;
}

const visible = (people: Set<string> | null, ownerId: string | null) => !people || (!!ownerId && people.has(ownerId));
/** Only demo and retry items escalate when nobody starts them (coaching and Meet action points do not). */
const escalates = (r: FollowUpRow) => r.status === "open" && !r.startedAt && (r.kind === "demo" || r.kind === "retry");

/** Open items whose lead was marked DND / Not interested in the CRM are closed: nothing is left to do. */
async function closeBlocked(rows: FollowUpRow[]) {
  const done = rows.filter((r) => r.status === "open" && r.kind !== "coaching" && r.blocked && r.blocked !== "Pressed Stop messages");
  if (!done.length) return;
  const now = new Date().toISOString();
  for (const r of done) {
    await lmsDb().from("lms_followups").update({ status: "closed", closed_at: now, closed_by: null, close_note: `Closed automatically: the lead was marked ${r.blocked} in the CRM.`, updated_at: now }).eq("id", r.id).eq("status", "open");
    r.status = "closed"; r.closedAt = now; r.closedByName = "Automatic"; r.closeNote = `Closed automatically: the lead was marked ${r.blocked} in the CRM.`; r.overdue = false;
  }
}

export async function loadFollowUps(u: LmsUser): Promise<FollowUpsView> {
  const people = await peopleFor(u);
  const rules = u.settings.rules;
  const items = await readItems();
  const rows = await build(items);
  const mine = rows.filter((r) => visible(people, r.ownerId));
  await closeBlocked(mine);
  const now = Date.now();
  for (const r of mine) r.escalated = escalates(r) && now - new Date(r.createdAt).getTime() > rules.followUpEscalationHours * HOUR;
  mine.sort((a, b) => (a.status === b.status ? (a.status === "open" ? Number(b.priority) - Number(a.priority) || a.dueAt.localeCompare(b.dueAt) : (b.closedAt ?? "").localeCompare(a.closedAt ?? "")) : a.status === "open" ? -1 : 1));
  return { scope: levelOf(u, "demo_leads"), me: u.userId, rows: mine, stats: await statsOf(mine, rules.followUpEscalationHours), learning: null, rules: { redHours: rules.newFollowUpRedHours, escalationHours: rules.followUpEscalationHours, callHours: rules.callRequestedHours, followUpHour: rules.followUpHour } };
}

/** For the dashboards (phase 8): every open item plus every item opened since `since`, in the caller's
 * "Demo leads" scope, with the same started / escalated rules as the list above. */
export async function followUpRowsSince(u: LmsUser, since: string): Promise<FollowUpRow[]> {
  const people = await peopleFor(u);
  const items: Raw[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await lmsDb().from("lms_followups").select("*").or(`status.eq.open,created_at.gte."${since}"`).order("created_at", { ascending: false }).range(from, from + 999);
    if (isMissingTable(error)) throw new SalesNotReady();
    if (error) throw new Error("Follow-ups could not be read.");
    const rows = (data ?? []) as Raw[];
    items.push(...rows);
    if (rows.length < 1000) break;
  }
  const rows = (await build(items)).filter((r) => visible(people, r.ownerId));
  const now = Date.now(); const hours = u.settings.rules.followUpEscalationHours;
  for (const r of rows) r.escalated = escalates(r) && now - new Date(r.createdAt).getTime() > hours * HOUR;
  return rows;
}

/** R1 bottom row: demo leads this month, how many were worked within the escalation hours, demo to meeting. */
async function statsOf(rows: FollowUpRow[], hours: number): Promise<FollowUpStats> {
  const month = istDate(new Date()).slice(0, 7);
  const demo = rows.filter((r) => r.kind === "demo" && istDate(r.createdAt).slice(0, 7) === month);
  const now = Date.now();
  const judged = demo.filter((r) => r.startedAt || now - new Date(r.createdAt).getTime() > hours * HOUR);
  const inTime = judged.filter((r) => r.startedAt && new Date(r.startedAt).getTime() - new Date(r.createdAt).getTime() <= hours * HOUR);
  const info = await leadInfo(demo.map((r) => s(r.leadId)));
  const meetings = demo.filter((r) => { const l = info.get(s(r.leadId)); const st = l ? (l.dnd ? "lost" : leadState(l.resolution, l.closed)) : "new"; return st === "meeting" || st === "won"; }).length;
  return {
    demoLeads: demo.length, fromAmbassadors: new Set(demo.map((r) => r.ambassadorId).filter(Boolean)).size,
    within: judged.length ? Math.round((inTime.length / judged.length) * 100) : null, withinOf: judged.length,
    meetingPct: demo.length ? Math.round((meetings / demo.length) * 100) : null, meetings,
  };
}

/** One item, checked against the caller's scope. */
async function itemFor(u: LmsUser, id: string): Promise<{ item: Raw; row: FollowUpRow }> {
  if (!UUID.test(String(id ?? ""))) throw new LmsError("Unknown follow-up.");
  const people = await peopleFor(u);
  const [item] = await readItems({ ids: [id] });
  if (!item) throw new LmsError("This follow-up no longer exists.");
  const rows = await build([item]);
  if (!visible(people, rows[0].ownerId)) throw new LmsError("This follow-up is not yours to change.", 403);
  return { item, row: rows[0] };
}

/** One follow-up as its list row, checked against the caller's "Demo leads" scope (used by the Meet window). */
export async function followUpFor(u: LmsUser, id: string): Promise<FollowUpRow> {
  return (await itemFor(u, id)).row;
}

/** Pressing call, WhatsApp or email on an item counts as starting it. */
export async function markStarted(u: LmsUser, id: string) {
  const { item } = await itemFor(u, id);
  if (item.status !== "open" || item.started_at) return;
  await lmsDb().from("lms_followups").update({ started_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", s(item.id)).is("started_at", null);
}

function cleanInput(raw: FollowUpInput): FollowUpInput {
  const t = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const reason = (v: unknown) => { const x = t(v, 200); return x && (UNREACHABLE.includes(x) || x.length >= 3) ? x : ""; };
  const nextAt = t(raw?.nextAt, 40);
  return {
    ambDone: raw?.ambDone === true, ambNote: t(raw?.ambNote, 2000), ambReason: raw?.ambDone === true ? "" : reason(raw?.ambReason),
    prospectDone: raw?.prospectDone === true, prospectNote: t(raw?.prospectNote, 2000), prospectReason: raw?.prospectDone === true ? "" : reason(raw?.prospectReason),
    resolutionId: UUID.test(t(raw?.resolutionId, 40)) ? t(raw?.resolutionId, 40) : null, stageId: UUID.test(t(raw?.stageId, 40)) ? t(raw?.stageId, 40) : null,
    nextStep: NEXT.includes(raw?.nextStep as FuNext) ? (raw.nextStep as FuNext) : null,
    nextAt: nextAt && !Number.isNaN(new Date(nextAt).getTime()) ? new Date(nextAt).toISOString() : null,
    conversionAmount: t(raw?.conversionAmount, 20), tellAmbassador: raw?.tellAmbassador === true, closeNote: t(raw?.closeNote, 2000),
  };
}
const draftValues = (i: FollowUpInput) => ({
  amb_done: i.ambDone, amb_note: i.ambNote || null, amb_reason: i.ambReason || null, prospect_done: i.prospectDone, prospect_note: i.prospectNote || null,
  prospect_reason: i.prospectReason || null, resolution_id: i.resolutionId, stage_id: i.stageId, next_step: i.nextStep, next_at: i.nextAt,
  tell_ambassador: i.tellAmbassador, close_note: i.closeNote || null,
});

export async function saveDraft(u: LmsUser, id: string, raw: FollowUpInput) {
  const { item } = await itemFor(u, id);
  if (item.status !== "open") throw new LmsError("This follow-up is already closed.");
  const i = cleanInput(raw);
  const now = new Date().toISOString();
  const touched = i.ambDone || i.prospectDone || !!i.ambNote || !!i.prospectNote || !!i.ambReason || !!i.prospectReason;
  const { error } = await lmsDb().from("lms_followups").update({ ...draftValues(i), ...(touched && !item.started_at ? { started_at: now } : {}), updated_at: now }).eq("id", s(item.id));
  if (error) throw new Error("The draft could not be saved.");
}

const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f; };
const istWhen = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** Close (R4): checks the closing rules, writes the resolution (and stage) to the lead with the CRM's own
 * actions, logs a summary on the lead, opens a retry when the prospect could not be reached, and stops
 * demo follow-ups to him on Not interested / DND. */
export async function closeFollowUp(u: LmsUser, id: string, raw: FollowUpInput, actor?: MobileUser): Promise<CloseResult> {
  const { item, row } = await itemFor(u, id);
  if (item.status !== "open") throw new LmsError("This follow-up is already closed.");
  const i = cleanInput(raw);
  const db = lmsDb();
  const now = new Date().toISOString();

  if (row.kind === "coaching") {
    const issues = closeIssues(row, i, null);
    if (issues.length) throw new LmsError(issues.join(" "));
    await db.from("lms_followups").update({ ...draftValues(i), status: "closed", closed_at: now, closed_by: u.userId, started_at: item.started_at ?? now, updated_at: now }).eq("id", row.id);
    if (row.ambassadorId && item.video_id) await db.from("lms_coaching_alerts").update({ status: "done", resolved_at: now, resolved_by: u.userId }).eq("ambassador_id", row.ambassadorId).eq("video_id", s(item.video_id)).eq("status", "open");
    return { message: "Coaching follow-up closed.", tell: null, retry: false };
  }

  if (row.kind === "action") {
    // A Meet action point: done, with an optional note, and a line on the lead's timeline.
    await db.from("lms_followups").update({ status: "closed", closed_at: now, closed_by: u.userId, close_note: i.closeNote || null, started_at: item.started_at ?? now, updated_at: now }).eq("id", row.id);
    if (row.leadId) await db.from("lead_activities").insert({
      lead_id: row.leadId, lead_product_assignment_id: row.assignmentId, activity_type: "note",
      note: `Action point done: ${row.title.replace(/^Action: /, "")}${i.closeNote ? `\n${i.closeNote}` : ""}`,
      metadata: { source: "lms_meet_action", followup_id: row.id }, created_by: u.userId, created_by_name: u.displayName || "CRM user",
    });
    return { message: "Action point done.", tell: null, retry: false };
  }

  if (!row.leadId || !row.assignmentId) throw new LmsError("This lead has no active product work any more. Open it in the CRM.");
  const { data: res } = i.resolutionId ? await db.from("lead_resolutions").select("name").eq("id", i.resolutionId).maybeSingle() : { data: null };
  const resolution = res ? s((res as Raw).name) : null;
  const issues = closeIssues(row, i, resolution);
  if (issues.length) throw new LmsError(issues.join(" "));

  // 1 · the call resolution and next follow-up, exactly as the lead window saves them
  const preset = verifiedMobileUser(actor) as Parameters<typeof updateLeadResolutionInline>[1];
  const note = [i.prospectNote, i.closeNote].filter(Boolean).join("\n");
  await updateLeadResolutionInline(fd({
    leadId: row.leadId, assignmentId: row.assignmentId, resolutionId: i.resolutionId!, followUpAt: i.nextAt ?? "",
    followUpNote: note ? `Demo follow-up: ${note}` : "", conversionAmount: i.conversionAmount,
  }), preset);

  // 2 · the item is done
  await db.from("lms_followups").update({ ...draftValues(i), status: "closed", closed_at: now, closed_by: u.userId, started_at: item.started_at ?? now, updated_at: now }).eq("id", row.id);

  // 3 · the stage, when he picked a different one (the resolution may already have moved it)
  let stageNote = "";
  if (i.stageId) {
    const { data: cur } = await db.from("lead_product_assignments").select("stage_id").eq("id", row.assignmentId).maybeSingle();
    if (s((cur as Raw | null)?.stage_id) !== i.stageId) {
      try { await updateLeadStageInline(fd({ leadId: row.leadId, assignmentId: row.assignmentId, stageId: i.stageId }), preset); }
      catch (e) { stageNote = ` The stage could not be changed: ${e instanceof Error ? e.message : "try again in the lead"}.`; }
    }
  }

  // 4 · a summary on the lead's timeline
  const amb = row.ambassadorName ?? "Ambassador";
  const lines = [
    `Demo follow-up closed by ${u.displayName || "CRM user"} · ${resolution}.`,
    ...(row.ambassadorId ? [i.ambDone ? `Call with ${amb}: ${i.ambNote || "done"}` : `${amb} not reached: ${i.ambReason}`] : []),
    i.prospectDone ? `Call with the prospect: ${i.prospectNote || "done"}` : `Prospect not reached: ${i.prospectReason}`,
    ...(i.nextStep ? [`Next step: ${FU_NEXT_LABEL[i.nextStep]}${i.nextAt ? ` · ${istWhen(i.nextAt)}` : ""}`] : []),
  ];
  await db.from("lead_activities").insert({
    lead_id: row.leadId, lead_product_assignment_id: row.assignmentId, activity_type: "note", note: lines.join("\n"),
    metadata: { source: "lms_followup", followup_id: row.id, next_step: i.nextStep, next_at: i.nextAt }, created_by: u.userId, created_by_name: u.displayName || "CRM user",
  });

  // 5 · Not interested / DND: no more demo follow-ups to him
  if (i.nextStep === "not_interested" || i.nextStep === "dnd" || blocksSending(resolution)) {
    await db.from("lms_demo_shares").update({ stop_status: "stopped", stopped_at: now, stopped_by: u.userId }).eq("lead_id", row.leadId).neq("stop_status", "stopped");
  }

  // 6 · prospect unreachable: a retry, due on the date he picked or the next working day
  let retry = false;
  if (!i.prospectDone && i.prospectReason && !blocksSending(resolution)) {
    const { error } = await db.from("lms_followups").insert({
      kind: "retry", lead_id: row.leadId, assignment_id: row.assignmentId, share_id: item.share_id ?? null, owner_id: row.ownerId, ambassador_id: row.ambassadorId,
      title: `Retry: call ${row.prospect} again (${i.prospectReason.toLowerCase()})`.slice(0, 300), due_at: i.nextAt ?? nextFollowUp(u.settings.rules.followUpHour),
      created_by: u.userId,
    });
    retry = !error;
  }

  const tell = i.tellAmbassador && row.ambassadorPhone && row.ambassadorName
    ? { phone: row.ambassadorPhone, text: tellText({ ambassador: row.ambassadorName, sender: u.displayName, prospect: row.prospect, resolution: resolution!, next: i.nextStep, nextAt: i.nextAt }) }
    : null;
  return { message: `Follow-up closed · ${resolution} saved on the lead.${retry ? " A retry is due next." : ""}${stageNote}`, tell, retry };
}

/* ---------- coaching (R7 · "Create coaching task") ---------- */
/** Opens a coaching follow-up for the Ambassador's Sales Executive with the attempt's wrong answers. */
export async function openCoaching(u: LmsUser, ambassadorId: string, videoId: string, attemptId: string | null, ambassadorName: string, videoTitle: string) {
  const db = lmsDb();
  const [{ data: rm }, att] = await Promise.all([
    db.from("ambassador_relationship_managers").select("crm_user_id").eq("ambassador_id", ambassadorId).maybeSingle(),
    attemptId ? db.from("lms_faq_attempts").select("id, user_id, video_id, answers, score_pct").eq("id", attemptId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const a = att.data as Raw | null;
  if (attemptId && (!a || s(a.user_id) !== ambassadorId || s(a.video_id) !== videoId)) throw new LmsError("That attempt is not his.");
  const wrong = (Array.isArray(a?.answers) ? (a!.answers as Raw[]) : []).filter((x) => !x.right).map((x) => {
    const opts = (Array.isArray(x.options) ? x.options : []) as Raw[];
    const picked = Array.isArray(x.picked) ? (x.picked as unknown[]).map(s) : [];
    return { question: s(x.question), picked: opts.filter((o) => picked.includes(s(o.id))).map((o) => s(o.text)), right: opts.filter((o) => !!o.correct).map((o) => s(o.text)) };
  });
  const { error } = await db.from("lms_followups").insert({
    kind: "coaching", ambassador_id: ambassadorId, video_id: videoId, attempt_id: attemptId, wrong, owner_id: rm ? s((rm as Raw).crm_user_id) : u.userId,
    title: `Coaching: go through "${videoTitle}" with ${ambassadorName}${a ? ` (FAQ ${Number(a.score_pct)}%)` : ""}`.slice(0, 300),
    due_at: nextFollowUp(u.settings.rules.followUpHour), created_by: u.userId,
  });
  if (error?.code === "23505") throw new LmsError("A coaching follow-up for this video is already open.");
  if (isMissingTable(error)) throw new SalesNotReady();
  if (error) throw new Error("The coaching follow-up could not be created.");
}

