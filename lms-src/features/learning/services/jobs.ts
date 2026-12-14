import "server-only";
import { sql } from "kysely";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { readSettings } from "@lms/lib/server/settings";
import { dateKey } from "@lms/lib/shared/dates";

export type LearningDailyResult = {
  nudged: number;
  digests: number;
  escalated: number;
  resolved: number;
};

/**
 * F5 `learning.daily` (09:00 local). Three passes, each safe to rerun the same day:
 *
 * 1. Auto nudge (F5.04): a pending video `learning.auto_nudge_days` past its target gets
 *    one friendly in-app reminder per assignment. It never mentions the delay.
 * 2. Digest (F5.06): each Sales Executive gets one bell entry a day listing how many of
 *    their Ambassadors are behind.
 * 3. Escalation (F5.07): a video more than `learning.escalate_delay_days` late opens one
 *    `learning_delay` escalation per assignment for the SE's Manager. Escalations whose
 *    video has since been watched are closed.
 */
export async function runLearningDaily(now: Date): Promise<LearningDailyResult> {
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const today = dateKey(now, settings["org.timezone"]);
    const nudgeDays = settings["learning.auto_nudge_days"];
    const escalateDays = settings["learning.escalate_delay_days"];
    const result: LearningDailyResult = { nudged: 0, digests: 0, escalated: 0, resolved: 0 };

    const late = await sql<{
      id: string;
      ambassador_id: string;
      ambassador_name: string;
      video_id: string;
      title: string;
      delay: number;
      se_id: string | null;
      manager_id: string | null;
    }>`
      select a.id, a.ambassador_id, u.full_name as ambassador_name, v.id as video_id, v.title,
        lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) as delay,
        ap.sales_executive_id as se_id,
        (select st.manager_id from lms.sales_team_members m join lms.sales_teams st on st.id = m.team_id
          where m.user_id = ap.sales_executive_id and st.manager_id is not null limit 1) as manager_id
      from lms.learning_assignments a
      join lms.users u on u.id = a.ambassador_id and u.status = 'active'
      join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
      left join lms.watch_progress p on p.assignment_id = a.id
      left join lms.ambassador_profiles ap on ap.user_id = a.ambassador_id
      where a.status = 'pending' and p.watched_on is null
        and lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) > 0
      order by a.ambassador_id, v.sr_no`.execute(tx);

    // Set-based writes: a large org can have thousands of late videos, and the job has to
    // finish inside one scheduler tick (Phase 8 load review).

    // 1. Auto nudge, once per assignment.
    if (nudgeDays > 0) {
      result.nudged = await insertNotifications(
        tx,
        late.rows
          .filter((r) => r.delay >= nudgeDays)
          .map((a) => ({
            user_id: a.ambassador_id,
            kind: "learning_reminder",
            title: `Continue your learning: ${a.title}`,
            body: null,
            href: `/learning/${a.video_id}`,
            dedupe_key: `auto_nudge:${a.id}`,
          })),
      );
    }

    // 2. One digest per SE per day.
    const bySe = new Map<string, Set<string>>();
    for (const a of late.rows) {
      if (!a.se_id) continue;
      const set = bySe.get(a.se_id) ?? new Set<string>();
      set.add(a.ambassador_id);
      bySe.set(a.se_id, set);
    }
    result.digests = await insertNotifications(
      tx,
      [...bySe].map(([seId, ambassadors]) => ({
        user_id: seId,
        kind: "learning_digest",
        title: `${ambassadors.size} Ambassador${ambassadors.size === 1 ? " is" : "s are"} behind on learning`,
        body: "Open the tracker to send a reminder.",
        href: "/tracker?status=delayed",
        dedupe_key: `learning_digest:${seId}:${today}`,
      })),
    );

    // 3. Escalations to the Manager.
    const toEscalate = late.rows
      .filter((r) => r.delay > escalateDays)
      .map((a) => ({
        subject_id: a.id,
        owner_id: a.se_id,
        manager_id: a.manager_id,
        title: `${a.ambassador_name} is ${a.delay} days late on "${a.title}"`.slice(0, 200),
      }));
    if (toEscalate.length > 0) {
      const opened = await sql<{ subject_id: string; manager_id: string | null; title: string }>`
        insert into lms.escalations (kind, subject_type, subject_id, owner_id, manager_id, title, opened_at)
        select 'learning_delay', 'learning_assignment', x.subject_id, x.owner_id, x.manager_id, x.title, ${now}
        from jsonb_to_recordset(${JSON.stringify(toEscalate)}::jsonb)
          as x(subject_id uuid, owner_id uuid, manager_id uuid, title text)
        on conflict do nothing returning subject_id, manager_id, title`.execute(tx);
      result.escalated = opened.rows.length;
      await insertNotifications(
        tx,
        opened.rows.flatMap((e) =>
          e.manager_id
            ? [
                {
                  user_id: e.manager_id,
                  kind: "escalation",
                  title: `Escalation: ${e.title}`,
                  body: null,
                  href: "/team",
                  dedupe_key: `esc:learning:${e.subject_id}:manager`,
                },
              ]
            : [],
        ),
      );
    }

    const resolved = await sql`
      update lms.escalations e set resolved_at = ${now}, resolution = 'Video watched'
      from lms.learning_assignments a
      left join lms.watch_progress p on p.assignment_id = a.id
      where e.kind = 'learning_delay' and e.resolved_at is null and e.subject_id = a.id
        and (a.status <> 'pending' or p.watched_on is not null)`.execute(tx);
    result.resolved = Number(resolved.numAffectedRows ?? 0);
    return result;
  });
}

type NotificationRow = {
  user_id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string;
  dedupe_key: string;
};

/** Inserts bell entries in one statement; returns how many were new (dedupe keys skip repeats). */
async function insertNotifications(tx: Tx, rows: NotificationRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const clipped = rows.map((r) => ({
    ...r,
    title: r.title.slice(0, 160),
    body: r.body ? r.body.slice(0, 600) : null,
  }));
  const inserted = await sql`
    insert into lms.notifications (user_id, kind, title, body, href, dedupe_key)
    select x.user_id, x.kind, x.title, x.body, x.href, x.dedupe_key
    from jsonb_to_recordset(${JSON.stringify(clipped)}::jsonb)
      as x(user_id uuid, kind text, title text, body text, href text, dedupe_key text)
    on conflict (dedupe_key) do nothing`.execute(tx);
  return Number(inserted.numAffectedRows ?? 0);
}
