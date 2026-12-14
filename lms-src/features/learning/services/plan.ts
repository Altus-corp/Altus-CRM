import "server-only";
import { sql } from "kysely";
import type { Tx } from "@lms/lib/server/db";

/**
 * Learning plans (F1.09, F1.10, F3.06). Idempotent: the unique (ambassador, video)
 * constraint makes re-running harmless.
 *
 * Ideal date = joining date + ideal day (calendar days, AMB-03). The target date starts
 * equal to the ideal date and only diverges when staff override it (R6 ✎).
 */

/** Every published video of the Ambassador's path → one assignment each. */
export async function ensurePlanForAmbassador(tx: Tx, ambassadorId: string): Promise<number> {
  const res = await sql`
    insert into lms.learning_assignments (ambassador_id, video_id, ideal_date, target_date, version_id)
    select p.user_id, v.id, p.joined_on + v.ideal_day, p.joined_on + v.ideal_day, v.current_version_id
    from lms.ambassador_profiles p
    join lms.learning_paths lp
      on lp.id = coalesce(p.learning_path_id,
                          (select id from lms.learning_paths where audience = 'ambassador' and is_default))
    join lms.learning_videos v on v.path_id = lp.id and v.status = 'published'
    where p.user_id = ${ambassadorId}
    on conflict (ambassador_id, video_id) do nothing`.execute(tx);
  return Number(res.numAffectedRows ?? 0);
}

/** A newly published video → added to every Ambassador on its path. */
export async function ensurePlanForVideo(tx: Tx, videoId: string): Promise<number> {
  const res = await sql`
    insert into lms.learning_assignments (ambassador_id, video_id, ideal_date, target_date, version_id)
    select p.user_id, v.id, p.joined_on + v.ideal_day, p.joined_on + v.ideal_day, v.current_version_id
    from lms.learning_videos v
    join lms.learning_paths lp on lp.id = v.path_id
    join lms.ambassador_profiles p
      on coalesce(p.learning_path_id,
                  (select id from lms.learning_paths where audience = 'ambassador' and is_default)) = lp.id
    join lms.users u on u.id = p.user_id and u.status <> 'suspended'
    where v.id = ${videoId} and v.status = 'published'
    on conflict (ambassador_id, video_id) do nothing`.execute(tx);
  return Number(res.numAffectedRows ?? 0);
}

/**
 * Z1 rule 5: changing a video's ideal day moves ideal dates everywhere, and target dates
 * only where staff have not overridden them.
 */
export async function recalcIdealDates(tx: Tx, videoId: string): Promise<void> {
  await sql`
    update lms.learning_assignments a
    set ideal_date = p.joined_on + v.ideal_day,
        target_date = case when a.target_overridden_at is null then p.joined_on + v.ideal_day else a.target_date end
    from lms.learning_videos v, lms.ambassador_profiles p
    where a.video_id = v.id and p.user_id = a.ambassador_id and v.id = ${videoId}`.execute(tx);
}

/** A changed joining date moves the whole plan (overridden targets stay). */
export async function recalcPlanDates(tx: Tx, ambassadorId: string): Promise<void> {
  await sql`
    update lms.learning_assignments a
    set ideal_date = p.joined_on + v.ideal_day,
        target_date = case when a.target_overridden_at is null then p.joined_on + v.ideal_day else a.target_date end
    from lms.learning_videos v, lms.ambassador_profiles p
    where a.video_id = v.id and p.user_id = a.ambassador_id and a.ambassador_id = ${ambassadorId}`.execute(
    tx,
  );
}
