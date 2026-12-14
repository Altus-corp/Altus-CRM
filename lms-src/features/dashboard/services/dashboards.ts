import "server-only";
import { sql } from "kysely";
import type { Role } from "@lms/features/authorization/domain/permissions";
import type { Actor } from "@lms/lib/server/auth";
import { hasRole } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { getSettings } from "@lms/lib/server/settings";
import { addDays, dateKey, type DateKey } from "@lms/lib/shared/dates";
import { NotFoundError } from "@lms/lib/shared/errors";
import { periodBounds, resolvePeriod } from "@lms/features/analytics/domain/period";
import { delayedOn, dropOffs } from "@lms/features/analytics/services/rollup";
import { ambassadorScope, seScope } from "@lms/features/analytics/services/scope";
import {
  ambassadorLearning,
  learningSummary,
  type LearningStage,
} from "@lms/features/analytics/services/learning";

export type { LearningStage };

/**
 * Dashboards A10 / R1 / M1 / Z8. Every number is defined in 08 (metrics catalogue).
 *
 * Dashboards are aggregate read models: they run as the system role with an explicit
 * scope (the actor's own rows, the actor's Ambassadors, the Manager's teams, or all for
 * Admin) and return counts and names only, never other people's contact details.
 */

const n = (v: unknown) => Number(v ?? 0);
const pct = (num: number, den: number) => (den > 0 ? Math.floor((num / den) * 100) : null);

type Clock = { today: DateKey; tz: string };

async function clock(): Promise<Clock & { settings: Awaited<ReturnType<typeof getSettings>> }> {
  const settings = await getSettings();
  const tz = settings["org.timezone"];
  return { today: dateKey(new Date(), tz), tz, settings };
}

const monthStart = (tz: string) =>
  sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`;

/** Follow-up within 24 h (08 §4): demo follow-ups created this month that were started in time. */
async function followupWithin24h(
  tx: Tx,
  ownerIds: string[],
  tz: string,
  range?: { start: Date; end: Date },
) {
  if (ownerIds.length === 0) return { within: 0, total: 0, percent: null as number | null };
  const r = await sql<{ total: string; within: string }>`
    select count(*) as total,
           count(*) filter (where (t.started_at is not null and t.started_at <= t.created_at + interval '24 hours')
             or exists (select 1 from lms.call_logs c where c.lead_id = t.lead_id and c.user_id = t.owner_id
                        and c.at between t.created_at and t.created_at + interval '24 hours')) as within
    from lms.tasks t
    where t.kind = 'demo_followup' and t.owner_id = any(${ownerIds}::uuid[])
      and t.created_at >= ${range?.start ?? monthStart(tz)} and t.created_at < ${range?.end ?? sql`'infinity'::timestamptz`}
      and t.status <> 'cancelled'`.execute(tx);
  const total = n(r.rows[0]?.total);
  const within = n(r.rows[0]?.within);
  return { within, total, percent: pct(within, total) };
}

// ───────────────────────────── A10 · Ambassador ─────────────────────────────

export async function ambassadorDashboard(actor: Actor) {
  const { today, tz, settings } = await clock();
  return withSystem(async (tx) => {
    const profile = await sql<{
      joined_on: DateKey;
      se_name: string;
      se_mobile: string | null;
    }>`
      select p.joined_on, s.full_name as se_name, s.mobile_e164 as se_mobile
      from lms.ambassador_profiles p join lms.users s on s.id = p.sales_executive_id
      where p.user_id = ${actor.id}`.execute(tx);

    const k = await sql<{
      sent: string;
      sent_people: string;
      leads: string;
      leads_open: string;
      meetings: string;
      won: string;
    }>`
      select
        (select count(*) from lms.tracked_links l join lms.share_batches b on b.id = l.share_batch_id
          where b.sender_id = ${actor.id} and l.created_at >= ${monthStart(tz)}) as sent,
        (select count(distinct b.lead_id) from lms.share_batches b
          where b.sender_id = ${actor.id} and b.created_at >= ${monthStart(tz)}) as sent_people,
        (select count(*) from lms.leads where introducer_id = ${actor.id} and created_at >= ${monthStart(tz)}) as leads,
        (select count(*) from lms.leads l join lms.lead_stages s on s.id = l.stage_id
          where l.introducer_id = ${actor.id} and s.kind in ('open', 'meeting')) as leads_open,
        (select count(distinct m.lead_id) from lms.meetings m join lms.leads l on l.id = m.lead_id
          where l.introducer_id = ${actor.id} and m.status <> 'cancelled' and m.scheduled_for >= ${monthStart(tz)}) as meetings,
        (select count(*) from lms.leads where introducer_id = ${actor.id} and won_at >= ${monthStart(tz)}) as won`.execute(
      tx,
    );

    // "Needs you" (A10): unopened shares after N hours, call requests, new demo videos.
    const unopened = await sql<{ lead_name: string; video: string; sent_at: Date }>`
      select l.full_name as lead_name, d.title as video, t.created_at as sent_at
      from lms.tracked_links t
      join lms.share_batches b on b.id = t.share_batch_id
      join lms.leads l on l.id = t.lead_id
      join lms.demo_videos d on d.id = t.demo_video_id
      where b.sender_id = ${actor.id} and t.first_opened_at is null and t.revoked_at is null
        and t.expires_at > now()
        and t.created_at < now() - make_interval(hours => ${settings["shares.nudge_after_hours"]})
      order by t.created_at limit 5`.execute(tx);
    const calls = await sql<{ lead_name: string; at: Date }>`
      select l.full_name as lead_name, f.submitted_at as at
      from lms.feedback_responses f join lms.leads l on l.id = f.lead_id
      where l.introducer_id = ${actor.id} and f.requested_call and f.submitted_at > now() - interval '7 days'
      order by f.submitted_at desc limit 5`.execute(tx);
    const newDemos = await sql<{ id: string; title: string; code: string }>`
      select id, title, code from lms.demo_videos
      where status = 'active' and created_at > now() - interval '14 days'
      order by created_at desc limit 3`.execute(tx);

    const mostOpened = await sql<{
      title: string;
      code: string;
      sent: string;
      opened: string;
      avg_watch: string | null;
    }>`
      select d.title, d.code, count(*) as sent, count(*) filter (where t.first_opened_at is not null) as opened,
             avg(t.watch_percent) filter (where t.first_opened_at is not null) as avg_watch
      from lms.tracked_links t
      join lms.share_batches b on b.id = t.share_batch_id
      join lms.demo_videos d on d.id = t.demo_video_id
      where b.sender_id = ${actor.id}
      group by d.id, d.title, d.code
      order by opened desc, sent desc limit 3`.execute(tx);

    let leaderboard:
      | {
          rank: number;
          name: string;
          meetings: number;
          feedback: number;
          won: number;
          me: boolean;
        }[]
      | null = null;
    if (settings["dashboard.leaderboard_enabled"]) {
      const sameTeam = settings["dashboard.leaderboard_scope"] === "team";
      const lb = await sql<{
        id: string;
        name: string;
        meetings: string;
        feedback: string;
        won: string;
      }>`
        with peers as (
          select p.user_id from lms.ambassador_profiles p join lms.users u on u.id = p.user_id and u.status = 'active'
          where not ${sameTeam} or p.sales_executive_id in (
            select m2.user_id from lms.sales_team_members m1
            join lms.sales_team_members m2 on m2.team_id = m1.team_id
            join lms.ambassador_profiles me on me.sales_executive_id = m1.user_id
            where me.user_id = ${actor.id}
            union select sales_executive_id from lms.ambassador_profiles where user_id = ${actor.id})
        )
        select u.id, u.full_name as name,
          (select count(distinct m.lead_id) from lms.meetings m join lms.leads l on l.id = m.lead_id
            where l.introducer_id = u.id and m.status <> 'cancelled' and m.scheduled_for >= ${monthStart(tz)}) as meetings,
          (select count(distinct f.lead_id) from lms.feedback_responses f join lms.leads l on l.id = f.lead_id
            where l.introducer_id = u.id and f.submitted_at >= ${monthStart(tz)}) as feedback,
          (select count(*) from lms.leads l where l.introducer_id = u.id and l.won_at >= ${monthStart(tz)}) as won
        from peers join lms.users u on u.id = peers.user_id
        order by meetings desc, feedback desc, won desc, u.full_name
        limit 10`.execute(tx);
      leaderboard = lb.rows.map((r, i) => ({
        rank: i + 1,
        name: r.name,
        meetings: n(r.meetings),
        feedback: n(r.feedback),
        won: n(r.won),
        me: r.id === actor.id,
      }));
    }

    const p = profile.rows[0];
    const row = k.rows[0];
    return {
      today,
      joinedOn: p?.joined_on ?? null,
      salesExecutive: p ? { name: p.se_name, mobile: p.se_mobile } : null,
      kpis: {
        sent: n(row?.sent),
        sentPeople: n(row?.sent_people),
        leads: n(row?.leads),
        leadsOpen: n(row?.leads_open),
        meetings: n(row?.meetings),
        won: n(row?.won),
      },
      needsYou: {
        unopened: unopened.rows,
        calls: calls.rows,
        newDemos: newDemos.rows,
      },
      mostOpened: mostOpened.rows.map((r) => ({
        title: r.title,
        code: r.code,
        sent: n(r.sent),
        opened: n(r.opened),
        avgWatch: r.avg_watch === null ? null : Math.round(Number(r.avg_watch)),
      })),
      leaderboard,
      nudgeHours: settings["shares.nudge_after_hours"],
    };
  });
}

// ───────────────────────────── R1 · Sales Executive ─────────────────────────────

/**
 * These services read as the system role with an explicit scope, so each one also checks
 * the caller's role itself (defence in depth behind the route and page guards): 404, as 04 §2.
 */
function requireRole(actor: Actor, ...roles: Role[]) {
  if (!hasRole(actor, ...roles)) throw new NotFoundError();
}

export async function salesDashboard(actor: Actor) {
  requireRole(actor, "sales_executive");
  const { today, tz, settings } = await clock();
  return withSystem(async (tx) => {
    const ambIds = (
      await sql<{ id: string }>`
        select p.user_id as id from lms.ambassador_profiles p join lms.users u on u.id = p.user_id
        where p.sales_executive_id = ${actor.id} and u.status <> 'suspended'`.execute(tx)
    ).rows.map((r) => r.id);

    const k = await sql<{
      open_leads: string;
      new_fu: string;
      oldest_new: Date | null;
      calls: string;
      calls_soon: string;
      overdue: string;
      meets_today: string;
      demo_leads: string;
      demo_leads_amb: string;
      demo_meeting: string;
      nurture: string;
      nurture_stopped: string;
    }>`
      select
        (select count(*) from lms.leads l join lms.lead_stages s on s.id = l.stage_id
          where l.owner_id = ${actor.id} and s.kind in ('open', 'meeting') and l.contact_status = 'active') as open_leads,
        (select count(*) from lms.tasks where owner_id = ${actor.id} and kind = 'demo_followup'
          and status = 'open' and started_at is null) as new_fu,
        (select min(created_at) from lms.tasks where owner_id = ${actor.id} and kind = 'demo_followup'
          and status = 'open' and started_at is null) as oldest_new,
        (select count(*) from lms.tasks where owner_id = ${actor.id} and kind = 'priority_call'
          and status in ('open', 'in_progress')) as calls,
        (select count(*) from lms.tasks where owner_id = ${actor.id} and kind = 'priority_call'
          and status in ('open', 'in_progress') and due_at < now() + interval '2 hours') as calls_soon,
        (select count(*) from lms.tasks where owner_id = ${actor.id}
          and status in ('open', 'in_progress') and due_at < now()) as overdue,
        (select count(*) from lms.meetings where organizer_id = ${actor.id} and status <> 'cancelled'
          and (scheduled_for at time zone ${tz})::date = ${today}::date) as meets_today,
        (select count(*) from lms.leads where owner_id = ${actor.id} and source = 'ambassador_demo'
          and created_at >= ${monthStart(tz)}) as demo_leads,
        (select count(distinct introducer_id) from lms.leads where owner_id = ${actor.id}
          and source = 'ambassador_demo' and created_at >= ${monthStart(tz)}) as demo_leads_amb,
        (select count(*) from lms.leads l join lms.lead_stages s on s.id = l.stage_id
          where l.owner_id = ${actor.id} and l.source = 'ambassador_demo' and l.created_at >= ${monthStart(tz)}
            and (s.kind in ('meeting', 'won') or exists (select 1 from lms.meetings m where m.lead_id = l.id
                 and m.status <> 'cancelled'))) as demo_meeting,
        (select count(*) from lms.nurture_runs r join lms.leads l on l.id = r.lead_id
          where l.owner_id = ${actor.id} and r.status = 'running') as nurture,
        (select count(*) from lms.nurture_runs r join lms.leads l on l.id = r.lead_id
          where l.owner_id = ${actor.id} and r.status = 'stopped' and r.ended_at > now() - interval '7 days') as nurture_stopped`.execute(
      tx,
    );

    const newFollowups = await sql<{
      task_id: string;
      lead_id: string;
      lead_name: string;
      lead_no: string;
      mobile: string;
      ambassador: string | null;
      videos: string;
      temperature: "hot" | "warm" | "cold" | null;
      due_at: Date;
      created_at: Date;
    }>`
      select t.id as task_id, l.id as lead_id, l.full_name as lead_name, l.lead_no, l.mobile_e164 as mobile,
             a.full_name as ambassador,
             (select count(*) from lms.tracked_links x where x.lead_id = l.id) as videos,
             l.temperature, t.due_at, t.created_at
      from lms.tasks t
      join lms.leads l on l.id = t.lead_id
      left join lms.users a on a.id = l.introducer_id
      where t.owner_id = ${actor.id} and t.kind = 'demo_followup' and t.status = 'open' and t.started_at is null
      order by t.created_at limit 8`.execute(tx);

    const learning = await ambassadorLearning(tx, ambIds, today);
    const summary = learningSummary(learning);
    const fu24 = await followupWithin24h(tx, [actor.id], tz);
    const row = k.rows[0];
    const oldest = row?.oldest_new ?? null;
    const oldestHours = oldest ? (Date.now() - new Date(oldest).getTime()) / 3_600_000 : 0;
    return {
      ambassadors: ambIds.length,
      openLeads: n(row?.open_leads),
      kpis: {
        newFollowups: n(row?.new_fu),
        oldestNewAt: oldest ? new Date(oldest).toISOString() : null,
        newFollowupsAlert: oldest !== null && oldestHours > settings["followups.red_after_hours"],
        callsRequested: n(row?.calls),
        callsSoon: n(row?.calls_soon),
        overdue: n(row?.overdue),
        meetsToday: n(row?.meets_today),
        delayedAmbassadors: summary.delayedAmbassadors,
        delayedVideos: summary.delayedVideos,
        demoLeads: n(row?.demo_leads),
        demoLeadsAmbassadors: n(row?.demo_leads_amb),
        followup24: fu24,
        demoToMeeting: pct(n(row?.demo_meeting), n(row?.demo_leads)),
        nurtureRunning: n(row?.nurture),
        nurtureStopped: n(row?.nurture_stopped),
      },
      settings: {
        redAfterHours: settings["followups.red_after_hours"],
        escalateHours: settings["followups.escalate_hours"],
        callHours: settings["followups.call_requested_hours"],
      },
      newFollowups: newFollowups.rows.map((r) => ({
        taskId: r.task_id,
        leadId: r.lead_id,
        leadName: r.lead_name,
        leadNo: r.lead_no,
        mobile: r.mobile,
        ambassador: r.ambassador,
        videos: n(r.videos),
        temperature: r.temperature,
        dueAt: new Date(r.due_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
        late:
          Date.now() - new Date(r.created_at).getTime() >
          settings["followups.red_after_hours"] * 3_600_000,
      })),
      learning,
    };
  });
}

// ───────────────────────────── M1 · Manager (team) ─────────────────────────────

export async function teamDashboard(actor: Actor) {
  requireRole(actor, "sales_manager", "admin");
  const { today, tz } = await clock();
  return withSystem(async (tx) => {
    const ambIds = await ambassadorScope(tx, actor);
    const seIds = (await seScope(tx, actor)).filter(
      (id) => id !== actor.id || hasRole(actor, "sales_executive"),
    );
    const learning = await ambassadorLearning(tx, ambIds, today);
    const summary = learningSummary(learning);
    const fu24 = await followupWithin24h(tx, seIds, tz);
    // Week-on-week trend from the nightly learning snapshot (null until one exists).
    const delayedWeekAgo = await delayedOn(tx, addDays(today, -7), ambIds);

    const ses =
      seIds.length === 0
        ? []
        : (
            await sql<{
              id: string;
              name: string;
              reminders: string;
              demo_leads: string;
              demo_meeting: string;
              meets: string;
              won: string;
              fu_total: string;
              fu_within: string;
            }>`
              select u.id, u.full_name as name,
                (select count(*) from lms.learning_reminders r where r.sent_by = u.id and r.created_at >= ${monthStart(tz)}) as reminders,
                (select count(*) from lms.leads l where l.owner_id = u.id and l.source = 'ambassador_demo'
                  and l.created_at >= ${monthStart(tz)}) as demo_leads,
                (select count(*) from lms.leads l join lms.lead_stages s on s.id = l.stage_id
                  where l.owner_id = u.id and l.source = 'ambassador_demo' and l.created_at >= ${monthStart(tz)}
                    and (s.kind in ('meeting', 'won') or exists (select 1 from lms.meetings m where m.lead_id = l.id
                         and m.status <> 'cancelled'))) as demo_meeting,
                (select count(*) from lms.meetings m where m.organizer_id = u.id and m.status <> 'cancelled'
                  and m.scheduled_for >= ${monthStart(tz)}) as meets,
                (select count(*) from lms.leads l where l.owner_id = u.id and l.won_at >= ${monthStart(tz)}) as won,
                (select count(*) from lms.tasks t where t.owner_id = u.id and t.kind = 'demo_followup'
                  and t.created_at >= ${monthStart(tz)} and t.status <> 'cancelled') as fu_total,
                (select count(*) from lms.tasks t where t.owner_id = u.id and t.kind = 'demo_followup'
                  and t.created_at >= ${monthStart(tz)} and t.status <> 'cancelled'
                  and t.started_at is not null and t.started_at <= t.created_at + interval '24 hours') as fu_within
              from lms.users u where u.id = any(${seIds}::uuid[]) order by u.full_name`.execute(tx)
          ).rows;

    const escalations = await sql<{
      id: string;
      kind: "learning_delay" | "followup_not_started" | "low_faq";
      title: string;
      owner: string | null;
      owner_mobile: string | null;
      opened_at: Date;
      subject_type: string;
      subject_id: string;
    }>`
      select e.id, e.kind, e.title, o.full_name as owner, o.mobile_e164 as owner_mobile, e.opened_at,
             e.subject_type, e.subject_id
      from lms.escalations e left join lms.users o on o.id = e.owner_id
      where e.resolved_at is null and (${hasRole(actor, "admin")} or e.manager_id = ${actor.id}
        or e.owner_id = any(${seIds}::uuid[]))
      order by e.opened_at limit 20`.execute(tx);

    return {
      ambassadors: ambIds.length,
      ses: ses.map((s) => {
        const mine = learning.filter((a) => a.seId === s.id);
        const sum = learningSummary(mine);
        return {
          id: s.id,
          name: s.name,
          ambassadors: mine.length,
          onTime: mine.filter((a) => a.delayedVideos === 0).length,
          avgFaq: sum.avgFaq,
          reminders: n(s.reminders),
          demoLeads: n(s.demo_leads),
          followup24: pct(n(s.fu_within), n(s.fu_total)),
          demoToMeeting: pct(n(s.demo_meeting), n(s.demo_leads)),
          meets: n(s.meets),
          won: n(s.won),
        };
      }),
      kpis: {
        pathComplete30: summary.pathComplete30,
        pathCohort: summary.pathCohort,
        delayedAmbassadors: summary.delayedAmbassadors,
        delayedVideos: summary.delayedVideos,
        delayedWeekAgo,
        avgFaq: summary.avgFaq,
        followup24: fu24,
        escalationsOpen: escalations.rows.length,
        oldestEscalationAt: escalations.rows[0]
          ? new Date(escalations.rows[0].opened_at).toISOString()
          : null,
      },
      stages: summary.stages,
      escalations: escalations.rows.map((e) => ({
        id: e.id,
        kind: e.kind,
        title: e.title,
        owner: e.owner,
        ownerMobile: e.owner_mobile,
        openedAt: new Date(e.opened_at).toISOString(),
        href:
          e.subject_type === "lead"
            ? `/leads/${e.subject_id}`
            : e.subject_type === "ambassador"
              ? `/tracker?ambassador=${e.subject_id}`
              : e.subject_type === "assignment"
                ? `/tracker`
                : null,
      })),
      learning,
    };
  });
}

// ───────────────────────────── Z8 · Admin overview ─────────────────────────────

export type ContentSignal = {
  kind: "dropoff" | "faq_question" | "faq_video" | "never_sent" | "weak_nurture";
  item: string;
  signal: string;
  href: string;
  action: "Review" | "Rewrite" | "Promote" | "Replace";
};

/** Content health (Z8): drop-off points, missed FAQ questions, unsent demos, weak nurture. */
async function contentHealth(tx: Tx, tz: string): Promise<ContentSignal[]> {
  const out: ContentSignal[] = [];
  for (const d of (await dropOffs(tx, tz))
    .filter((x) => x.sessions >= 5 && x.percent >= 20)
    .slice(0, 3)) {
    const mm = Math.floor(d.bucketSecond / 60);
    const ss = String(d.bucketSecond % 60).padStart(2, "0");
    out.push({
      kind: "dropoff",
      item: `Learning #${d.srNo} · ${d.title}`,
      signal: `${d.percent}% of viewers stop at ${mm}:${ss}`,
      href: `/admin/learning/${d.videoId}`,
      action: "Review",
    });
  }
  const missed = await sql<{
    id: string;
    video_id: string;
    sr_no: number;
    prompt: string;
    answers: string;
    correct: string;
  }>`
    select q.id, q.video_id, v.sr_no, q.prompt, count(*) as answers, count(*) filter (where aa.is_correct) as correct
    from lms.faq_attempt_answers aa
    join lms.faq_attempts f on f.id = aa.attempt_id and f.submitted_at is not null
    join lms.faq_questions q on q.id = aa.question_id and q.active
    join lms.learning_videos v on v.id = q.video_id and v.status = 'published'
    group by q.id, q.video_id, v.sr_no, q.prompt
    having count(*) >= 5 and count(*) filter (where aa.is_correct) * 100 < count(*) * 60
    order by count(*) filter (where aa.is_correct)::float / count(*), count(*) desc limit 3`.execute(
    tx,
  );
  for (const q of missed.rows) {
    out.push({
      kind: "faq_question",
      item: `FAQ on #${q.sr_no} · ${q.prompt}`,
      signal: `${100 - (pct(n(q.correct), n(q.answers)) ?? 0)}% answer it wrong (${n(q.answers)} answers)`,
      href: `/admin/learning/${q.video_id}`,
      action: "Rewrite",
    });
  }
  const weakVideos = await sql<{ id: string; sr_no: number; title: string; avg: string }>`
    select v.id, v.sr_no, v.title, avg(b.best) as avg
    from lms.learning_videos v
    join lms.learning_assignments a on a.video_id = v.id
    join (select assignment_id, max(score_percent) as best from lms.faq_attempts
          where submitted_at is not null group by assignment_id) b on b.assignment_id = a.id
    where v.status = 'published'
    group by v.id, v.sr_no, v.title, v.faq_pass_percent
    having avg(b.best) < v.faq_pass_percent
    order by avg(b.best) limit 3`.execute(tx);
  for (const v of weakVideos.rows) {
    out.push({
      kind: "faq_video",
      item: `Learning #${v.sr_no} · ${v.title}`,
      signal: `${Math.floor(Number(v.avg))}% average FAQ score, below pass`,
      href: `/admin/learning/${v.id}`,
      action: "Rewrite",
    });
  }
  const unsent = await sql<{ code: string; title: string }>`
    select d.code, d.title from lms.demo_videos d
    where d.status = 'active' and d.kind = 'demo'
      and not exists (select 1 from lms.tracked_links t where t.demo_video_id = d.id)
    order by d.code limit 3`.execute(tx);
  for (const d of unsent.rows) {
    out.push({
      kind: "never_sent",
      item: `Demo ${d.code} · ${d.title}`,
      signal: "Never sent",
      href: "/admin/demo-videos",
      action: "Promote",
    });
  }
  // Weak nurture steps: at least 5 sends and under 20% of them opened (Z5 per-step opens).
  const nurture = await sql<{
    series_id: string;
    series: string;
    position: number;
    sends: string;
    opened: string;
  }>`
    select st.series_id, se.name as series, st.position, count(*) as sends,
      count(*) filter (where t.first_opened_at is not null) as opened
    from lms.nurture_sends ns
    join lms.nurture_steps st on st.id = ns.step_id
    join lms.nurture_series se on se.id = st.series_id
    left join lms.tracked_links t on t.id = ns.link_id
    group by st.series_id, se.name, st.position
    having count(*) >= 5 and count(*) filter (where t.first_opened_at is not null) * 100 < count(*) * 20
    order by count(*) filter (where t.first_opened_at is not null)::float / count(*) limit 3`.execute(
    tx,
  );
  for (const x of nurture.rows) {
    out.push({
      kind: "weak_nurture",
      item: `${x.series} · step ${x.position}`,
      signal: `${pct(n(x.opened), n(x.sends)) ?? 0}% opened of ${n(x.sends)} sent`,
      href: `/admin/nurture/${x.series_id}`,
      action: "Replace",
    });
  }
  return out;
}

export async function overviewDashboard(
  actor: Actor,
  q: { period?: string | undefined; from?: string | undefined; to?: string | undefined } = {},
) {
  requireRole(actor, "admin");
  const { today, tz } = await clock();
  const period = resolvePeriod(q, today);
  const { start, end } = periodBounds(period, tz);
  return withSystem(async (tx) => {
    const ambIds = await ambassadorScope(tx, actor);
    const learning = await ambassadorLearning(tx, ambIds, today);
    const summary = learningSummary(learning);
    const seIds = await seScope(tx, actor);
    const fu24 = await followupWithin24h(tx, seIds, tz, { start, end });

    const k = await sql<{
      joined: string;
      prospects: string;
      won: string;
      links: string;
      opened: string;
      feedback: string;
      blocked: string;
      fu_open: string;
      fu_overdue: string;
      meets: string;
      transcripts: string;
      videos: string;
      demos: string;
      people: string;
    }>`
      select
        (select count(*) from lms.ambassador_profiles
          where joined_on between ${period.from}::date and ${period.to}::date) as joined,
        (select count(distinct b.lead_id) from lms.share_batches b
          where b.created_at >= ${start} and b.created_at < ${end}) as prospects,
        (select count(distinct b.lead_id) from lms.share_batches b join lms.leads l on l.id = b.lead_id
          where b.created_at >= ${start} and b.created_at < ${end} and l.won_at is not null) as won,
        (select count(*) from lms.tracked_links where source = 'share'
          and created_at >= ${start} and created_at < ${end}) as links,
        (select count(*) from lms.tracked_links where source = 'share'
          and created_at >= ${start} and created_at < ${end} and first_opened_at is not null) as opened,
        (select count(*) from lms.feedback_responses where submitted_at >= ${start} and submitted_at < ${end}) as feedback,
        (select count(*) from lms.blocked_send_attempts where at >= ${start} and at < ${end}) as blocked,
        (select count(*) from lms.tasks where status in ('open', 'in_progress')) as fu_open,
        (select count(*) from lms.tasks where status in ('open', 'in_progress') and due_at < now()) as fu_overdue,
        (select count(*) from lms.meetings where status <> 'cancelled'
          and scheduled_for >= ${start} and scheduled_for < ${end}) as meets,
        (select count(*) from lms.meetings where transcript_status = 'saved'
          and scheduled_for >= ${start} and scheduled_for < ${end}) as transcripts,
        (select count(*) from lms.learning_videos where status = 'published') as videos,
        (select count(*) from lms.demo_videos where status = 'active') as demos,
        (select count(*) from lms.users where status <> 'suspended') as people`.execute(tx);

    // Trained vs untrained (08 §2): leads introduced in the period per Ambassador stage.
    const byStage = await sql<{ id: string; leads: string; meetings: string; won: string }>`
      select l.introducer_id as id, count(*) as leads,
        count(*) filter (where s.kind in ('meeting', 'won') or exists (
          select 1 from lms.meetings m where m.lead_id = l.id and m.status <> 'cancelled')) as meetings,
        count(*) filter (where l.won_at is not null) as won
      from lms.leads l join lms.lead_stages s on s.id = l.stage_id
      where l.introducer_id is not null and l.created_at >= ${start} and l.created_at < ${end}
      group by l.introducer_id`.execute(tx);
    const leadsBy = new Map(byStage.rows.map((r) => [r.id, r]));
    const groups = (["complete", "in_progress", "delayed", "not_started"] as const).map((stage) => {
      const members = learning.filter((a) => a.stage === stage);
      let leads = 0;
      let meetings = 0;
      let won = 0;
      for (const m of members) {
        const r = leadsBy.get(m.id);
        leads += n(r?.leads);
        meetings += n(r?.meetings);
        won += n(r?.won);
      }
      return {
        stage,
        ambassadors: members.length,
        leads,
        leadsEach: members.length ? Math.round((leads / members.length) * 10) / 10 : null,
        meetingRate: pct(meetings, leads),
        won,
      };
    });

    const row = k.rows[0];
    return {
      period,
      kpis: {
        ambassadors: ambIds.length,
        joined: n(row?.joined),
        pathComplete30: summary.pathComplete30,
        pathCohort: summary.pathCohort,
        avgFaq: summary.avgFaq,
        followup24: fu24,
        prospects: n(row?.prospects),
        won: n(row?.won),
        demoToWon: pct(n(row?.won), n(row?.prospects)),
      },
      learning: { ...summary, videos: n(row?.videos) },
      demos: {
        links: n(row?.links),
        opened: n(row?.opened),
        openRate: pct(n(row?.opened), n(row?.links)),
        feedback: n(row?.feedback),
        blocked: n(row?.blocked),
        activeDemos: n(row?.demos),
      },
      followup: {
        open: n(row?.fu_open),
        overdue: n(row?.fu_overdue),
        meets: n(row?.meets),
        transcripts: n(row?.transcripts),
      },
      people: n(row?.people),
      trained: groups,
      health: await contentHealth(tx, tz),
    };
  });
}

export type OverviewDashboard = Awaited<ReturnType<typeof overviewDashboard>>;
