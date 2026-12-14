import "server-only";
import { sql } from "kysely";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { readSettings } from "@lms/lib/server/settings";
import { addDays, atLocalTime, dateKey, type DateKey } from "@lms/lib/shared/dates";
import { ambassadorLearning } from "./learning";

/**
 * Nightly rollups (`analytics.rollup`, 05 §7, 08 §6). Each day is rebuilt idempotently:
 * delete it, insert it again, mark it built. Readers use a rollup only for built days and
 * count every other day live, so a night the job missed is slower, never wrong.
 */

const n = (v: unknown) => Number(v ?? 0);

/** Days in [from, to] with a finished rollup. */
export async function builtDays(tx: Tx, from: DateKey, to: DateKey): Promise<DateKey[]> {
  if (from > to) return [];
  const r = await sql<{ day: DateKey }>`
    select day::text as day from lms.daily_metrics_builds
    where day between ${from}::date and ${to}::date order by day`.execute(tx);
  return r.rows.map((x) => x.day);
}

/** Rebuild one day's additive rollups. `snapshot` also stores each Ambassador's state. */
export async function rebuildDay(
  tx: Tx,
  day: DateKey,
  tz: string,
  options: { snapshot?: boolean } = {},
) {
  const start = atLocalTime(day, "00:00", tz);
  const end = atLocalTime(addDays(day, 1), "00:00", tz);

  await sql`delete from lms.daily_metrics_demo where day = ${day}::date`.execute(tx);
  const demo = await sql`
    insert into lms.daily_metrics_demo (day, sender_id, demo_video_id, links)
    select ${day}::date, b.sender_id, t.demo_video_id, count(*)
    from lms.tracked_links t join lms.share_batches b on b.id = t.share_batch_id
    where t.source = 'share' and t.created_at >= ${start} and t.created_at < ${end}
    group by b.sender_id, t.demo_video_id`.execute(tx);

  // A session "ended below 90%" when its furthest point is under 90% of the video's length.
  const sessions = sql`
    select a.video_id, s.ended_furthest,
      (s.ended_furthest is not null and m.duration_seconds > 0
        and s.ended_furthest < m.duration_seconds * 0.9) as below
    from lms.watch_sessions s
    join lms.learning_assignments a on a.id = s.assignment_id
    join lms.learning_videos v on v.id = a.video_id
    left join lms.learning_video_versions ver on ver.id = v.current_version_id
    left join lms.media_assets m on m.id = ver.media_asset_id
    where s.started_at >= ${start} and s.started_at < ${end}`;
  await sql`delete from lms.daily_metrics_learning where day = ${day}::date`.execute(tx);
  const learning = await sql`
    insert into lms.daily_metrics_learning (day, video_id, sessions, ended_below_90)
    select ${day}::date, video_id, count(*), count(*) filter (where below)
    from (${sessions}) x group by video_id`.execute(tx);
  await sql`delete from lms.daily_metrics_dropoff where day = ${day}::date`.execute(tx);
  await sql`
    insert into lms.daily_metrics_dropoff (day, video_id, bucket_second, sessions)
    select ${day}::date, video_id, (ended_furthest / 30) * 30, count(*)
    from (${sessions}) x where below group by video_id, (ended_furthest / 30) * 30`.execute(tx);

  let snapshot = 0;
  if (options.snapshot) {
    const ids = (
      await sql<{ id: string }>`
        select p.user_id as id from lms.ambassador_profiles p
        join lms.users u on u.id = p.user_id and u.status <> 'suspended'`.execute(tx)
    ).rows.map((x) => x.id);
    const rows = await ambassadorLearning(tx, ids, day);
    await sql`delete from lms.daily_metrics_ambassador where day = ${day}::date`.execute(tx);
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      await tx
        .insertInto("daily_metrics_ambassador")
        .values(
          chunk.map((r) => ({
            day,
            ambassador_id: r.id,
            sales_executive_id: r.seId,
            total: r.total,
            done: r.done,
            delayed_videos: r.delayedVideos,
            stage: r.stage,
            faq_avg: r.faqAvg,
          })),
        )
        .execute();
    }
    snapshot = rows.length;
  }

  await sql`
    insert into lms.daily_metrics_builds (day, built_at) values (${day}::date, now())
    on conflict (day) do update set built_at = excluded.built_at`.execute(tx);
  return {
    day,
    demoRows: Number(demo.numAffectedRows ?? 0),
    learningRows: Number(learning.numAffectedRows ?? 0),
    snapshot,
  };
}

/**
 * The nightly job (01:00): rebuild yesterday and the day before (sessions that crossed
 * midnight settle by then) and snapshot every Ambassador's learning state as of yesterday.
 */
export async function runRollup(now: Date, extraDays = 0) {
  return withSystem(async (tx) => {
    const tz = (await readSettings(tx))["org.timezone"];
    const yesterday = addDays(dateKey(now, tz), -1);
    const out = [];
    for (let i = 1 + extraDays; i >= 0; i -= 1) {
      out.push(await rebuildDay(tx, addDays(yesterday, -i), tz, { snapshot: i === 0 }));
    }
    return out;
  });
}

export type DropOff = {
  videoId: string;
  title: string;
  srNo: number;
  bucketSecond: number;
  stopped: number;
  sessions: number;
  percent: number;
};

/**
 * Highest drop-off per learning video (08 §2): the 30-second bucket where the most sessions
 * ended below 90%, with the share of that video's sessions that stopped there. Rollups for
 * built days, live sessions for the rest.
 */
export async function dropOffs(tx: Tx, tz: string): Promise<DropOff[]> {
  const built = (
    await sql<{ day: DateKey }>`
    select day::text as day from lms.daily_metrics_builds`.execute(tx)
  ).rows.map((x) => x.day);
  const buckets = await sql<{ video_id: string; bucket: number; n: string }>`
    select video_id, bucket_second as bucket, sum(sessions) as n from lms.daily_metrics_dropoff
    where day = any(${built}::date[]) group by video_id, bucket_second
    union all
    select a.video_id, (s.ended_furthest / 30) * 30, count(*)
    from lms.watch_sessions s
    join lms.learning_assignments a on a.id = s.assignment_id
    join lms.learning_videos v on v.id = a.video_id
    left join lms.learning_video_versions ver on ver.id = v.current_version_id
    left join lms.media_assets m on m.id = ver.media_asset_id
    where (s.started_at at time zone ${tz})::date <> all(${built}::date[])
      and s.ended_furthest is not null and m.duration_seconds > 0
      and s.ended_furthest < m.duration_seconds * 0.9
    group by a.video_id, (s.ended_furthest / 30) * 30`.execute(tx);
  const totals = await sql<{ video_id: string; n: string }>`
    select video_id, sum(n) as n from (
      select video_id, sum(sessions) as n from lms.daily_metrics_learning
      where day = any(${built}::date[]) group by video_id
      union all
      select a.video_id, count(*) from lms.watch_sessions s
      join lms.learning_assignments a on a.id = s.assignment_id
      where (s.started_at at time zone ${tz})::date <> all(${built}::date[])
      group by a.video_id) x group by video_id`.execute(tx);

  const perVideo = new Map<string, Map<number, number>>();
  for (const b of buckets.rows) {
    const m = perVideo.get(b.video_id) ?? new Map<number, number>();
    m.set(b.bucket, (m.get(b.bucket) ?? 0) + n(b.n));
    perVideo.set(b.video_id, m);
  }
  if (perVideo.size === 0) return [];
  const total = new Map(totals.rows.map((t) => [t.video_id, n(t.n)]));
  const videos = await sql<{ id: string; title: string; sr_no: number }>`
    select id, title, sr_no from lms.learning_videos
    where id = any(${[...perVideo.keys()]}::uuid[]) and status <> 'archived'`.execute(tx);
  const out: DropOff[] = [];
  for (const v of videos.rows) {
    const m = perVideo.get(v.id)!;
    const [bucket, stopped] = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
    const sessions = Math.max(total.get(v.id) ?? 0, stopped);
    out.push({
      videoId: v.id,
      title: v.title,
      srNo: v.sr_no,
      bucketSecond: bucket,
      stopped,
      sessions,
      percent: Math.floor((stopped / sessions) * 100),
    });
  }
  return out.sort((a, b) => b.stopped - a.stopped || a.srNo - b.srNo);
}

/** Ambassadors delayed on a past day, from the snapshot (M1 week-on-week trend). */
export async function delayedOn(tx: Tx, day: DateKey, ambassadorIds: string[]) {
  if (ambassadorIds.length === 0) return null;
  const r = await sql<{ snap: string; delayed: string }>`
    select count(*) as snap, count(*) filter (where delayed_videos > 0) as delayed
    from lms.daily_metrics_ambassador
    where day = ${day}::date and ambassador_id = any(${ambassadorIds}::uuid[])`.execute(tx);
  return n(r.rows[0]?.snap) > 0 ? n(r.rows[0]?.delayed) : null;
}
