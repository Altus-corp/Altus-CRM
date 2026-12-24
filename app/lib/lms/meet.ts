import "server-only";
// Instant Google Meet and the saved transcript (phase 9 · screen R5 · workflow F10).
//
// Creating: the CRM's own action (scheduleLeadGoogleMeet) makes the Meet, sends the calendar invite, logs it
// on the lead and sets "Meeting Scheduled" — exactly as from the lead window. A lead with no email cannot
// get a calendar invite, so for those the Meet is made with the same Google helper and the link goes out on
// WhatsApp; the resolution is then set through the CRM's own resolution action.
// After the call: the transcript, real length and attendees are read from Google (meet-google.ts) and kept
// in lms_meets; the Sales Executive saves a summary (drafted by Gemini when the admin turned that on) and
// action points, which become Demo follow-ups. Who sees transcripts follows the LMS rule "Meet transcripts"
// (Owned / Team / Full); every open is logged. Ambassadors never see them.
import { scheduleLeadGoogleMeet, updateLeadResolutionInline, updateLeadStageInline } from "@/app/dashboard/leads/actions";
import type { MobileUser } from "@/app/lib/auth-token";
import { createGoogleMeetEvent } from "@/app/lib/google-calendar";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { followUpFor, markStarted } from "./followups";
import { LmsError, levelOf, type LmsUser } from "./guard";
import { readMeetArtifacts } from "./meet-google";
import {
  cleanActions, inviteText, istLocal, istToIso,
  type MeetAction, type MeetCreated, type MeetDetail, type MeetInput, type MeetPrep, type MeetRow, type MeetsView, type TranscriptStatus,
} from "./meet-types";
import { chunks, nextFollowUp } from "./sharing";

export const MEET_MIGRATION = "supabase/migrations/20261225_lms_meet.sql";
export class MeetNotReady extends Error { constructor() { super(`Run ${MEET_MIGRATION} in the Supabase SQL Editor first.`); } }

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN = 60_000;
const STAFF = ["admin", "sales_manager", "sales_executive", "consultant"];
const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f; };
const fullName = (p: Raw | undefined) => (p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name) : "");
const istWhen = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const MEET_COLS = "id, lead_id, lead_product_assignment_id, topic, start_time, duration_minutes, meet_url, calendar_url, host_user_id, recording_url, transcript_url";

/* ---------- scope ("Meet transcripts": Owned / Team / Full) ---------- */
async function peopleFor(u: LmsUser): Promise<Set<string> | null> {
  const level = levelOf(u, "meet_transcripts");
  if (u.role === "ambassador" || level === "none") throw new LmsError("Meets and transcripts are not open for your role.", 403);
  if (level === "full") return null;
  if (level === "team") return new Set([u.userId, ...(await getSalesManagerTeamMemberIds(u.userId))]);
  return new Set([u.userId]);
}
async function emailOf(id: string) {
  try { const { data } = await lmsDb().auth.admin.getUserById(id); return data?.user?.email ?? ""; } catch { return ""; }
}

/** Meets (from lead_google_meetings) with their lead, owner and LMS row, filtered to the caller's scope. */
async function readMeets(u: LmsUser, filter: { leadId?: string; meetingId?: string }) {
  const db = lmsDb();
  const people = await peopleFor(u);
  let q = db.from("lead_google_meetings").select(MEET_COLS).order("start_time", { ascending: false });
  if (filter.meetingId) q = q.eq("id", filter.meetingId);
  else if (filter.leadId) q = q.eq("lead_id", filter.leadId).limit(100);
  else q = q.gte("start_time", new Date(Date.now() - 180 * 24 * 60 * MIN).toISOString()).limit(1000);
  const { data, error } = await q;
  if (error) throw new Error("Meets could not be read.");
  const meets = (data ?? []) as Raw[];
  const asgIds = [...new Set(meets.map((m) => s(m.lead_product_assignment_id)).filter(Boolean))];
  const asgs: Raw[] = [];
  for (const c of chunks(asgIds)) { const { data: a } = await db.from("lead_product_assignments").select("id, assigned_to, product_id, stage_id").in("id", c); asgs.push(...((a ?? []) as Raw[])); }
  const asg = new Map(asgs.map((a) => [s(a.id), a]));
  const mine = meets.filter((m) => !people || people.has(s(m.host_user_id)) || people.has(s(asg.get(s(m.lead_product_assignment_id))?.assigned_to)));
  const lms: Raw[] = [];
  for (const c of chunks(mine.map((m) => s(m.id)))) {
    const { data: l, error: e } = await db.from("lms_meets").select("*").in("meeting_id", c);
    if (isMissingTable(e)) throw new MeetNotReady();
    lms.push(...((l ?? []) as Raw[]));
  }
  return { meets: mine, asg, lms: new Map(lms.map((l) => [s(l.meeting_id), l])) };
}

function statusOf(m: Raw, l: Raw | undefined): TranscriptStatus {
  const ends = new Date(s(m.start_time)).getTime() + Number(m.duration_minutes ?? 0) * MIN;
  const st = s(l?.transcript_status);
  if (st === "saved" || st === "manual" || st === "none") return st;
  return ends > Date.now() && !l?.ended_at ? "upcoming" : "pending";
}

async function toRows(meets: Raw[], asg: Map<string, Raw>, lms: Map<string, Raw>): Promise<MeetRow[]> {
  const db = lmsDb();
  const leadIds = [...new Set(meets.map((m) => s(m.lead_id)))];
  const leads: Raw[] = [];
  for (const c of chunks(leadIds)) { const { data } = await db.from("leads").select("id, lead_number, first_name, last_name").in("id", c); leads.push(...((data ?? []) as Raw[])); }
  const lead = new Map(leads.map((l) => [s(l.id), l]));
  const names = await profileNames([...meets.map((m) => s(m.host_user_id)), ...[...asg.values()].map((a) => s(a.assigned_to))]);
  const views = new Map<string, number>();
  const ids = [...lms.values()].map((l) => s(l.id));
  for (const c of chunks(ids)) {
    const { data } = await db.from("lms_transcript_views").select("meet_id").in("meet_id", c);
    ((data ?? []) as Raw[]).forEach((v) => views.set(s(v.meet_id), (views.get(s(v.meet_id)) ?? 0) + 1));
  }
  return meets.map((m) => {
    const l = lms.get(s(m.id)); const a = asg.get(s(m.lead_product_assignment_id)); const ld = lead.get(s(m.lead_id));
    return {
      meetingId: s(m.id), meetId: l ? s(l.id) : null, leadId: s(m.lead_id), assignmentId: m.lead_product_assignment_id ? s(m.lead_product_assignment_id) : null,
      leadNo: s(ld?.lead_number), prospect: [ld?.first_name, ld?.last_name].filter(Boolean).join(" ") || "Prospect",
      topic: s(m.topic), startTime: s(m.start_time), durationMin: Number(m.duration_minutes ?? 0), meetUrl: s(m.meet_url), calendarUrl: m.calendar_url ? s(m.calendar_url) : null,
      hostName: names.get(s(m.host_user_id)) ?? "CRM user", ownerName: a?.assigned_to ? names.get(s(a.assigned_to)) ?? null : null, status: statusOf(m, l),
      recordingUrl: m.recording_url ? s(m.recording_url) : null, transcriptUrl: m.transcript_url ? s(m.transcript_url) : null,
      startedAt: l?.started_at ? s(l.started_at) : null, endedAt: l?.ended_at ? s(l.ended_at) : null,
      attendees: Array.isArray(l?.attendees) ? (l!.attendees as unknown[]).map(s) : [],
      hasSummary: !!l?.saved_at, savedAt: l?.saved_at ? s(l.saved_at) : null, actions: Array.isArray(l?.actions) ? (l!.actions as unknown[]).length : 0,
      views: l ? views.get(s(l.id)) ?? 0 : 0, canEdit: true,
    };
  });
}

export async function loadMeets(u: LmsUser, leadId?: string): Promise<MeetsView> {
  if (leadId && !UUID.test(leadId)) throw new LmsError("Unknown lead.");
  const { meets, asg, lms } = await readMeets(u, leadId ? { leadId } : {});
  return { scope: levelOf(u, "meet_transcripts"), rows: await toRows(meets, asg, lms), aiReady: aiReady(u) };
}

const aiReady = (u: LmsUser) => u.settings.rules.aiMeetSummary && !!process.env.GEMINI_API_KEY?.trim();

/** The LMS row of a Meet, created the first time the LMS looks at it (Meets made in the lead window too). */
async function ensureRow(m: Raw): Promise<Raw> {
  const db = lmsDb();
  const { error } = await db.from("lms_meets").upsert({ meeting_id: s(m.id), lead_id: s(m.lead_id) }, { onConflict: "meeting_id", ignoreDuplicates: true });
  if (isMissingTable(error)) throw new MeetNotReady();
  const { data } = await db.from("lms_meets").select("*").eq("meeting_id", s(m.id)).maybeSingle();
  if (!data) throw new Error("The Meet could not be saved.");
  return data as Raw;
}
async function oneMeet(u: LmsUser, meetingId: string) {
  if (!UUID.test(String(meetingId ?? ""))) throw new LmsError("Unknown Meet.");
  const { meets, asg, lms } = await readMeets(u, { meetingId });
  const m = meets[0];
  if (!m) throw new LmsError("This Meet is not one of yours, or it no longer exists.", 403);
  const row = lms.get(s(m.id)) ?? await ensureRow(m);
  return { m, a: asg.get(s(m.lead_product_assignment_id)), l: row };
}

/* ---------- after the call: fetch from Google (F10.06 / F10.07) ---------- */
/** Reads the transcript, length and attendees from Google and saves them. Returns the new status. */
export async function fetchTranscript(u: LmsUser, meetingId: string): Promise<{ status: TranscriptStatus; note: string | null }> {
  const { m, l } = await oneMeet(u, meetingId);
  const current = statusOf(m, l);
  if (current === "saved") return { status: "saved", note: null };
  const r = await readMeetArtifacts(s(m.meet_url), m.transcript_url ? s(m.transcript_url) : null);
  const patch: Raw = { checked_at: new Date().toISOString(), check_note: r.note?.slice(0, 500) ?? null, updated_at: new Date().toISOString() };
  if (r.startedAt) patch.started_at = r.startedAt;
  if (r.endedAt) patch.ended_at = r.endedAt;
  if (r.attendees.length) patch.attendees = r.attendees.slice(0, 50);
  if (r.state === "done" && r.text) { patch.transcript_status = "saved"; patch.transcript_text = r.text; patch.transcript_source = r.source; }
  else if (r.state === "none" && current !== "manual") patch.transcript_status = "none";
  await lmsDb().from("lms_meets").update(patch).eq("id", s(l.id));
  const status = (patch.transcript_status as TranscriptStatus | undefined) ?? (current === "upcoming" && r.endedAt ? "pending" : current);
  return { status, note: r.note };
}

/** Checks up to `max` finished Meets still waiting for a transcript (oldest check first). */
export async function refreshPending(u: LmsUser, meetingIds: string[], max = 4) {
  const ids = [...new Set((Array.isArray(meetingIds) ? meetingIds : []).map(String).filter((x) => UUID.test(x)))].slice(0, max);
  let changed = 0;
  for (const id of ids) {
    try { const r = await fetchTranscript(u, id); if (r.status === "saved" || r.status === "none") changed++; } catch { /* next one */ }
  }
  return changed;
}

/* ---------- one Meet: detail, transcript (logged), summary ---------- */
export async function loadMeetDetail(u: LmsUser, meetingId: string): Promise<MeetDetail> {
  const { m, a, l } = await oneMeet(u, meetingId);
  const [row] = await toRows([m], new Map(a ? [[s(a.id), a]] : []), new Map([[s(m.id), l]]));
  const { data: v } = await lmsDb().from("lms_transcript_views").select("user_id, viewed_at").eq("meet_id", s(l.id)).order("viewed_at", { ascending: false }).limit(10);
  const vr = (v ?? []) as Raw[];
  const names = await profileNames(vr.map((x) => s(x.user_id)));
  return {
    ...row, invited: Array.isArray(l.invited) ? (l.invited as Raw[]).map((x) => ({ name: s(x.name), role: s(x.role), via: s(x.via) })) : [],
    inviteMessage: s(l.invite_message), summary: s(l.summary), actionItems: cleanActions(l.actions), aiDrafted: !!l.ai_drafted,
    checkNote: l.check_note ? s(l.check_note) : null, checkedAt: l.checked_at ? s(l.checked_at) : null,
    stageId: a?.stage_id ? s(a.stage_id) : null, productId: a?.product_id ? s(a.product_id) : null,
    recentViews: vr.map((x) => ({ by: x.user_id ? names.get(s(x.user_id)) ?? "CRM user" : "Removed user", at: s(x.viewed_at) })),
  };
}

/** The transcript text. Every open is logged with who and when. */
export async function openTranscript(u: LmsUser, meetingId: string): Promise<string> {
  const { l } = await oneMeet(u, meetingId);
  if (!l.transcript_text) throw new LmsError("No transcript has been saved for this Meet yet.");
  await lmsDb().from("lms_transcript_views").insert({ meet_id: s(l.id), user_id: u.userId });
  return s(l.transcript_text);
}

/** F10.08 · a draft summary and action points from the transcript (Gemini). Nothing is saved here. */
export async function draftSummary(u: LmsUser, meetingId: string): Promise<{ summary: string; actions: MeetAction[] }> {
  if (!u.settings.rules.aiMeetSummary) throw new LmsError("Drafting with Gemini is off. An admin can turn it on in LMS rules → Meet.");
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new LmsError("Gemini is not set up on this server (GEMINI_API_KEY).");
  const { m, l } = await oneMeet(u, meetingId);
  if (!l.transcript_text) throw new LmsError("There is no transcript to draft from. Write the minutes yourself.");
  const prompt = [
    "You help a sales executive of Altus (a business software company in India) write up a sales demo call.",
    "From the call transcript below, write:",
    "- summary: 3 to 6 short plain-English sentences: who the customer is, their problem, what they liked, objections, what they asked for.",
    "- actions: the concrete next steps that were agreed (at most 6), each a short imperative line, with due_in_days = working days from today if a time was mentioned, else 1.",
    "Use only what is in the transcript. Do not invent prices, names or promises.",
    `Meeting: ${s(m.topic)}`, "Transcript:", s(l.transcript_text).slice(0, 60000),
  ].join("\n");
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash";
  let reply: Raw = {};
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, cache: "no-store", signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2, responseMimeType: "application/json",
          responseSchema: { type: "OBJECT", properties: { summary: { type: "STRING" }, actions: { type: "ARRAY", items: { type: "OBJECT", properties: { text: { type: "STRING" }, due_in_days: { type: "INTEGER" } }, required: ["text"] } } }, required: ["summary", "actions"] },
        },
      }),
    });
    reply = (await res.json().catch(() => ({}))) as Raw;
    if (!res.ok) throw new LmsError(res.status === 429 ? "Gemini's quota is used up for now. Write the summary yourself or try later." : "Gemini could not draft the summary. Write it yourself.");
  } catch (e) { if (e instanceof LmsError) throw e; throw new LmsError("Gemini could not be reached. Write the summary yourself."); }
  try {
    const parts = ((reply.candidates as Raw[] | undefined)?.[0]?.content as Raw | undefined)?.parts as Raw[] | undefined;
    const data = JSON.parse((parts ?? []).map((p) => s(p.text)).join("")) as { summary?: unknown; actions?: { text?: unknown; due_in_days?: unknown }[] };
    const due = (d: unknown) => { const n = Math.min(30, Math.max(0, Math.round(Number(d) || 1))); const t = new Date(nextFollowUp(u.settings.rules.followUpHour)); t.setDate(t.getDate() + Math.max(0, n - 1)); return t.toISOString(); };
    return {
      summary: s(data.summary).trim().slice(0, 4000),
      actions: cleanActions((Array.isArray(data.actions) ? data.actions : []).slice(0, 6).map((a) => ({ text: s(a.text), ownerId: u.userId, dueAt: due(a.due_in_days) }))),
    };
  } catch { throw new LmsError("Gemini's draft could not be read. Write the summary yourself."); }
}

/** F10.09 / F10.10 · saves the summary on the lead, turns new action points into Demo follow-ups and
 * (optionally) moves the lead's stage. Saving again updates the follow-ups it already created. */
export async function saveSummary(u: LmsUser, meetingId: string, raw: { summary: string; actions: MeetAction[]; aiDrafted: boolean; stageId: string | null }, actor?: MobileUser) {
  const { m, a, l } = await oneMeet(u, meetingId);
  const summary = String(raw?.summary ?? "").trim().slice(0, 4000);
  if (summary.length < 3) throw new LmsError(l.transcript_text ? "Write the summary before saving." : "Write the minutes of the call before saving.");
  const db = lmsDb();
  const now = new Date().toISOString();
  const actions = cleanActions(raw?.actions);

  // Owners must be CRM staff; anything else falls back to the lead owner (or the person saving).
  const ownerIds = [...new Set(actions.map((x) => x.ownerId).filter((x): x is string => !!x))];
  const staff = new Set<string>();
  if (ownerIds.length) { const { data } = await db.from("user_roles").select("user_id, role").in("user_id", ownerIds); ((data ?? []) as Raw[]).forEach((r) => { if (STAFF.includes(s(r.role))) staff.add(s(r.user_id)); }); }
  const fallbackOwner = a?.assigned_to ? s(a.assigned_to) : u.userId;
  const before = cleanActions(l.actions);
  const keep = new Set(actions.map((x) => x.followupId).filter(Boolean));
  let created = 0;
  for (const x of actions) {
    const owner = x.ownerId && staff.has(x.ownerId) ? x.ownerId : fallbackOwner;
    const due = x.dueAt ?? nextFollowUp(u.settings.rules.followUpHour);
    const title = `Action: ${x.text}`.slice(0, 300);
    x.ownerId = owner; x.dueAt = due;
    if (x.followupId && before.some((b) => b.followupId === x.followupId)) {
      await db.from("lms_followups").update({ title, owner_id: owner, due_at: due, updated_at: now }).eq("id", x.followupId).eq("status", "open");
      continue;
    }
    const { data, error } = await db.from("lms_followups").insert({
      kind: "action", lead_id: s(m.lead_id), assignment_id: m.lead_product_assignment_id ?? null, owner_id: owner, title, due_at: due, created_by: u.userId, meet_id: s(l.id),
    }).select("id").single();
    if (error) throw new Error(/kind/.test(error.message) ? `Run ${MEET_MIGRATION} first.` : "An action point could not be saved.");
    x.followupId = s((data as Raw).id); created++;
  }
  // Action points taken out of the summary: their open follow-ups are closed.
  for (const b of before) if (b.followupId && !keep.has(b.followupId))
    await db.from("lms_followups").update({ status: "closed", closed_at: now, closed_by: u.userId, close_note: "Removed from the Meet summary.", updated_at: now }).eq("id", b.followupId).eq("status", "open");

  const first = !l.saved_at;
  await db.from("lms_meets").update({
    summary, actions, ai_drafted: !!raw?.aiDrafted, saved_at: now, saved_by: u.userId, updated_at: now,
    ...(!l.transcript_text ? { transcript_status: "manual" } : {}),
  }).eq("id", s(l.id));

  // The summary on the lead's timeline.
  const names = await profileNames(actions.map((x) => x.ownerId));
  const lines = [
    `${first ? "Meet summary" : "Meet summary updated"} · ${s(m.topic)} · ${istWhen(s(l.started_at) || s(m.start_time))}${l.attendees && Array.isArray(l.attendees) && (l.attendees as unknown[]).length ? ` · ${(l.attendees as unknown[]).map(s).join(", ")}` : ""}`,
    l.transcript_text ? "" : "(Minutes typed by hand — no transcript.)",
    summary,
    ...(actions.length ? ["", "Action points:", ...actions.map((x) => `• ${x.text} — ${names.get(x.ownerId!) ?? "CRM user"}, due ${istWhen(x.dueAt!)}`)] : []),
  ].filter((x, i) => x !== "" || i > 1);
  await db.from("lead_activities").insert({
    lead_id: s(m.lead_id), lead_product_assignment_id: m.lead_product_assignment_id ?? null, activity_type: "note", note: lines.join("\n").slice(0, 8000),
    metadata: { source: "lms_meet", meeting_id: s(m.id), meet_id: s(l.id), ai_drafted: !!raw?.aiDrafted }, created_by: u.userId, created_by_name: u.displayName || "CRM user",
  });

  // Stage, through the CRM's own action, when he picked a different one.
  let stageNote = "";
  const stageId = raw?.stageId && UUID.test(raw.stageId) ? raw.stageId : null;
  if (stageId && a && s(a.stage_id) !== stageId) {
    try { await updateLeadStageInline(fd({ leadId: s(m.lead_id), assignmentId: s(a.id), stageId }), verifiedMobileUser(actor) as Parameters<typeof updateLeadStageInline>[1]); stageNote = " Stage moved."; }
    catch (e) { stageNote = ` The stage could not be changed: ${e instanceof Error ? e.message : "try again in the lead"}.`; }
  }
  return `Summary saved on the lead${created ? ` · ${created} action point${created === 1 ? "" : "s"} added to Demo follow-ups` : ""}.${stageNote}`;
}

/* ---------- R5 · the Meet window ---------- */
/** Who the window offers to invite and the message templates, for a follow-up or a lead. */
export async function prepareMeet(u: LmsUser, ref: { followUpId?: string | null; leadId?: string | null }): Promise<MeetPrep> {
  await peopleFor(u);
  const db = lmsDb();
  let leadId = ""; let assignmentId = ""; let followUpId: string | null = null; let ambassadorId: string | null = null;
  if (ref.followUpId) {
    const row = await followUpFor(u, String(ref.followUpId));
    if (!row.leadId || !row.assignmentId) throw new LmsError("This follow-up has no active lead work. Open the lead in the CRM.");
    leadId = row.leadId; assignmentId = row.assignmentId; followUpId = row.id; ambassadorId = row.ambassadorId;
  } else {
    leadId = String(ref.leadId ?? "");
    if (!UUID.test(leadId)) throw new LmsError("Unknown lead.");
    const { data } = await db.from("lead_product_assignments").select("id, assigned_to").eq("lead_id", leadId).eq("is_active", true);
    const list = (data ?? []) as Raw[];
    const pick = list.find((x) => s(x.assigned_to) === u.userId) ?? list[0];
    if (!pick) throw new LmsError("This lead has no active product work.");
    assignmentId = s(pick.id);
  }
  const [{ data: lead }, { data: share }, { data: tpl }] = await Promise.all([
    db.from("leads").select("first_name, last_name, phone, email, custom_data, ambassador_imported_by").eq("id", leadId).maybeSingle(),
    db.from("lms_demo_shares").select("sender_id, sender_role, company").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(5),
    db.from("lms_message_templates").select("channel, subject, body").eq("used_for", "meet_invite").eq("status", "active"),
  ]);
  const ld = (lead ?? {}) as Raw;
  const shares = (share ?? []) as Raw[];
  ambassadorId = ambassadorId ?? (s(shares.find((x) => s(x.sender_role) === "ambassador")?.sender_id) || s(ld.ambassador_imported_by) || null);
  let ambassador: MeetPrep["ambassador"] = null;
  if (ambassadorId) {
    const [{ data: p }, email] = await Promise.all([db.from("profiles").select("first_name, last_name, full_name, phone").eq("id", ambassadorId).maybeSingle(), emailOf(ambassadorId)]);
    if (p) ambassador = { name: fullName(p as Raw) || "Ambassador", phone: s((p as Raw).phone), email };
  }
  // His Sales Manager: the direct manager link, else the manager of a team he is in.
  let managerId = "";
  const { data: direct } = await db.from("sales_manager_team_members").select("manager_id").eq("user_id", u.userId).limit(1);
  managerId = s(((direct ?? []) as Raw[])[0]?.manager_id);
  if (!managerId) {
    const { data: tm } = await db.from("crm_team_members").select("team_id").eq("user_id", u.userId).limit(1);
    const teamId = s(((tm ?? []) as Raw[])[0]?.team_id);
    if (teamId) { const { data: t } = await db.from("crm_teams").select("manager_id").eq("id", teamId).maybeSingle(); managerId = s((t as Raw | null)?.manager_id); }
  }
  let manager: MeetPrep["manager"] = null;
  if (managerId && managerId !== u.userId) {
    const [names, email] = await Promise.all([profileNames([managerId]), emailOf(managerId)]);
    manager = { name: names.get(managerId) ?? "Sales Manager", email };
  }
  const tpls = (tpl ?? []) as Raw[];
  const wa = tpls.find((t) => s(t.channel) === "whatsapp"); const em = tpls.find((t) => s(t.channel) === "email");
  const prospect = [ld.first_name, ld.last_name].filter(Boolean).join(" ") || "Prospect";
  const custom = (ld.custom_data ?? {}) as Raw;
  return {
    leadId, assignmentId, followUpId, prospect, phone: s(ld.phone), email: s(ld.email), company: s(shares.find((x) => x.company)?.company) || s(custom.company_name),
    ambassador, manager, sender: u.displayName || "Altus", minutes: u.settings.rules.meetMinutes, topic: `Altus demo · ${prospect}`.slice(0, 200),
    templates: { whatsapp: wa ? s(wa.body) : null, email: em ? { subject: s(em.subject), body: s(em.body) } : null },
  };
}

/** F10.02 · creates the Meet (instant or at a time) and returns the invite ready to send. */
export async function createMeet(u: LmsUser, raw: MeetInput, actor?: MobileUser): Promise<MeetCreated> {
  const prep = await prepareMeet(u, { followUpId: raw?.followUpId || null, leadId: raw?.leadId || null });
  const duration = Math.round(Number(raw?.duration) || u.settings.rules.meetMinutes);
  if (duration < 5 || duration > 480) throw new LmsError("Pick a length between 5 and 480 minutes.");
  const startLocal = raw?.when === "schedule" ? String(raw.startLocal ?? "").slice(0, 16) : istLocal(new Date());
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startLocal)) throw new LmsError("Pick the date and time of the Meet.");
  if (raw?.when === "schedule" && new Date(istToIso(startLocal)).getTime() < Date.now() - 5 * MIN) throw new LmsError("Pick a time that is not in the past, or use Now.");
  const topic = String(raw?.topic ?? "").trim().slice(0, 200) || prep.topic;
  const extra = String(raw?.extraEmails ?? "").split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (extra.length > 15 || extra.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new LmsError("Enter valid email addresses, separated by commas.");
  const invited: { name: string; role: string; via: string }[] = [{ name: prep.prospect, role: "prospect", via: prep.email ? "calendar" : "whatsapp" }];
  if (raw?.inviteAmbassador && prep.ambassador?.email) { extra.push(prep.ambassador.email.toLowerCase()); invited.push({ name: prep.ambassador.name, role: "ambassador", via: "calendar" }); }
  if (raw?.inviteManager && prep.manager?.email) { extra.push(prep.manager.email.toLowerCase()); invited.push({ name: prep.manager.name, role: "manager", via: "calendar" }); }
  extra.filter((e) => e !== prep.ambassador?.email?.toLowerCase() && e !== prep.manager?.email?.toLowerCase()).forEach((e) => invited.push({ name: e, role: "other", via: "calendar" }));
  const description = "Demo call with Altus. This call is transcribed (and may be recorded) for our records.";
  const db = lmsDb();
  let meetUrl = ""; let notice = "";

  if (prep.email) {
    // The CRM's own action: Meet, calendar invite, lead timeline, "Meeting Scheduled".
    const res = await scheduleLeadGoogleMeet(fd({ leadId: prep.leadId, assignmentId: prep.assignmentId, topic, description, startTime: startLocal, duration: String(duration), extraEmails: [...new Set(extra)].join(",") }), verifiedMobileUser(actor) as Parameters<typeof scheduleLeadGoogleMeet>[1]);
    if (!res.ok || !res.meetUrl) throw new LmsError(res.message || "The Google Meet could not be created.");
    meetUrl = res.meetUrl; notice = res.message;
  } else {
    // No email on the lead: no calendar invite for him; the link goes out on WhatsApp.
    if (!prep.phone) throw new LmsError("This lead has no email and no mobile number, so the Meet link cannot be sent.");
    const { data: asg } = await db.from("lead_product_assignments").select("id, assigned_to, product_id").eq("id", prep.assignmentId).maybeSingle();
    const ownerId = s((asg as Raw | null)?.assigned_to);
    const may = u.role === "admin" || ownerId === u.userId || (u.role === "sales_manager" && (await getSalesManagerTeamMemberIds(u.userId)).includes(ownerId));
    if (!may) throw new LmsError("Only the lead's owner, his Manager or Admin can create a Meet for this lead.", 403);
    const staffEmails = (await Promise.all([...new Set([u.userId, ownerId].filter(Boolean))].map(emailOf))).filter(Boolean);
    const startIso = istToIso(startLocal);
    let meeting: Awaited<ReturnType<typeof createGoogleMeetEvent>>;
    try { meeting = await createGoogleMeetEvent({ topic, description, startTime: startIso, duration, attendeeEmails: [...new Set([...staffEmails, ...extra])] }); }
    catch (e) { throw new LmsError(e instanceof Error ? e.message : "The Google Meet could not be created."); }
    const { error } = await db.from("lead_google_meetings").insert({
      lead_id: prep.leadId, lead_product_assignment_id: prep.assignmentId, google_event_id: meeting.eventId, host_user_id: u.userId, topic, description,
      start_time: startIso, duration_minutes: duration, meet_url: meeting.meetUrl, calendar_url: meeting.calendarUrl,
    });
    if (error) throw new Error("The Meet was created in Google but could not be saved on the lead.");
    await db.from("lead_activities").insert({
      lead_id: prep.leadId, lead_product_assignment_id: prep.assignmentId, activity_type: "google_meet_scheduled",
      note: `Google Meet scheduled: ${topic}. The lead has no email, so the link is sent on WhatsApp.`,
      metadata: { google_event_id: meeting.eventId, meet_url: meeting.meetUrl, start_time: startIso, duration_minutes: duration, source: "lms_meet" }, created_by: u.userId,
    });
    // "Meeting Scheduled" on the lead, through the CRM's own resolution action (as the lead window does).
    try {
      const { data: maps } = await db.from("lead_product_resolutions").select("resolution:lead_resolutions(id, name, is_active)").eq("product_id", s((asg as Raw | null)?.product_id)).eq("is_active", true);
      const res = ((maps ?? []) as Raw[]).map((x) => (Array.isArray(x.resolution) ? x.resolution[0] : x.resolution) as Raw | null).filter((x): x is Raw => !!x?.is_active);
      const norm = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const target = res.find((x) => norm(s(x.name)) === "meeting scheduled") ?? res.find((x) => norm(s(x.name)) === "scheduled");
      if (target) await updateLeadResolutionInline(fd({ leadId: prep.leadId, assignmentId: prep.assignmentId, resolutionId: s(target.id), followUpAt: startIso, followUpNote: `Google Meet: ${topic}`, conversionAmount: "" }), verifiedMobileUser(actor) as Parameters<typeof updateLeadResolutionInline>[1]);
    } catch { /* the Meet is made; the resolution can be set by hand */ }
    meetUrl = meeting.meetUrl;
    notice = meeting.autoRecordingAccepted ? "Google Meet created. It will record automatically." : "Google Meet created. Google did not confirm auto-recording — your Workspace plan may not support it.";
  }

  // The LMS row, linked to the follow-up.
  const { data: gm } = await db.from("lead_google_meetings").select("id, lead_id").eq("lead_id", prep.leadId).eq("meet_url", meetUrl).order("created_at", { ascending: false }).limit(1);
  const meetRow = ((gm ?? []) as Raw[])[0];
  const when = raw?.when === "schedule" ? istWhen(istToIso(startLocal)) : null;
  const text = String(raw?.message ?? "").trim()
    ? inviteText(String(raw.message).replace(/https?:\/\/meet\.google\.com\/\S+|\{\{\s*meet_link\s*\}\}/gi, "{{meet_link}}"), { prospect: prep.prospect, owner: prep.sender, link: meetUrl, when })
    : inviteText(prep.templates.whatsapp, { prospect: prep.prospect, owner: prep.sender, link: meetUrl, when });
  if (meetRow) {
    const { error } = await db.from("lms_meets").upsert({ meeting_id: s(meetRow.id), lead_id: prep.leadId, followup_id: prep.followUpId, created_by: u.userId, invited, invite_message: text.slice(0, 2000) }, { onConflict: "meeting_id" });
    if (isMissingTable(error)) notice += ` (Run ${MEET_MIGRATION} so the transcript can be saved in the LMS.)`;
  }
  if (prep.followUpId) { try { await markStarted(u, prep.followUpId); } catch { /* not his item to start */ } }
  const subject = prep.templates.email?.subject ? inviteText(prep.templates.email.subject, { prospect: prep.prospect, owner: prep.sender, link: meetUrl, when }).split("\n")[0] : `Video call with ${prep.sender.split(" ")[0] || "Altus"}`;
  return { meetUrl, startTime: istToIso(startLocal), message: text, phone: prep.phone, email: prep.email, subject, text, notice };
}
