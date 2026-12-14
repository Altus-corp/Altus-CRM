import "server-only";
import { sql } from "kysely";
import type { Tx } from "@lms/lib/server/db";
import type { DateKey } from "@lms/lib/shared/dates";

/**
 * Per-Ambassador learning facts (08 §1–2), shared by the dashboards (R1, M1, Z8), the
 * nightly snapshot and the weekly reports, so every screen uses one definition.
 */

const n = (v: unknown) => Number(v ?? 0);
const pct = (num: number, den: number) => (den > 0 ? Math.floor((num / den) * 100) : null);

export type LearningStage = "not_started" | "in_progress" | "delayed" | "complete";

export type AmbLearning = {
  id: string;
  name: string;
  seId: string;
  joinedOn: DateKey;
  total: number;
  done: number;
  delayedVideos: number;
  maxDelay: number;
  faqAvg: number | null;
  stage: LearningStage;
  completeWithin30: boolean | null;
};

/** Per-Ambassador learning facts (08 §1–2), one row each. */
export async function ambassadorLearning(
  tx: Tx,
  ids: string[],
  today: DateKey,
): Promise<AmbLearning[]> {
  if (ids.length === 0) return [];
  const r = await sql<{
    id: string;
    name: string;
    se_id: string;
    joined_on: DateKey;
    total: string;
    done: string;
    delayed: string;
    max_delay: number | null;
    any_progress: boolean | null;
    last_done: DateKey | null;
    faq_avg: string | null;
  }>`
    with plan as (
      select a.ambassador_id,
             count(*) filter (where v.is_required) as total,
             count(*) filter (where v.is_required and a.status = 'completed') as done,
             count(*) filter (where a.status = 'pending'
               and lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) > 0) as delayed,
             max(lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date))
               filter (where a.status = 'pending') as max_delay,
             bool_or(coalesce(p.furthest_second, 0) > 0) as any_progress,
             (max(a.completed_at at time zone 'UTC') filter (where v.is_required))::date as last_done
      from lms.learning_assignments a
      join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
      left join lms.watch_progress p on p.assignment_id = a.id
      where a.ambassador_id = any(${ids}::uuid[])
      group by a.ambassador_id
    ),
    faq as (
      select a.ambassador_id, avg(b.best) as faq_avg from (
        select f.assignment_id, max(f.score_percent) as best from lms.faq_attempts f
        where f.submitted_at is not null group by f.assignment_id) b
      join lms.learning_assignments a on a.id = b.assignment_id
      where a.ambassador_id = any(${ids}::uuid[])
      group by a.ambassador_id
    )
    select u.id, u.full_name as name, pr.sales_executive_id as se_id, pr.joined_on,
           coalesce(plan.total, 0) as total, coalesce(plan.done, 0) as done,
           coalesce(plan.delayed, 0) as delayed, plan.max_delay, plan.any_progress, plan.last_done,
           faq.faq_avg
    from lms.users u
    join lms.ambassador_profiles pr on pr.user_id = u.id
    left join plan on plan.ambassador_id = u.id
    left join faq on faq.ambassador_id = u.id
    where u.id = any(${ids}::uuid[])
    order by u.full_name`.execute(tx);
  return r.rows.map((x) => {
    const total = n(x.total);
    const done = n(x.done);
    const delayed = n(x.delayed);
    const complete = total > 0 && done === total;
    const stage: LearningStage = complete
      ? "complete"
      : delayed > 0
        ? "delayed"
        : done > 0 || x.any_progress
          ? "in_progress"
          : "not_started";
    const joinedDays = Math.round((Date.parse(today) - Date.parse(x.joined_on)) / 86_400_000);
    let within30: boolean | null = null;
    if (joinedDays >= 30) {
      const deadline = new Date(Date.parse(x.joined_on) + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      within30 = complete && x.last_done !== null && x.last_done <= deadline;
    }
    return {
      id: x.id,
      name: x.name,
      seId: x.se_id,
      joinedOn: x.joined_on,
      total,
      done,
      delayedVideos: delayed,
      maxDelay: n(x.max_delay),
      faqAvg: x.faq_avg === null ? null : Math.round(Number(x.faq_avg)),
      stage,
      completeWithin30: within30,
    };
  });
}

export function learningSummary(rows: AmbLearning[]) {
  const stages: Record<LearningStage, number> = {
    not_started: 0,
    in_progress: 0,
    delayed: 0,
    complete: 0,
  };
  for (const r of rows) stages[r.stage] += 1;
  const cohort = rows.filter((r) => r.completeWithin30 !== null);
  const faqs = rows.filter((r) => r.faqAvg !== null);
  return {
    stages,
    delayedAmbassadors: rows.filter((r) => r.delayedVideos > 0).length,
    delayedVideos: rows.reduce((s, r) => s + r.delayedVideos, 0),
    pathComplete30: pct(cohort.filter((r) => r.completeWithin30).length, cohort.length),
    pathCohort: cohort.length,
    avgFaq: faqs.length
      ? Math.round(faqs.reduce((s, r) => s + (r.faqAvg ?? 0), 0) / faqs.length)
      : null,
  };
}
