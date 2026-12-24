import "server-only";
// LMS dashboards (phase 8): A10 Ambassador dashboard, M1 Team learning, M2 Demo analytics, Z8 LMS overview.
// Read only — nothing here writes. Every number is built from the same sources and scope rules as the
// screens it summarises: the learning tracker (tracker.ts, "Staff learning columns"), demo follow-ups
// (followups.ts, "Demo leads") and demo sends (sharing.ts, "Sent counters, recipients"), so a dashboard
// never shows a person more than the underlying list would.
import { fmtLen } from "./content-types";
import { profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { LmsError, levelOf, type LmsUser } from "./guard";
import { loadMyPath } from "./learning";
import { followUpRowsSince } from "./followups";
import { SalesNotReady } from "./followup-open";
import { ambassadorsIn, loadTracker } from "./tracker";
import { chunks, leadInfo, loadShares, prospectKey, readFeedback, readShareVideos, readShares, scopeOf, SharingNotReady } from "./sharing";
import { leadState, type LeadState } from "./sharing-types";
import { summarize, type FollowUpRow, type TrackerView } from "./sales-types";
import {
  pathWithin, pct, periodStart, stageOf, withinHours,
  type AmbDashboard, type AnalyticsView, type AnLink, type Escalation, type HealthItem, type LeaderRow, type LearnStage, type NeedItem,
  type Overview, type Period, type SeRow, type TeamAmbassador, type TeamLearning, type TrainedRow,
} from "./dashboard-types";

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const monthStart = () => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date())}-01T00:00:00+05:30`).toISOString();
const dayMonth = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }).format(new Date(iso));
const first = (name: string) => name.trim().split(/\s+/)[0] || name;
const avg = (list: number[]) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null);
const isMeeting = (st: LeadState) => st === "meeting" || st === "won";

/** Rows of a table that may not exist yet (its phase's SQL not run): nothing instead of an error. */
async function rowsOf(run: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<Raw[]> {
  const { data, error } = await run();
  if (error) { if (isMissingTable(error)) return []; throw new Error("Dashboard data could not be read."); }
  return (data ?? []) as Raw[];
}
async function phones(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of chunks([...new Set(ids.filter(Boolean))])) {
    const { data } = await lmsDb().from("profiles").select("id, phone").in("id", c);
    ((data ?? []) as Raw[]).forEach((p) => out.set(s(p.id), s(p.phone)));
  }
  return out;
}
async function rmOf(ambassadorIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of chunks(ambassadorIds)) {
    const { data } = await lmsDb().from("ambassador_relationship_managers").select("ambassador_id, crm_user_id").in("ambassador_id", c);
    ((data ?? []) as Raw[]).forEach((r) => out.set(s(r.ambassador_id), s(r.crm_user_id)));
  }
  return out;
}
/** Google Meets held in the period (ended by now): per host, and how many have a saved transcript or minutes. */
async function meetStats(since: string, now: number) {
  const meets = (await rowsOf(() => lmsDb().from("lead_google_meetings").select("id, host_user_id, start_time, duration_minutes").gte("start_time", since).lte("start_time", new Date(now).toISOString()).limit(5000)))
    .filter((m) => new Date(s(m.start_time)).getTime() + Number(m.duration_minutes ?? 0) * 60_000 <= now);
  const byHost = new Map<string, number>();
  meets.forEach((m) => byHost.set(s(m.host_user_id), (byHost.get(s(m.host_user_id)) ?? 0) + 1));
  let saved = 0;
  for (const c of chunks(meets.map((m) => s(m.id)))) saved += (await rowsOf(() => lmsDb().from("lms_meets").select("id").in("meeting_id", c).in("transcript_status", ["saved", "manual"]))).length;
  return { total: meets.length, byHost, saved };
}
/** Follow-ups in the caller's "Demo leads" scope, or none when he has no such access or phase 6 is not set up. */
async function followUps(u: LmsUser, since: string): Promise<FollowUpRow[]> {
  try { return await followUpRowsSince(u, since); }
  catch (e) { if (e instanceof SalesNotReady || (e instanceof LmsError && e.status === 403)) return []; throw e; }
}
const leadStateOf = (l: { resolution: string | null; closed: boolean; dnd: boolean } | undefined): LeadState => (l ? (l.dnd ? "lost" : leadState(l.resolution, l.closed)) : "new");

/* ======================================================================================================
 * A10 · Ambassador dashboard
 * ==================================================================================================== */
export async function loadAmbDashboard(u: LmsUser): Promise<AmbDashboard> {
  if (u.role !== "ambassador") throw new LmsError("The Ambassador dashboard is for Ambassadors.", 403);
  const db = lmsDb();
  const rules = u.settings.rules;
  const [path, shareView, rmRow] = await Promise.all([
    loadMyPath(u.userId, u.displayName, rules),
    loadShares(u).catch((e) => { if (e instanceof SharingNotReady || (e instanceof LmsError && e.status === 403)) return null; throw e; }),
    db.from("ambassador_relationship_managers").select("crm_user_id").eq("ambassador_id", u.userId).maybeSingle(),
  ]);

  // His Sales Executive, with a number to call.
  const rmId = s((rmRow.data as Raw | null)?.crm_user_id);
  let rm: AmbDashboard["rm"] = null;
  if (rmId) {
    const [names, ph] = await Promise.all([profileNames([rmId]), phones([rmId])]);
    rm = { name: names.get(rmId) ?? "Your Sales Executive", phone: ph.get(rmId) ?? "" };
  }

  // Learning.
  const videos = path.videos;
  const watched = videos.filter((v) => !!v.watchedAt).length;
  const cur = videos.find((v) => v.state === "in_progress") ?? null;
  const nxt = videos.find((v) => v.state === "up_next" && v.id !== cur?.id) ?? null;
  const learning: AmbDashboard["learning"] = {
    watched, total: videos.length, pct: videos.length ? Math.round((watched / videos.length) * 100) : 0,
    current: cur ? { id: cur.id, sr: cur.sr, title: cur.title, pct: cur.pct, idealDate: cur.idealDate } : null,
    next: nxt ? { id: nxt.id, sr: nxt.sr, title: nxt.title } : null,
  };

  // Sends: this month's counts, his leads and their stage, most opened videos.
  const tiles = { sentMonth: 0, prospectsMonth: 0, leads: 0, inProgress: 0, meetings: 0, won: 0 };
  const topVideos: AmbDashboard["topVideos"] = [];
  if (shareView) {
    const raw = await readShares(await scopeOf(u, "own"), "id, lead_id, phone_key, created_at");
    const byId = new Map(raw.map((r) => [s(r.id), r]));
    const links = await readShareVideos([...byId.keys()]);
    const since = monthStart(); const month = new Set<string>();
    const per = new Map<string, { code: string; title: string; sent: number; opened: number; watch: number[] }>();
    for (const v of links) {
      const sh = byId.get(s(v.share_id)); if (!sh) continue;
      if (s(sh.created_at) >= since) { tiles.sentMonth++; month.add(prospectKey(sh)); }
      const k = s(v.demo_video_id);
      const p = per.get(k) ?? { code: s(v.video_code), title: s(v.video_title), sent: 0, opened: 0, watch: [] };
      p.sent++; if (v.opened_at) { p.opened++; p.watch.push(n(v.watch_pct)); }
      per.set(k, p);
    }
    tiles.prospectsMonth = month.size;
    for (const r of shareView.rows) {
      tiles.leads++;
      if (r.state === "won") tiles.won++;
      else if (r.state === "meeting") tiles.meetings++;
      else if (r.state !== "lost") tiles.inProgress++;
    }
    topVideos.push(...[...per.values()].sort((a, b) => b.opened - a.opened || b.sent - a.sent || a.code.localeCompare(b.code)).slice(0, 5)
      .map((p) => ({ code: p.code, title: p.title, sent: p.sent, opened: p.opened, avgWatch: avg(p.watch) })));
  }

  // Needs you: call requests, unopened links he can nudge, a reminder or the next video, new demo videos.
  const needs: NeedItem[] = [];
  if (shareView) {
    const recent = Date.now() - 30 * DAY;
    for (const r of shareView.rows) {
      if (r.feedback?.call && (r.state === "new" || r.state === "progress") && new Date(r.lastSentAt).getTime() >= recent)
        needs.push({ kind: "call", title: `${r.prospect || "A prospect"} asked for a call`, sub: rm ? `${first(rm.name)} will call ${first(r.prospect) || "him"}` : "Your Sales Executive will call", at: r.lastSentAt, ref: r.prospect });
    }
    for (const r of shareView.rows.filter((x) => x.canNudge))
      needs.push({ kind: "nudge", title: `${r.prospect || "A prospect"} has not opened your links`, sub: `Sent ${dayMonth(r.lastSentAt)} · Nudge him`, at: r.lastSentAt, ref: r.prospect });
  }
  if (path.reminder) needs.push({ kind: "reminder", title: `Reminder from ${path.reminder.from}`, sub: "Open My learning to see the videos", at: path.reminder.at });
  const faqDue = videos.find((v) => v.state === "faq" && v.faqOpen);
  if (faqDue) needs.push({ kind: "learning", title: `Answer the FAQ for video ${faqDue.sr}`, sub: faqDue.title, at: null, ref: `faq:${faqDue.id}` });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const due = cur ?? nxt;
  if (!path.reminder && due && due.id !== faqDue?.id && videos.find((v) => v.id === due.id)!.idealDate <= today)
    needs.push({ kind: "learning", title: `Time for video ${due.sr}: ${due.title}`, sub: "Next on your learning path", at: null, ref: `play:${due.id}` });
  const fresh = await rowsOf(() => db.from("lms_demo_videos").select("id, code, title, created_at, created_by, send_scope, send_user_ids").eq("status", "active").gte("created_at", new Date(Date.now() - 7 * DAY).toISOString()).order("created_at", { ascending: false }));
  const mine = fresh.filter((v) => ["everyone", "ambassadors"].includes(s(v.send_scope)) || (s(v.send_scope) === "selected" && Array.isArray(v.send_user_ids) && (v.send_user_ids as unknown[]).map(s).includes(u.userId)));
  const by = await profileNames(mine.map((v) => s(v.created_by)));
  for (const v of mine) needs.push({ kind: "new_video", title: `New demo video: ${s(v.code)} ${s(v.title)}`, sub: `Added by ${by.get(s(v.created_by)) ?? "Admin"} on ${dayMonth(s(v.created_at))}`, at: s(v.created_at) });

  return {
    firstName: path.firstName, joinedAt: path.joinedAt, rm, learning, tiles, needs: needs.slice(0, 10), topVideos,
    leaderboard: rules.showLeaderboard ? await leaderboard(u.userId) : null, nudgeHours: rules.notOpenedNudgeHours,
  };
}

/** This month's leaderboard: ranked by meetings, then by leads that gave feedback — never by raw sends. */
async function leaderboard(me: string): Promise<LeaderRow[]> {
  const db = lmsDb();
  const ambs = await ambassadorsIn(null);
  if (!ambs.length) return [];
  const since = monthStart();
  const shares: Raw[] = [];
  for (const c of chunks(ambs)) shares.push(...(await rowsOf(() => db.from("lms_demo_shares").select("id, sender_id, lead_id, phone_key").in("sender_id", c).gte("created_at", since))));
  const links = shares.length ? await readShareVideos(shares.map((r) => s(r.id))) : [];
  const [fb, leads] = await Promise.all([readFeedback(links.map((v) => s(v.id))), leadInfo(shares.map((r) => s(r.lead_id)))]);
  const shareOf = new Map(shares.map((r) => [s(r.id), r]));
  const fbLeads = new Map<string, Set<string>>(); const meetLeads = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { const x = m.get(k) ?? new Set<string>(); x.add(v); m.set(k, x); };
  for (const v of links) {
    const sh = shareOf.get(s(v.share_id)); if (!sh) continue;
    if (fb.has(s(v.id))) add(fbLeads, s(sh.sender_id), prospectKey(sh));
  }
  for (const sh of shares) if (sh.lead_id && isMeeting(leadStateOf(leads.get(s(sh.lead_id))))) add(meetLeads, s(sh.sender_id), s(sh.lead_id));
  const ids = [...new Set([...fbLeads.keys(), ...meetLeads.keys(), ...(ambs.includes(me) ? [me] : [])])];
  const names = await profileNames(ids);
  const ranked = ids.map((id) => ({ id, name: names.get(id) ?? "Ambassador", leads: fbLeads.get(id)?.size ?? 0, meetings: meetLeads.get(id)?.size ?? 0, me: id === me }))
    .sort((a, b) => b.meetings - a.meetings || b.leads - a.leads || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, rank: i + 1 }));
  const top = ranked.slice(0, 10);
  const you = ranked.find((r) => r.me);
  return you && !top.includes(you) ? [...top, you] : top;
}

/* ======================================================================================================
 * M1 · Team learning and follow-up
 * ==================================================================================================== */
export async function loadTeamLearning(u: LmsUser, period: Period): Promise<TeamLearning> {
  const level = levelOf(u, "staff_columns");
  if (u.role === "ambassador" || !["team", "full"].includes(level)) throw new LmsError("Team learning is open to Sales Managers and Admin.", 403);
  const rules = u.settings.rules;
  const since = periodStart(period); const now = Date.now();
  const tracker = await loadTracker(u);
  const fus = await followUps(u, since);
  const ambIds = tracker.ambassadors.map((a) => a.id);
  const rm = await rmOf(ambIds);
  const rowsBy = groupRows(tracker);

  const ambassadors: TeamAmbassador[] = tracker.ambassadors.map((a) => {
    const rows = rowsBy.get(a.id) ?? []; const sm = summarize(a, rows);
    return { id: a.id, name: a.name, rmId: rm.get(a.id) ?? null, stage: stageOf(rows), watched: sm.watched, total: sm.total, progress: sm.progress, faqAvg: sm.faqAvg, delayed: sm.delayed, maxDelay: pendingDelay(rows) };
  });
  const stages = countStages(ambassadors.map((a) => a.stage));
  const scores = tracker.rows.map((r) => r.bestScore).filter((x): x is number => x != null);
  const demo = fus.filter((r) => r.kind === "demo" && r.createdAt >= since);

  // Escalations: follow-ups not started in time, learning delayed past the rule, FAQ coaching alerts.
  const [alerts, reminders] = await Promise.all([
    alertsFor(ambIds),
    remindersFor(ambIds, since),
  ]);
  const ambName = new Map(tracker.ambassadors.map((a) => [a.id, a.name]));
  const sr = new Map(tracker.videos.map((v) => [v.id, v.sr]));
  const esc: Escalation[] = [];
  for (const r of fus) if (r.escalated && r.kind !== "coaching") esc.push({ kind: "followup", title: `Follow up · ${r.prospect || "prospect"}${r.ambassadorName ? ` (demo from ${first(r.ambassadorName)})` : ""}`, ownerId: r.ownerId, ownerName: r.ownerName, ownerPhone: "", ambassadorId: r.ambassadorId, ageHours: (now - new Date(r.createdAt).getTime()) / HOUR });
  for (const a of ambassadors) if (a.maxDelay > rules.escalateDays) esc.push({ kind: "learning", title: `Learning · ${a.name} · ${a.maxDelay} days late`, ownerId: a.rmId, ownerName: null, ownerPhone: "", ambassadorId: a.id, ageHours: a.maxDelay * 24 });
  for (const al of alerts) {
    if (!ambName.has(s(al.ambassador_id))) continue;
    const no = sr.get(s(al.video_id));
    esc.push({ kind: "faq", title: `Low FAQ · ${ambName.get(s(al.ambassador_id))}${no ? ` · video ${no}` : ""}`, ownerId: rm.get(s(al.ambassador_id)) ?? null, ownerName: null, ownerPhone: "", ambassadorId: s(al.ambassador_id), ageHours: (now - new Date(s(al.created_at)).getTime()) / HOUR });
  }
  const ownerIds = [...new Set([...esc.map((e) => e.ownerId), ...rm.values(), ...demo.map((r) => r.ownerId)].filter((x): x is string => !!x))];
  const [names, ph] = await Promise.all([profileNames(ownerIds), phones(ownerIds)]);
  esc.forEach((e) => { if (e.ownerId) { e.ownerName = e.ownerName ?? names.get(e.ownerId) ?? "CRM user"; e.ownerPhone = ph.get(e.ownerId) ?? ""; } });
  esc.sort((a, b) => b.ageHours - a.ageHours);

  // One row per Sales Executive: his Ambassadors' learning and his demo follow-ups.
  const ms = await meetStats(since, now);
  const ses: SeRow[] = ownerIds.filter((id) => [...rm.values()].includes(id) || demo.some((r) => r.ownerId === id)).map((id) => {
    const mineA = ambassadors.filter((a) => a.rmId === id); const setA = new Set(mineA.map((a) => a.id));
    const mineF = demo.filter((r) => r.ownerId === id);
    const meetings = mineF.filter((r) => isMeeting(leadState(r.resolution))).length;
    return {
      id, name: names.get(id) ?? "CRM user", phone: ph.get(id) ?? "", ambassadors: mineA.length, onTime: mineA.filter((a) => a.delayed === 0).length,
      avgFaq: avg(tracker.rows.filter((r) => setA.has(r.ambassadorId) && r.bestScore != null).map((r) => r.bestScore!)),
      reminders: reminders.filter((r) => setA.has(s(r.ambassador_id))).length,
      demoLeads: mineF.length, within: withinHours(mineF, rules.followUpEscalationHours, now).pct,
      meetingPct: pct(meetings, mineF.length), meetings, won: mineF.filter((r) => leadState(r.resolution) === "won").length, gmeets: ms.byHost.get(id) ?? 0,
    };
  }).sort((a, b) => b.ambassadors - a.ambassadors || b.demoLeads - a.demoLeads || a.name.localeCompare(b.name));

  return {
    scope: level, ambassadorCount: ambassadors.length, seCount: ses.length,
    tiles: {
      path: pathWithin(tracker.ambassadors.map((a) => ({ joinedAt: a.joinedAt, rows: rowsBy.get(a.id) ?? [] })), rules.pathDays, tracker.today), pathDays: rules.pathDays, pathTarget: rules.pathTargetPct,
      delayed: stages.delayed, escalatedLearning: ambassadors.filter((a) => a.maxDelay > rules.escalateDays).length, escalateDays: rules.escalateDays,
      avgFaq: avg(scores), faqPass: rules.faqPassPct,
      within: withinHours(demo, rules.followUpEscalationHours, now), followUpHours: rules.followUpEscalationHours, followUpTarget: rules.followUpTargetPct,
      escalations: esc.length, oldestHours: esc.length ? esc[0].ageHours : null,
    },
    ses, escalations: esc, ambassadors, stages,
  };
}

function groupRows(t: TrackerView) {
  const out = new Map<string, TrackerView["rows"]>();
  t.rows.forEach((r) => out.set(r.ambassadorId, [...(out.get(r.ambassadorId) ?? []), r]));
  return out;
}
/** Longest delay among the videos he still has to watch (watched-late videos are no longer an escalation). */
const pendingDelay = (rows: TrackerView["rows"]) => Math.max(0, ...rows.filter((r) => !r.watchedOn).map((r) => r.delay));
function countStages(list: LearnStage[]): Record<LearnStage, number> {
  const out: Record<LearnStage, number> = { not_started: 0, in_progress: 0, delayed: 0, complete: 0 };
  list.forEach((x) => out[x]++);
  return out;
}
async function alertsFor(ambIds: string[]) {
  const out: Raw[] = [];
  for (const c of chunks(ambIds)) out.push(...(await rowsOf(() => lmsDb().from("lms_coaching_alerts").select("ambassador_id, video_id, created_at").in("ambassador_id", c).eq("status", "open"))));
  return out;
}
async function remindersFor(ambIds: string[], since: string) {
  const out: Raw[] = [];
  for (const c of chunks(ambIds)) out.push(...(await rowsOf(() => lmsDb().from("lms_learning_reminders").select("ambassador_id, video_ids, created_at").in("ambassador_id", c).gte("created_at", since))));
  return out;
}

/* ======================================================================================================
 * M2 · Demo video analytics
 * ==================================================================================================== */
export async function loadAnalytics(u: LmsUser, period: Period): Promise<AnalyticsView> {
  const level = levelOf(u, "sent_counters");
  if (u.role === "ambassador" || !["own_team", "team", "full"].includes(level)) throw new LmsError("Demo analytics is open to Sales Executives, Managers and Admin.", 403);
  const since = periodStart(period);
  const db = lmsDb();
  const shares = (await readShares(await scopeOf(u, level), "id, sender_id, sender_role, lead_id, phone_key, prospect_name, company, created_at")).filter((r) => s(r.created_at) >= since);
  const shareOf = new Map(shares.map((r) => [s(r.id), r]));
  const links = await readShareVideos([...shareOf.keys()]);
  const [fb, leads, names, vids] = await Promise.all([
    readFeedback(links.map((v) => s(v.id))), leadInfo(shares.map((r) => s(r.lead_id))), profileNames(shares.map((r) => s(r.sender_id))),
    rowsOf(() => db.from("lms_demo_videos").select("id, code, title").order("code_no")),
  ]);
  const out: AnLink[] = [];
  for (const v of links) {
    const sh = shareOf.get(s(v.share_id)); if (!sh) continue;
    const l = sh.lead_id ? leads.get(s(sh.lead_id)) : undefined; const f = fb.get(s(v.id));
    out.push({
      id: s(v.id), shareId: s(sh.id), sentAt: s(sh.created_at), senderId: s(sh.sender_id), senderName: sh.sender_id ? names.get(s(sh.sender_id)) ?? "CRM user" : "Removed user",
      senderIsAmbassador: s(sh.sender_role) === "ambassador", prospectKey: prospectKey(sh), prospect: s(sh.prospect_name), company: s(sh.company),
      leadId: sh.lead_id ? s(sh.lead_id) : null, videoId: s(v.demo_video_id), code: s(v.video_code), title: s(v.video_title),
      opened: !!v.opened_at, watchPct: Math.round(Math.min(100, n(v.watch_pct))), temperature: f?.temperature ?? null, feedback: !!f, call: !!f?.call,
      state: leadStateOf(l), stage: l?.stage ?? null,
    });
  }
  // Won value: the conversion amount saved on the lead's product work in the Sales CRM.
  const won = [...new Set(out.filter((l) => l.state === "won" && l.leadId).map((l) => l.leadId!))];
  const wonValue: Record<string, number> = {};
  for (const c of chunks(won)) {
    for (const a of await rowsOf(() => db.from("lead_product_assignments").select("lead_id, conversion_amount").in("lead_id", c))) {
      const amt = n(a.conversion_amount); if (amt > 0) wonValue[s(a.lead_id)] = (wonValue[s(a.lead_id)] ?? 0) + amt;
    }
  }
  return { scope: level, period, links: out, videos: vids.map((v) => ({ id: s(v.id), code: s(v.code), title: s(v.title) })), wonValue };
}

/* ======================================================================================================
 * Z8 · LMS overview (owner dashboard)
 * ==================================================================================================== */
export async function loadOverview(u: LmsUser, period: Period): Promise<Overview> {
  if (u.role !== "admin") throw new LmsError("The LMS overview is for Admin.", 403);
  const db = lmsDb();
  const rules = u.settings.rules;
  const since = periodStart(period); const now = Date.now();
  const tracker = await loadTracker(u);
  const rowsBy = groupRows(tracker);
  const ambIds = tracker.ambassadors.map((a) => a.id);
  const stageBy = new Map(tracker.ambassadors.map((a) => [a.id, stageOf(rowsBy.get(a.id) ?? [])]));
  const stages = countStages([...stageBy.values()]);
  const sums = tracker.ambassadors.map((a) => summarize(a, rowsBy.get(a.id) ?? []));

  // Sends in the period (everyone's), their links, feedback and lead states.
  const shares = (await readShares(null, "id, sender_id, lead_id, phone_key, created_at")).filter((r) => s(r.created_at) >= since);
  const shareOf = new Map(shares.map((r) => [s(r.id), r]));
  const links = await readShareVideos([...shareOf.keys()]);
  const [fb, leads, fus] = await Promise.all([readFeedback(links.map((v) => s(v.id))), leadInfo(shares.map((r) => s(r.lead_id))), followUps(u, since)]);
  const prospects = new Set(shares.map(prospectKey));
  const openedP = new Set(links.filter((v) => v.opened_at && shareOf.has(s(v.share_id))).map((v) => prospectKey(shareOf.get(s(v.share_id))!)));
  const wonP = new Set(shares.filter((r) => r.lead_id && leadStateOf(leads.get(s(r.lead_id))) === "won").map(prospectKey));
  const demo = fus.filter((r) => r.kind === "demo" && r.createdAt >= since);
  const open = fus.filter((r) => r.status === "open" && (r.kind === "demo" || r.kind === "retry"));
  const ms = await meetStats(since, now);

  // Reminders sent in the period, and how many led to a listed video being watched within 2 days.
  const reminders = await remindersFor(ambIds, since);
  const prog: Raw[] = [];
  for (const c of chunks(ambIds)) prog.push(...(await rowsOf(() => db.from("lms_learning_progress").select("user_id, video_id, watched_at, furthest_sec, last_heartbeat_at").in("user_id", c))));
  const watchedAt = new Map(prog.filter((p) => p.watched_at).map((p) => [`${s(p.user_id)}|${s(p.video_id)}`, new Date(s(p.watched_at)).getTime()]));
  const led = reminders.filter((r) => {
    const at = new Date(s(r.created_at)).getTime();
    return (Array.isArray(r.video_ids) ? (r.video_ids as unknown[]).map(s) : []).some((vid) => { const w = watchedAt.get(`${s(r.ambassador_id)}|${vid}`); return w != null && w >= at && w - at <= 2 * DAY; });
  }).length;

  // Counts from tables of earlier phases; a table that is not there yet counts as 0.
  const count = async (table: string, col: string, status?: string) => {
    const base = db.from(table).select("id", { count: "exact", head: true }).gte(col, since);
    const { count: c, error } = await (status ? base.eq("status", status) : base);
    return error ? 0 : c ?? 0;
  };
  const [blocked, optOuts, nurtureSent, nurtureFailed] = await Promise.all([
    count("lms_demo_share_blocks", "created_at"), count("lms_demo_optouts", "created_at"),
    count("lms_nurture_emails", "sent_at", "sent"), count("lms_nurture_emails", "sent_at", "failed"),
  ]);

  // Trained vs untrained: leads, meetings and wins of each learning group's sends in the period.
  const groupOf = (id: string): TrainedRow["group"] => { const st = stageBy.get(id); return st === "complete" ? "complete" : st === "not_started" ? "not_started" : "in_progress"; };
  const trained: TrainedRow[] = ([["complete", "Path complete"], ["in_progress", "In progress"], ["not_started", "Not started"]] as const).map(([g, label]) => {
    const members = ambIds.filter((id) => groupOf(id) === g); const set = new Set(members);
    const leadIds = [...new Set(shares.filter((r) => set.has(s(r.sender_id)) && r.lead_id).map((r) => s(r.lead_id)))];
    const states = leadIds.map((id) => leadStateOf(leads.get(id)));
    return {
      group: g, label, ambassadors: members.length, leadsEach: members.length ? Math.round((leadIds.length / members.length) * 10) / 10 : null,
      meetingRate: pct(states.filter(isMeeting).length, leadIds.length), won: states.filter((x) => x === "won").length,
    };
  });

  return {
    period,
    tiles: {
      ambassadors: ambIds.length, joined: tracker.ambassadors.filter((a) => a.joinedAt >= since).length,
      path: pathWithin(tracker.ambassadors.map((a) => ({ joinedAt: a.joinedAt, rows: rowsBy.get(a.id) ?? [] })), rules.pathDays, tracker.today), pathDays: rules.pathDays, pathTarget: rules.pathTargetPct,
      avgFaq: avg(tracker.rows.map((r) => r.bestScore).filter((x): x is number => x != null)), belowPass: sums.filter((x) => x.faqAvg != null && x.faqAvg < rules.faqPassPct).length,
      shareToLead: pct(shares.filter((r) => r.lead_id).length, shares.length),
      within: withinHours(demo, rules.followUpEscalationHours, now), followUpHours: rules.followUpEscalationHours, followUpTarget: rules.followUpTargetPct,
      demoToWon: { pct: pct(wonP.size, prospects.size), won: wonP.size, prospects: prospects.size },
    },
    learning: {
      stages, reminders: reminders.length, remindersWatched: pct(led, reminders.length),
      escalated: tracker.ambassadors.filter((a) => pendingDelay(rowsBy.get(a.id) ?? []) > rules.escalateDays).length, escalateDays: rules.escalateDays,
    },
    demos: {
      sent: links.length, prospects: prospects.size, openedPct: pct(openedP.size, prospects.size),
      feedback: links.filter((v) => fb.has(s(v.id))).length, calls: links.filter((v) => fb.get(s(v.id))?.call).length, blocked,
    },
    followUp: { open: open.length, overdue: open.filter((r) => r.overdue).length, nurtureSent, nurtureFailed, optOuts, meets: ms.total, transcripts: ms.saved },
    health: await contentHealth(tracker, prog, new Set(ambIds)),
    trained,
  };
}

/** Where learning videos lose people, FAQ questions most often answered wrong, demo videos never sent,
 * and nurture videos whose emails failed. At most three of each, worst first. */
async function contentHealth(tracker: TrackerView, prog: Raw[], ambs: Set<string>): Promise<HealthItem[]> {
  const db = lmsDb();
  const out: HealthItem[] = [];
  const video = new Map(tracker.videos.map((v) => [v.id, v]));
  const dayAgo = Date.now() - DAY;

  // Drop-off: started, not watched, nothing saved for a day — and the typical second they stopped at.
  const started = new Map<string, number>(); const stopped = new Map<string, number[]>();
  for (const p of prog) {
    const vid = s(p.video_id);
    if (!ambs.has(s(p.user_id)) || !video.has(vid) || !(n(p.furthest_sec) > 0)) continue;
    started.set(vid, (started.get(vid) ?? 0) + 1);
    if (!p.watched_at && new Date(s(p.last_heartbeat_at)).getTime() < dayAgo) stopped.set(vid, [...(stopped.get(vid) ?? []), n(p.furthest_sec)]);
  }
  [...stopped.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3).forEach(([vid, secs]) => {
    const v = video.get(vid)!; const sorted = [...secs].sort((a, b) => a - b);
    out.push({ kind: "dropoff", item: `Video ${v.sr} · ${v.title}`, signal: `${pct(secs.length, started.get(vid) ?? secs.length)}% stopped part-way, most at ${fmtLen(Math.round(sorted[Math.floor(sorted.length / 2)]))}`, action: "Review", page: "learning" });
  });

  // FAQ questions answered wrong most often (at least 3 answers).
  const atts = await rowsOf(() => db.from("lms_faq_attempts").select("video_id, answers"));
  const q = new Map<string, { vid: string; question: string; total: number; wrong: number }>();
  for (const a of atts) {
    const vid = s(a.video_id); if (!video.has(vid)) continue;
    for (const x of Array.isArray(a.answers) ? (a.answers as Raw[]) : []) {
      const k = `${vid}|${s(x.question)}`; const e = q.get(k) ?? { vid, question: s(x.question), total: 0, wrong: 0 };
      e.total++; if (!x.right) e.wrong++; q.set(k, e);
    }
  }
  [...q.values()].filter((e) => e.total >= 3 && e.wrong > 0).sort((a, b) => b.wrong / b.total - a.wrong / a.total || b.total - a.total).slice(0, 3).forEach((e) => {
    const text = e.question.length > 60 ? `${e.question.slice(0, 57)}…` : e.question;
    out.push({ kind: "faq", item: `FAQ · video ${video.get(e.vid)!.sr} · ${text}`, signal: `${pct(e.wrong, e.total)}% answer wrong (${e.total} answers)`, action: "Rewrite", page: "learning" });
  });

  // Active demo videos nobody has sent yet.
  const demos = await rowsOf(() => db.from("lms_demo_videos").select("id, code, title, created_at").eq("status", "active").order("code_no"));
  const never: Raw[] = [];
  for (const v of demos) {
    const { count, error } = await db.from("lms_demo_share_videos").select("id", { count: "exact", head: true }).eq("demo_video_id", s(v.id));
    if (!error && !count) never.push(v);
  }
  never.slice(0, 3).forEach((v) => out.push({ kind: "never_sent", item: `${s(v.code)} · ${s(v.title)}`, signal: `Never sent · added ${dayMonth(s(v.created_at))}`, action: "Promote", page: "demo-manager" }));

  // Nurture videos with failed "new video" emails.
  const failed = await rowsOf(() => db.from("lms_nurture_emails").select("step_id").eq("status", "failed"));
  const per = new Map<string, number>(); failed.forEach((f) => per.set(s(f.step_id), (per.get(s(f.step_id)) ?? 0) + 1));
  const worst = [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (worst.length) {
    const steps = await rowsOf(() => db.from("lms_nurture_steps").select("id, title").in("id", worst.map(([id]) => id)));
    const title = new Map(steps.map((x) => [s(x.id), s(x.title)]));
    worst.forEach(([id, k]) => out.push({ kind: "nurture", item: `Nurture video · ${title.get(id) ?? "Removed video"}`, signal: `${k} email${k === 1 ? "" : "s"} failed to send`, action: "Check", page: "nurture" }));
  }
  return out;
}
