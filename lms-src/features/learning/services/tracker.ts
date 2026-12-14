import "server-only";
import { sql, type RawBuilder } from "kysely";
import { getEnv } from "@lms/config/env";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { audit } from "@lms/lib/server/audit";
import { hasRole, scopeOf, type Actor } from "@lms/lib/server/auth";
import { withSystem, withUser } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { getSettings, readSettings } from "@lms/lib/server/settings";
import { dateKey, type DateKey } from "@lms/lib/shared/dates";
import { NotFoundError } from "@lms/lib/shared/errors";
import { phoneDigits } from "@lms/lib/shared/phone";
import type { SnapshotQuestion } from "../domain/faq";

/**
 * Ambassador learning tracker (R6, R7, F5) and My Ambassadors. **Staff DTOs**: these carry
 * target dates, delays, reminders and FAQ scores, so every function requires a staff role
 * and reads through RLS (SE: own Ambassadors, Manager: team, Admin: all).
 */

function requireStaff(actor: Actor) {
  if (!actor.isStaff || scopeOf(actor, "staff_learning_columns") === "none")
    throw new NotFoundError();
}

export type TrackerFilter = {
  ambassadorId?: string;
  subjectId?: string;
  status?: "delayed" | "low_faq" | "not_started";
  q?: string;
  page?: number;
};

export type TrackerRow = {
  assignmentId: string;
  ambassadorId: string;
  ambassadorName: string;
  srNo: number;
  videoId: string;
  title: string;
  subject: string | null;
  idealDate: DateKey;
  targetDate: DateKey;
  targetOverridden: boolean;
  watchPercent: number;
  watchedOn: string | null;
  completed: boolean;
  delayDays: number;
  faqDone: boolean;
  bestScore: number | null;
  passPercent: number;
  attempts: number;
  lastReminder: DateKey | null;
};

const PAGE_SIZE = 50;

function trackerWhere(actorId: string, f: TrackerFilter, today: DateKey): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [
    sql`v.status = 'published'`,
    sql`u.status <> 'suspended'`,
    sql`a.ambassador_id <> ${actorId}`,
  ];
  if (f.ambassadorId) parts.push(sql`a.ambassador_id = ${f.ambassadorId}`);
  if (f.subjectId) parts.push(sql`v.subject_id = ${f.subjectId}`);
  if (f.q) parts.push(sql`(u.full_name ilike ${`%${f.q}%`} or v.title ilike ${`%${f.q}%`})`);
  if (f.status === "delayed")
    parts.push(
      sql`a.status = 'pending' and lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) > 0`,
    );
  if (f.status === "not_started")
    parts.push(sql`a.status = 'pending' and coalesce(p.furthest_second, 0) = 0`);
  if (f.status === "low_faq") {
    parts.push(sql`exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.submitted_at is not null)
                   and not exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.passed)`);
  }
  return sql.join(parts, sql` and `);
}

export async function getTracker(actor: Actor, f: TrackerFilter) {
  requireStaff(actor);
  const settings = await getSettings();
  const today = dateKey(new Date(), settings["org.timezone"]);
  const page = Math.max(1, f.page ?? 1);
  return withUser(actor, async (tx) => {
    const where = trackerWhere(actor.id, f, today);
    const base = sql`
      from lms.learning_assignments a
      join lms.users u on u.id = a.ambassador_id
      join lms.learning_videos v on v.id = a.video_id
      left join lms.subjects s on s.id = v.subject_id
      left join lms.watch_progress p on p.assignment_id = a.id
      where ${where}`;
    const total = await sql<{ n: string }>`select count(*) as n ${base}`.execute(tx);
    const rows = await sql<{
      assignment_id: string;
      ambassador_id: string;
      ambassador_name: string;
      sr_no: number;
      video_id: string;
      title: string;
      subject: string | null;
      ideal_date: string;
      target_date: string;
      target_overridden_at: Date | null;
      watch_percent: number | null;
      watched_on: Date | null;
      status: string;
      delay: number;
      faq_done: boolean;
      best: number | null;
      pass: number;
      attempts: string;
      last_reminder: string | null;
    }>`
      select a.id as assignment_id, a.ambassador_id, u.full_name as ambassador_name, v.sr_no, v.id as video_id, v.title,
        s.name as subject, to_char(a.ideal_date, 'YYYY-MM-DD') as ideal_date, to_char(a.target_date, 'YYYY-MM-DD') as target_date,
        a.target_overridden_at, p.watch_percent, p.watched_on, a.status,
        lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) as delay,
        exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.submitted_at is not null) as faq_done,
        (select max(score_percent) from lms.faq_attempts f where f.assignment_id = a.id) as best,
        v.faq_pass_percent as pass,
        (select count(*) from lms.faq_attempts f where f.assignment_id = a.id and f.submitted_at is not null) as attempts,
        (select to_char(max(r.sent_on), 'YYYY-MM-DD') from lms.learning_reminders r where r.ambassador_id = a.ambassador_id) as last_reminder
      ${base}
      order by u.full_name, v.sr_no
      limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`.execute(tx);

    const kpi = await sql<{
      ambassadors: string;
      on_time: string;
      delayed_videos: string;
      delayed_ambassadors: string;
      avg_faq: string | null;
      below_pass: string;
      below_first: string | null;
    }>`
      with scoped as (
        select a.*, p.watched_on, p.furthest_second, v.faq_pass_percent, u.full_name,
          lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) as delay,
          (select max(score_percent) from lms.faq_attempts f where f.assignment_id = a.id) as best,
          exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.passed) as passed
        from lms.learning_assignments a
        join lms.users u on u.id = a.ambassador_id and u.status <> 'suspended'
        join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
        left join lms.watch_progress p on p.assignment_id = a.id
      )
      select count(distinct ambassador_id) as ambassadors,
        count(distinct ambassador_id) - count(distinct ambassador_id) filter (where status = 'pending' and delay > 0) as on_time,
        count(*) filter (where status = 'pending' and delay > 0) as delayed_videos,
        count(distinct ambassador_id) filter (where status = 'pending' and delay > 0) as delayed_ambassadors,
        round(avg(best))::text as avg_faq,
        count(*) filter (where best is not null and not passed) as below_pass,
        (array_agg(full_name order by full_name) filter (where best is not null and not passed))[1] as below_first
      from scoped`.execute(tx);
    const weekStart = new Date(Date.now() - 7 * 86_400_000);
    const reminders = await sql<{ n: string; led: string }>`
      select count(*) as n, count(led_to_watch_at) as led from lms.learning_reminders where created_at >= ${weekStart}`.execute(
      tx,
    );
    const ambassadors = await sql<{ id: string; name: string; delayed: boolean }>`
      select distinct u.id, u.full_name as name,
        exists (select 1 from lms.learning_assignments x left join lms.watch_progress px on px.assignment_id = x.id
                where x.ambassador_id = u.id and x.status = 'pending'
                  and lms.delay_days(x.target_date, px.watched_on, x.status, ${today}::date) > 0) as delayed
      from lms.ambassador_profiles ap join lms.users u on u.id = ap.user_id and u.status <> 'suspended'
      order by name`.execute(tx);
    const k = kpi.rows[0];
    return {
      today,
      page,
      pageSize: PAGE_SIZE,
      total: Number(total.rows[0]?.n ?? 0),
      canEditTarget: scopeOf(actor, "change_target_date") !== "none",
      rows: rows.rows.map((r): TrackerRow => ({
        assignmentId: r.assignment_id,
        ambassadorId: r.ambassador_id,
        ambassadorName: r.ambassador_name,
        srNo: r.sr_no,
        videoId: r.video_id,
        title: r.title,
        subject: r.subject,
        idealDate: r.ideal_date,
        targetDate: r.target_date,
        targetOverridden: r.target_overridden_at !== null,
        watchPercent: r.watch_percent ?? 0,
        watchedOn: r.watched_on ? r.watched_on.toISOString() : null,
        completed: r.status === "completed",
        delayDays: Number(r.delay),
        faqDone: r.faq_done,
        bestScore: r.best,
        passPercent: r.pass,
        attempts: Number(r.attempts),
        lastReminder: r.last_reminder,
      })),
      ambassadors: ambassadors.rows,
      kpis: {
        ambassadors: Number(k?.ambassadors ?? 0),
        onTime: Number(k?.on_time ?? 0),
        delayedVideos: Number(k?.delayed_videos ?? 0),
        delayedAmbassadors: Number(k?.delayed_ambassadors ?? 0),
        avgFaq: k?.avg_faq ? Number(k.avg_faq) : null,
        belowPass: Number(k?.below_pass ?? 0),
        belowFirst: k?.below_first ?? null,
        remindersWeek: Number(reminders.rows[0]?.n ?? 0),
        remindersLed: Number(reminders.rows[0]?.led ?? 0),
        passPercent: null as number | null,
      },
    };
  });
}

async function assertAssignmentInScope(actor: Actor, assignmentId: string) {
  const row = await withUser(actor, (tx) =>
    tx
      .selectFrom("learning_assignments as a")
      .innerJoin("users as u", "u.id", "a.ambassador_id")
      .innerJoin("learning_videos as v", "v.id", "a.video_id")
      .select([
        "a.id",
        "a.ambassador_id",
        "a.target_date",
        "a.video_id",
        "u.full_name",
        "v.title",
        "v.faq_pass_percent",
      ])
      .where("a.id", "=", assignmentId)
      .executeTakeFirst(),
  );
  if (!row || row.ambassador_id === actor.id) throw new NotFoundError();
  return row;
}

/** R6 ✎: target date edit (logged). Ideal-day changes later won't overwrite it (Z1 rule 5). */
export async function setTargetDate(
  actor: Actor,
  assignmentId: string,
  target: DateKey,
  requestId: string,
) {
  requireStaff(actor);
  if (scopeOf(actor, "change_target_date") === "none") throw new NotFoundError();
  const row = await assertAssignmentInScope(actor, assignmentId);
  await withSystem(async (tx) => {
    await tx
      .updateTable("learning_assignments")
      .set({
        target_date: target,
        target_overridden_by: actor.id,
        target_overridden_at: new Date(),
      })
      .where("id", "=", assignmentId)
      .execute();
    await audit(tx, {
      actor,
      action: "learning.target_date",
      entityType: "learning_assignment",
      entityId: assignmentId,
      before: { target_date: row.target_date },
      after: { target_date: target },
      requestId,
    });
  });
}

/** R7 drawer: every attempt with the given and correct answers. */
export async function getFaqAttempts(actor: Actor, assignmentId: string) {
  requireStaff(actor);
  const row = await assertAssignmentInScope(actor, assignmentId);
  return withUser(actor, async (tx) => {
    const attempts = await tx
      .selectFrom("faq_attempts")
      .select(["id", "attempt_no", "question_snapshot", "submitted_at", "score_percent", "passed"])
      .where("assignment_id", "=", assignmentId)
      .where("submitted_at", "is not", null)
      .orderBy("attempt_no")
      .execute();
    const answers = attempts.length
      ? await tx
          .selectFrom("faq_attempt_answers")
          .selectAll()
          .where(
            "attempt_id",
            "in",
            attempts.map((a) => a.id),
          )
          .execute()
      : [];
    const grants = await tx
      .selectFrom("faq_attempt_grants as g")
      .innerJoin("users as u", "u.id", "g.granted_by")
      .select(["g.created_at", "g.reason", "u.full_name"])
      .where("g.assignment_id", "=", assignmentId)
      .execute();
    const best = attempts.reduce<(typeof attempts)[number] | null>(
      (b, a) => (!b || (a.score_percent ?? 0) > (b.score_percent ?? 0) ? a : b),
      null,
    );
    return {
      ambassadorName: row.full_name,
      videoTitle: row.title,
      passPercent: row.faq_pass_percent,
      bestAttemptId: best?.id ?? null,
      grants,
      attempts: attempts.map((a) => ({
        id: a.id,
        attemptNo: a.attempt_no,
        submittedAt: a.submitted_at?.toISOString() ?? null,
        score: a.score_percent,
        passed: a.passed,
        questions: (a.question_snapshot as SnapshotQuestion[]).map((q) => {
          const given = answers.find((x) => x.attempt_id === a.id && x.question_id === q.id);
          return {
            prompt: q.prompt,
            isCorrect: given?.is_correct ?? false,
            given: q.options
              .filter((o) => given?.selected_option_ids.includes(o.id))
              .map((o) => o.label),
            correct: q.options.filter((o) => o.correct).map((o) => o.label),
          };
        }),
      })),
    };
  });
}

/** R7 "Allow one more attempt": overrides the retake limit for this Ambassador and video. */
export async function grantAttempt(
  actor: Actor,
  assignmentId: string,
  reason: string | null,
  requestId: string,
) {
  requireStaff(actor);
  const row = await assertAssignmentInScope(actor, assignmentId);
  await withSystem(async (tx) => {
    await tx
      .insertInto("faq_attempt_grants")
      .values({ assignment_id: assignmentId, granted_by: actor.id, reason })
      .execute();
    await notify(tx, {
      userId: row.ambassador_id,
      kind: "faq_grant",
      title: `You have one more try at the questions for “${row.title}”`,
      href: `/learning/${row.video_id}/faq`,
    });
    await audit(tx, {
      actor,
      action: "learning.faq_grant",
      entityType: "learning_assignment",
      entityId: assignmentId,
      after: { reason },
      requestId,
    });
  });
}

/** R7 "Create coaching task" with the wrong answers of the best attempt. */
export async function createCoachingTask(actor: Actor, assignmentId: string, requestId: string) {
  requireStaff(actor);
  const detail = await getFaqAttempts(actor, assignmentId);
  const row = await assertAssignmentInScope(actor, assignmentId);
  const best = detail.attempts.find((a) => a.id === detail.bestAttemptId);
  const wrong = best ? best.questions.filter((q) => !q.isCorrect) : [];
  const owner = await withSystem((tx) =>
    tx
      .selectFrom("ambassador_profiles")
      .select("sales_executive_id")
      .where("user_id", "=", row.ambassador_id)
      .executeTakeFirstOrThrow(),
  );
  await withSystem(async (tx) => {
    const task = await tx
      .insertInto("tasks")
      .values({
        kind: "coaching",
        title: `Coach ${row.full_name}: “${row.title}” FAQ`,
        details: wrong.length
          ? `Wrong answers in the best attempt (${best?.score ?? 0}%):\n${wrong.map((q) => `• ${q.prompt}\n  Gave: ${q.given.join(", ") || "—"} · Right: ${q.correct.join(", ")}`).join("\n")}`
          : "Review the FAQ answers with the Ambassador.",
        ambassador_id: row.ambassador_id,
        owner_id: owner.sales_executive_id,
        due_at: new Date(Date.now() + 2 * 86_400_000),
        created_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await audit(tx, {
      actor,
      action: "task.create_coaching",
      entityType: "task",
      entityId: task.id,
      after: { assignmentId },
      requestId,
    });
  });
}

/**
 * R6/F5.05: reminders. One combined message per Ambassador with the delayed videos (or the
 * next pending one), capped per Ambassador per day. In-app goes straight to the bell;
 * email goes through the outbox; WhatsApp without the Business API returns a click-to-chat
 * link for the sender to open (logged as a WhatsApp reminder).
 */
export async function sendReminders(
  actor: Actor,
  input: { ambassadorIds: string[]; channel: "in_app" | "email" | "whatsapp" },
  requestId: string,
) {
  requireStaff(actor);
  const settings = await getSettings();
  const today = dateKey(new Date(), settings["org.timezone"]);
  const inScope = await withUser(actor, (tx) =>
    tx
      .selectFrom("ambassador_profiles as p")
      .innerJoin("users as u", "u.id", "p.user_id")
      .select(["u.id", "u.full_name", "u.email", "u.mobile_e164", "u.status"])
      .where(
        "p.user_id",
        "in",
        input.ambassadorIds.length ? input.ambassadorIds : ["00000000-0000-0000-0000-000000000000"],
      )
      .execute(),
  );
  const results: {
    ambassadorId: string;
    name: string;
    status: "sent" | "capped" | "nothing_pending" | "no_address";
    whatsappUrl?: string;
  }[] = [];
  for (const amb of inScope) {
    if (amb.status === "suspended") continue;
    const outcome = await withSystem(async (tx) => {
      const cfg = await readSettings(tx);
      await sql`select pg_advisory_xact_lock(hashtext(${`reminder:${amb.id}`}))`.execute(tx);
      const sentToday = await tx
        .selectFrom("learning_reminders")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("ambassador_id", "=", amb.id)
        .where("sent_on", "=", today)
        .executeTakeFirst();
      if (Number(sentToday?.n ?? 0) >= cfg["learning.reminder_cap_per_day"])
        return { status: "capped" as const };
      const pending = await sql<{ id: string; video_id: string; title: string; delay: number }>`
        select a.id, v.id as video_id, v.title, lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) as delay
        from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
        left join lms.watch_progress p on p.assignment_id = a.id
        where a.ambassador_id = ${amb.id} and a.status = 'pending' order by v.sr_no`.execute(tx);
      const delayed = pending.rows.filter((r) => r.delay > 0);
      const items = delayed.length ? delayed : pending.rows.slice(0, 1);
      if (items.length === 0) return { status: "nothing_pending" as const };
      const appUrl = getEnv().APP_URL;
      const links = items
        .map((i) => `• ${i.title}: ${new URL(`/learning/${i.video_id}`, appUrl).toString()}`)
        .join("\n");
      const vars = {
        ambassador: amb.full_name,
        owner: actor.name,
        links,
        video: items[0]?.title ?? "",
      };
      let outboundId: string | null = null;
      let whatsappUrl: string | undefined;
      if (input.channel === "in_app") {
        const msg = await renderTemplate(tx, "learning_reminder", "in_app", vars);
        await notify(tx, {
          userId: amb.id,
          kind: "learning_reminder",
          title: msg.body.slice(0, 160),
          body: items.length > 1 ? `${items.length} videos are waiting for you.` : undefined,
          href: `/learning/${items[0]?.video_id}`,
        });
      } else if (input.channel === "email") {
        const msg = await renderTemplate(tx, "learning_reminder", "email", vars);
        const queued = await enqueueMessage(tx, {
          channel: "email",
          to: amb.email,
          ...(msg.subject ? { subject: msg.subject } : {}),
          body: msg.body,
          templateId: msg.templateId,
          relatedType: "learning_reminder",
          relatedId: amb.id,
          createdBy: actor.id,
          idempotencyKey: `learning_reminder:${amb.id}:${today}:${Date.now()}`,
        });
        outboundId = queued?.id ?? null;
      } else {
        if (!amb.mobile_e164) return { status: "no_address" as const };
        const msg = await renderTemplate(tx, "learning_reminder", "whatsapp", vars);
        whatsappUrl = `https://wa.me/${phoneDigits(amb.mobile_e164)}?text=${encodeURIComponent(msg.body)}`;
      }
      await tx
        .insertInto("learning_reminders")
        .values({
          ambassador_id: amb.id,
          sent_by: actor.id,
          channel: input.channel,
          assignment_ids: items.map((i) => i.id),
          sent_on: today,
          outbound_message_id: outboundId,
        })
        .execute();
      await audit(tx, {
        actor,
        action: "learning.reminder",
        entityType: "user",
        entityId: amb.id,
        after: { channel: input.channel, videos: items.map((i) => i.title) },
        requestId,
      });
      return { status: "sent" as const, ...(whatsappUrl ? { whatsappUrl } : {}) };
    });
    results.push({ ambassadorId: amb.id, name: amb.full_name, ...outcome });
  }
  if (input.channel === "email") kickOutbox();
  if (results.length === 0) throw new NotFoundError();
  return { results };
}

/** Ambassadors in scope with at least one delayed pending video ("Remind all delayed"). */
export async function delayedAmbassadorIds(actor: Actor): Promise<string[]> {
  requireStaff(actor);
  const settings = await getSettings();
  const today = dateKey(new Date(), settings["org.timezone"]);
  return withUser(actor, async (tx) => {
    const res = await sql<{ id: string }>`
      select distinct a.ambassador_id as id from lms.learning_assignments a
      join lms.users u on u.id = a.ambassador_id and u.status <> 'suspended'
      join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
      left join lms.watch_progress p on p.assignment_id = a.id
      where a.status = 'pending' and lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) > 0`.execute(
      tx,
    );
    return res.rows.map((r) => r.id);
  });
}

export type AmbassadorRow = {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  city: string | null;
  joinedOn: DateKey;
  salesExecutive: string;
  completed: number;
  total: number;
  delayedVideos: number;
  maxDelay: number;
  faqAvg: number | null;
  demosSent: number;
  leads: number;
  status: string;
  lastSeenAt: string | null;
};

/** My Ambassadors (02 §5): scoped list with learning and demo numbers. */
export async function listAmbassadors(
  actor: Actor,
  q?: string,
  seId?: string,
): Promise<AmbassadorRow[]> {
  if (!actor.isStaff) throw new NotFoundError();
  const settings = await getSettings();
  const today = dateKey(new Date(), settings["org.timezone"]);
  return withUser(actor, async (tx) => {
    const res = await sql<{
      id: string;
      name: string;
      email: string;
      mobile: string | null;
      city: string | null;
      joined_on: string;
      se: string;
      completed: string;
      total: string;
      delayed: string;
      max_delay: number | null;
      faq_avg: string | null;
      demos: string;
      leads: string;
      status: string;
      last_seen_at: Date | null;
    }>`
      select u.id, u.full_name as name, u.email, u.mobile_e164 as mobile, ap.city, to_char(ap.joined_on, 'YYYY-MM-DD') as joined_on,
        se.full_name as se, u.status, u.last_seen_at,
        (select count(*) from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id and v.status = 'published' where a.ambassador_id = u.id and a.status = 'completed') as completed,
        (select count(*) from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id and v.status = 'published' where a.ambassador_id = u.id) as total,
        (select count(*) from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
           left join lms.watch_progress p on p.assignment_id = a.id
           where a.ambassador_id = u.id and a.status = 'pending' and lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date) > 0) as delayed,
        (select max(lms.delay_days(a.target_date, p.watched_on, a.status, ${today}::date)) from lms.learning_assignments a
           left join lms.watch_progress p on p.assignment_id = a.id where a.ambassador_id = u.id and a.status = 'pending') as max_delay,
        (select round(avg(best))::text from (select max(f.score_percent) as best from lms.faq_attempts f join lms.learning_assignments a on a.id = f.assignment_id
           where a.ambassador_id = u.id and f.submitted_at is not null group by f.assignment_id) b) as faq_avg,
        (select count(*) from lms.tracked_links k join lms.share_batches b on b.id = k.share_batch_id where b.sender_id = u.id) as demos,
        (select count(*) from lms.leads l where l.introducer_id = u.id) as leads
      from lms.ambassador_profiles ap
      join lms.users u on u.id = ap.user_id
      join lms.users se on se.id = ap.sales_executive_id
      where (${q ?? null}::text is null or u.full_name ilike '%' || ${q ?? null}::text || '%' or u.email::text ilike '%' || ${q ?? null}::text || '%')
        and (${seId ?? null}::uuid is null or ap.sales_executive_id = ${seId ?? null}::uuid)
      order by u.full_name`.execute(tx);
    return res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      mobile: r.mobile,
      city: r.city,
      joinedOn: r.joined_on,
      salesExecutive: r.se,
      completed: Number(r.completed),
      total: Number(r.total),
      delayedVideos: Number(r.delayed),
      maxDelay: Number(r.max_delay ?? 0),
      faqAvg: r.faq_avg === null ? null : Number(r.faq_avg),
      demosSent: Number(r.demos),
      leads: Number(r.leads),
      status: r.status,
      lastSeenAt: r.last_seen_at ? r.last_seen_at.toISOString() : null,
    }));
  });
}

export function isManagerOrAdmin(actor: Actor): boolean {
  return hasRole(actor, "sales_manager", "admin");
}
