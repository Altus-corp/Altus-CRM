import "server-only";
import { sql } from "kysely";
import type { Settings } from "@lms/config/settings-defaults";
import { getSettings, readSettings } from "@lms/lib/server/settings";
import type { Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem, withUser, type Tx } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { dateKey, type DateKey } from "@lms/lib/shared/dates";
import { NotFoundError, RuleViolationError, ValidationError } from "@lms/lib/shared/errors";
import { playbackUrl, thumbnailUrls } from "@lms/features/media/services/media";
import {
  attemptsAllowed,
  gradeAttempt,
  missingAnswers,
  shuffle,
  toPublicQuestions,
  type SnapshotQuestion,
} from "../domain/faq";
import { dayNumber, isCompleted, lockedIds } from "../domain/progress";
import { computeWatchUpdate } from "../domain/watch";

/**
 * My learning (A1–A4) for whoever is assigned a path. Every DTO here is the **Ambassador
 * DTO**: target date, delay, reminders and FAQ scores are never selected (cover Rule 3).
 */

export type FaqState = "not_required" | "locked" | "available" | "done" | "passed" | "no_attempts";

export type MyLearningRow = {
  assignmentId: string;
  videoId: string;
  srNo: number;
  title: string;
  description: string;
  subject: string | null;
  tags: string[];
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  idealDate: DateKey;
  watchPercent: number;
  lastPosition: number;
  watchedOn: string | null;
  completed: boolean;
  completedAt: string | null;
  faqDone: boolean;
  faqState: FaqState;
  questionCount: number;
  locked: boolean;
};

type RawRow = {
  assignment_id: string;
  video_id: string;
  sr_no: number;
  title: string;
  description: string;
  subject: string | null;
  tags: string[];
  duration_seconds: number | null;
  thumbnail_path: string | null;
  ideal_date: string;
  status: "pending" | "completed";
  completed_at: Date | null;
  is_required: boolean;
  seq: boolean;
  faq_required: boolean;
  faq_retakes: number;
  watch_percent: number | null;
  last_position: number | null;
  watched_on: Date | null;
  question_count: number;
  attempts_submitted: string;
  passed: boolean;
  grants: string;
};

async function loadPlan(tx: Tx, userId: string): Promise<RawRow[]> {
  const res = await sql<RawRow>`
    select a.id as assignment_id, v.id as video_id, v.sr_no, v.title, v.description, s.name as subject,
      coalesce((select array_agg(t.name order by t.name) from lms.learning_video_tags vt join lms.tags t on t.id = vt.tag_id where vt.video_id = v.id), '{}') as tags,
      m.duration_seconds, m.thumbnail_path, to_char(a.ideal_date, 'YYYY-MM-DD') as ideal_date, a.status, a.completed_at,
      v.is_required, coalesce(v.sequential_lock, lp.sequential_default) as seq, v.faq_required, v.faq_retakes,
      p.watch_percent, p.last_position, p.watched_on,
      lms.faq_question_count(v.id) as question_count,
      (select count(*) from lms.faq_attempts f where f.assignment_id = a.id and f.submitted_at is not null) as attempts_submitted,
      exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.passed) as passed,
      (select count(*) from lms.faq_attempt_grants g where g.assignment_id = a.id) as grants
    from lms.learning_assignments a
    join lms.learning_videos v on v.id = a.video_id and v.status = 'published'
    join lms.learning_paths lp on lp.id = v.path_id
    left join lms.subjects s on s.id = v.subject_id
    left join lms.learning_video_versions ver on ver.id = v.current_version_id
    left join lms.media_assets m on m.id = ver.media_asset_id
    left join lms.watch_progress p on p.assignment_id = a.id
    where a.ambassador_id = ${userId}
    order by v.sr_no`.execute(tx);
  return res.rows;
}

function toRows(raw: RawRow[], settings: Settings, thumbs: Map<string, string>): MyLearningRow[] {
  const threshold = settings["learning.watch_threshold_percent"];
  const locked = lockedIds(
    raw.map((r) => ({
      assignmentId: r.assignment_id,
      videoId: r.video_id,
      srNo: r.sr_no,
      isRequired: r.is_required,
      sequentialLock: r.seq,
      completed: r.status === "completed",
    })),
  );
  return raw.map((r) => {
    const submitted = Number(r.attempts_submitted);
    const allowed = attemptsAllowed(r.faq_retakes, Number(r.grants));
    const watched = (r.watch_percent ?? 0) >= threshold || r.watched_on !== null;
    let faqState: FaqState;
    if (!r.faq_required || r.question_count === 0) faqState = "not_required";
    else if (r.passed) faqState = "passed";
    else if (!watched) faqState = "locked";
    else if (submitted >= allowed) faqState = "no_attempts";
    else if (submitted > 0) faqState = "done";
    else faqState = "available";
    return {
      assignmentId: r.assignment_id,
      videoId: r.video_id,
      srNo: r.sr_no,
      title: r.title,
      description: r.description,
      subject: r.subject,
      tags: r.tags ?? [],
      durationSeconds: r.duration_seconds,
      thumbnailUrl: r.thumbnail_path ? (thumbs.get(r.thumbnail_path) ?? null) : null,
      idealDate: r.ideal_date,
      watchPercent: r.watch_percent ?? 0,
      lastPosition: r.last_position ?? 0,
      watchedOn: r.watched_on ? r.watched_on.toISOString() : null,
      completed: r.status === "completed",
      completedAt: r.completed_at ? r.completed_at.toISOString() : null,
      faqDone: submitted > 0,
      faqState,
      questionCount: r.question_count,
      locked: locked.has(r.video_id),
    };
  });
}

export async function getMyLearning(actor: Actor) {
  const settings = await getSettings();
  const { raw, profile } = await withUser(actor, async (tx) => ({
    raw: await loadPlan(tx, actor.id),
    profile: await tx
      .selectFrom("ambassador_profiles")
      .select(["joined_on"])
      .where("user_id", "=", actor.id)
      .executeTakeFirst(),
  }));
  const thumbs = await thumbnailUrls(raw.map((r) => r.thumbnail_path));
  const rows = toRows(raw, settings, thumbs);
  const today = dateKey(new Date(), settings["org.timezone"]);
  const pending = rows.filter((r) => !r.completed);
  const required = rows.filter((_r, i) => raw[i]?.is_required);
  const upNext = pending.slice(0, settings["learning.up_next_count"]);
  const nextIdeal = pending.reduce<MyLearningRow | null>(
    (best, r) => (!best || r.idealDate < best.idealDate ? r : best),
    null,
  );
  return {
    rows,
    upNext,
    settings: {
      upNextCount: settings["learning.up_next_count"],
      threshold: settings["learning.watch_threshold_percent"],
    },
    summary: {
      completedRequired: required.filter((r) => r.completed).length,
      totalRequired: required.length,
      completed: rows.filter((r) => r.completed).length,
      total: rows.length,
      faqsDone: rows.filter((r) => r.faqDone).length,
      watched: rows.filter((r) => r.watchedOn !== null).length,
      nextIdeal: nextIdeal ? { date: nextIdeal.idealDate, title: nextIdeal.title } : null,
      dayNumber: profile ? dayNumber(profile.joined_on, today) : null,
      joinedOn: profile?.joined_on ?? null,
      pending: pending.length,
    },
  };
}

/** A3 view model. 404 if the video isn't in my plan; VIDEO_LOCKED if sequentially locked. */
export async function getPlayer(actor: Actor, videoId: string) {
  const settings = await getSettings();
  const data = await withUser(actor, async (tx) => {
    const raw = await loadPlan(tx, actor.id);
    const current = raw.find((r) => r.video_id === videoId);
    if (!current) return null;
    const media = await tx
      .selectFrom("learning_videos as v")
      .innerJoin("learning_video_versions as ver", "ver.id", "v.current_version_id")
      .innerJoin("media_assets as m", "m.id", "ver.media_asset_id")
      .select([
        "m.provider",
        "m.provider_ref",
        "m.duration_seconds",
        "m.captions_path",
        "ver.id as version_id",
      ])
      .where("v.id", "=", videoId)
      .executeTakeFirst();
    const notes = await tx
      .selectFrom("learning_notes")
      .select(["body", "updated_at"])
      .where("ambassador_id", "=", actor.id)
      .where("video_id", "=", videoId)
      .executeTakeFirst();
    const furthest = await tx
      .selectFrom("watch_progress")
      .select("furthest_second")
      .where("assignment_id", "=", current.assignment_id)
      .executeTakeFirst();
    return { raw, media, notes, furthest: furthest?.furthest_second ?? 0 };
  });
  if (!data) throw new NotFoundError("This video isn't in your learning plan.");
  const thumbs = await thumbnailUrls(data.raw.map((r) => r.thumbnail_path));
  const rows = toRows(data.raw, settings, thumbs);
  const index = rows.findIndex((r) => r.videoId === videoId);
  const row = rows[index] as MyLearningRow;
  if (row.locked) {
    throw new RuleViolationError(
      "VIDEO_LOCKED",
      "Finish the earlier videos first. This path is sequential.",
    );
  }
  const url = data.media ? await playbackUrl(data.media) : null;
  return {
    row,
    position: index + 1,
    total: rows.length,
    playbackUrl: url,
    captionsUrl: null as string | null,
    furthestSecond: data.furthest,
    notes: data.notes?.body ?? "",
    notesUpdatedAt: data.notes?.updated_at?.toISOString() ?? null,
    upNext: rows.filter((r) => !r.completed && r.videoId !== videoId).slice(0, 3),
    rules: {
      threshold: settings["learning.watch_threshold_percent"],
      maxRate: settings["learning.max_playback_rate"],
    },
    watermark: `${actor.name}${actor.mobile ? ` · ${actor.mobile}` : ""}`,
  };
}

async function loadAssignment(tx: Tx, actor: Actor, videoId: string) {
  const a = await tx
    .selectFrom("learning_assignments as a")
    .innerJoin("learning_videos as v", "v.id", "a.video_id")
    .innerJoin("learning_video_versions as ver", "ver.id", "v.current_version_id")
    .innerJoin("media_assets as m", "m.id", "ver.media_asset_id")
    .select([
      "a.id",
      "a.status",
      "a.ambassador_id",
      "v.id as video_id",
      "v.title",
      "v.sr_no",
      "v.faq_required",
      "v.faq_pass_percent",
      "v.faq_retakes",
      "v.faq_shuffle",
      "v.status as video_status",
      "m.duration_seconds",
    ])
    .where("a.ambassador_id", "=", actor.id)
    .where("a.video_id", "=", videoId)
    .executeTakeFirst();
  if (!a || a.video_status !== "published")
    throw new NotFoundError("This video isn't in your learning plan.");
  return a;
}

async function completeIfDone(
  tx: Tx,
  settings: Settings,
  assignmentId: string,
  videoId: string,
): Promise<boolean> {
  const state = await sql<{
    watched: boolean;
    faq_required: boolean;
    q: number;
    submitted: boolean;
    passed: boolean;
    status: string;
  }>`
    select p.watched_on is not null as watched, v.faq_required, lms.faq_question_count(v.id) as q,
      exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.submitted_at is not null) as submitted,
      exists (select 1 from lms.faq_attempts f where f.assignment_id = a.id and f.passed) as passed, a.status
    from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id
    left join lms.watch_progress p on p.assignment_id = a.id
    where a.id = ${assignmentId}`.execute(tx);
  const s = state.rows[0];
  if (!s || s.status === "completed") return false;
  const done = isCompleted({
    watched: s.watched,
    faqRequired: s.faq_required,
    hasQuestions: s.q > 0,
    submitted: s.submitted,
    passed: s.passed,
    unlockAfterPass: settings["learning.unlock_after_faq_pass"],
  });
  if (!done) return false;
  await tx
    .updateTable("learning_assignments")
    .set({ status: "completed", completed_at: new Date() })
    .where("id", "=", assignmentId)
    .execute();
  // F5.10: the delay closes when the video is done; its escalation resolves automatically.
  await tx
    .updateTable("escalations")
    .set({ resolved_at: new Date(), resolution: "Video completed" })
    .where("kind", "=", "learning_delay")
    .where("subject_id", "=", assignmentId)
    .where("resolved_at", "is", null)
    .execute();
  void videoId;
  return true;
}

export type HeartbeatInput = {
  sessionId: string;
  seq: number;
  position: number;
  furthest: number;
  rate?: number | undefined;
  device?: Record<string, string> | undefined;
};

/** POST …/heartbeat (05 §6). Out-of-order and duplicate beats are harmless. */
export async function recordHeartbeat(actor: Actor, videoId: string, beat: HeartbeatInput) {
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const a = await loadAssignment(tx, actor, videoId);
    if (!a.duration_seconds)
      throw new RuleViolationError("NO_MEDIA", "This video has no playable file.");

    const session = await tx
      .selectFrom("watch_sessions")
      .select(["id", "assignment_id", "last_seq"])
      .where("id", "=", beat.sessionId)
      .forUpdate()
      .executeTakeFirst();
    if (session && session.assignment_id !== a.id)
      throw new ValidationError({ sessionId: ["Unknown session."] });
    if (!session) {
      await tx
        .insertInto("watch_sessions")
        .values({ id: beat.sessionId, assignment_id: a.id, device: jsonb(beat.device ?? {}) })
        .execute();
    }
    await tx
      .insertInto("watch_progress")
      .values({ assignment_id: a.id })
      .onConflict((oc) => oc.column("assignment_id").doNothing())
      .execute();
    const progress = await tx
      .selectFrom("watch_progress")
      .selectAll()
      .where("assignment_id", "=", a.id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    const now = new Date();
    const result = computeWatchUpdate(
      {
        furthestSecond: progress.furthest_second,
        lastPosition: progress.last_position,
        watchPercent: progress.watch_percent,
        lastSeq: session?.last_seq ?? 0,
        lastAcceptedAt: progress.last_accepted_at,
        watchedOn: progress.watched_on,
      },
      { seq: beat.seq, position: beat.position, furthest: beat.furthest },
      now,
      {
        durationSeconds: a.duration_seconds,
        maxRate: settings["learning.max_playback_rate"],
        thresholdPercent: settings["learning.watch_threshold_percent"],
      },
    );
    let completed = a.status === "completed";
    if (result.accepted) {
      const s = result.state;
      const gained = Math.max(0, s.furthestSecond - progress.furthest_second);
      await tx
        .updateTable("watch_progress")
        .set({
          furthest_second: s.furthestSecond,
          last_position: s.lastPosition,
          watch_percent: s.watchPercent,
          watched_seconds: progress.watched_seconds + gained,
          watched_on: s.watchedOn,
          last_accepted_at: s.lastAcceptedAt,
          updated_at: now,
        })
        .where("assignment_id", "=", a.id)
        .execute();
      await tx
        .updateTable("watch_sessions")
        .set({ last_seq: beat.seq, last_heartbeat_at: now, ended_furthest: s.lastPosition })
        .where("id", "=", beat.sessionId)
        .execute();
      if (gained > 0) {
        // R6 "reminders … led to a watch": the latest reminder within 2 days that included this video.
        await sql`
          update lms.learning_reminders set led_to_watch_at = ${now}
          where ambassador_id = ${actor.id} and led_to_watch_at is null
            and ${a.id}::uuid = any(assignment_ids) and created_at > ${new Date(now.getTime() - 2 * 86_400_000)}`.execute(
          tx,
        );
      }
      if (result.becameWatched)
        completed = (await completeIfDone(tx, settings, a.id, a.video_id)) || completed;
    }
    const s = result.state;
    return {
      accepted: result.accepted,
      furthestSecond: s.furthestSecond,
      watchPercent: s.watchPercent,
      watched: s.watchedOn !== null,
      completed,
    };
  });
}

export async function saveNotes(actor: Actor, videoId: string, body: string) {
  await withSystem(async (tx) => {
    await loadAssignment(tx, actor, videoId);
    await tx
      .insertInto("learning_notes")
      .values({ ambassador_id: actor.id, video_id: videoId, body, updated_at: new Date() })
      .onConflict((oc) =>
        oc.columns(["ambassador_id", "video_id"]).doUpdateSet({ body, updated_at: new Date() }),
      )
      .execute();
  });
}

/** POST …/faq-attempts: start (or resume) an attempt → questions without answers. */
export async function startFaqAttempt(actor: Actor, videoId: string) {
  return withSystem(async (tx) => {
    const a = await loadAssignment(tx, actor, videoId);
    const progress = await tx
      .selectFrom("watch_progress")
      .select(["watched_on", "watch_percent"])
      .where("assignment_id", "=", a.id)
      .executeTakeFirst();
    if (!progress?.watched_on) {
      throw new RuleViolationError(
        "FAQ_LOCKED",
        "Watch at least 90% of the video to unlock the questions.",
      );
    }
    const open = await tx
      .selectFrom("faq_attempts")
      .select(["id", "attempt_no", "question_snapshot"])
      .where("assignment_id", "=", a.id)
      .where("submitted_at", "is", null)
      .executeTakeFirst();
    const counts = await sql<{ submitted: string; passed: boolean; grants: string }>`
      select (select count(*) from lms.faq_attempts where assignment_id = ${a.id} and submitted_at is not null) as submitted,
             exists (select 1 from lms.faq_attempts where assignment_id = ${a.id} and passed) as passed,
             (select count(*) from lms.faq_attempt_grants where assignment_id = ${a.id}) as grants`.execute(
      tx,
    );
    const c = counts.rows[0];
    const allowed = attemptsAllowed(a.faq_retakes, Number(c?.grants ?? 0));
    const used = Number(c?.submitted ?? 0);
    const base = {
      videoTitle: a.title,
      watchPercent: progress.watch_percent,
      attemptsAllowed: allowed,
      passPercent: a.faq_pass_percent,
    };
    if (open) {
      return {
        ...base,
        attemptId: open.id,
        attemptNo: open.attempt_no,
        questions: toPublicQuestions(open.question_snapshot as SnapshotQuestion[]),
      };
    }
    if (used >= allowed) {
      throw new RuleViolationError(
        "NO_ATTEMPTS_LEFT",
        "You've used all your attempts. Your Sales Executive will help you with this one.",
      );
    }
    const questions = await tx
      .selectFrom("faq_questions")
      .select(["id", "type", "prompt", "explanation"])
      .where("video_id", "=", videoId)
      .where("active", "=", true)
      .orderBy("position")
      .execute();
    if (questions.length === 0)
      throw new RuleViolationError("NO_FAQ", "This video has no questions.");
    const options = await tx
      .selectFrom("faq_options")
      .select(["id", "question_id", "label", "is_correct"])
      .where(
        "question_id",
        "in",
        questions.map((q) => q.id),
      )
      .orderBy("position")
      .execute();
    const attemptId = crypto.randomUUID();
    let snapshot: SnapshotQuestion[] = questions.map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      explanation: q.explanation,
      options: options
        .filter((o) => o.question_id === q.id)
        .map((o) => ({ id: o.id, label: o.label, correct: o.is_correct })),
    }));
    if (a.faq_shuffle) {
      snapshot = shuffle(snapshot, attemptId).map((q) =>
        q.type === "true_false" ? q : { ...q, options: shuffle(q.options, `${attemptId}:${q.id}`) },
      );
    }
    await tx
      .insertInto("faq_attempts")
      .values({
        id: attemptId,
        assignment_id: a.id,
        attempt_no: used + 1,
        question_snapshot: jsonb(snapshot),
      })
      .execute();
    return { ...base, attemptId, attemptNo: used + 1, questions: toPublicQuestions(snapshot) };
  });
}

/** POST …/faq-attempts/{id}/submit ⟳: grade server-side (A4 rules 2–6). */
export async function submitFaqAttempt(
  actor: Actor,
  videoId: string,
  attemptId: string,
  answers: Record<string, string[]>,
) {
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const a = await loadAssignment(tx, actor, videoId);
    const attempt = await tx
      .selectFrom("faq_attempts")
      .selectAll()
      .where("id", "=", attemptId)
      .where("assignment_id", "=", a.id)
      .forUpdate()
      .executeTakeFirst();
    if (!attempt) throw new NotFoundError("Attempt not found.");
    if (attempt.submitted_at)
      throw new RuleViolationError("ALREADY_SUBMITTED", "This attempt was already submitted.");
    const snapshot = attempt.question_snapshot as SnapshotQuestion[];
    const missing = missingAnswers(snapshot, answers);
    if (missing.length)
      throw new ValidationError(
        Object.fromEntries(missing.map((id) => [id, ["Answer this question."]])),
        "Answer every question.",
      );

    const grade = gradeAttempt(snapshot, answers, a.faq_pass_percent);
    await tx
      .updateTable("faq_attempts")
      .set({ submitted_at: new Date(), score_percent: grade.scorePercent, passed: grade.passed })
      .where("id", "=", attemptId)
      .execute();
    await tx
      .insertInto("faq_attempt_answers")
      .values(
        grade.questions.map((q) => ({
          attempt_id: attemptId,
          question_id: q.questionId,
          selected_option_ids: q.selected,
          is_correct: q.isCorrect,
        })),
      )
      .execute();

    const completed = await completeIfDone(tx, settings, a.id, videoId);
    const grants = await tx
      .selectFrom("faq_attempt_grants")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("assignment_id", "=", a.id)
      .executeTakeFirst();
    const allowed = attemptsAllowed(a.faq_retakes, Number(grants?.n ?? 0));
    const attemptsLeft = Math.max(0, allowed - attempt.attempt_no);

    if (!grade.passed) {
      const profile = await tx
        .selectFrom("ambassador_profiles")
        .select("sales_executive_id")
        .where("user_id", "=", actor.id)
        .executeTakeFirst();
      if (profile) {
        // F4.11: the SE is alerted to coach; after the last retake a coaching task is created.
        await notify(tx, {
          userId: profile.sales_executive_id,
          kind: "low_faq",
          title: `${actor.name} scored below the pass mark on “${a.title}”`,
          body:
            attemptsLeft > 0
              ? `${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} left.`
              : "No attempts left. A coaching task was created.",
          href: `/tracker?ambassador=${actor.id}`,
          dedupeKey: `low_faq:${attemptId}`,
        });
        if (attemptsLeft === 0) {
          const wrong = grade.questions
            .filter((q) => !q.isCorrect)
            .map((q) => `• ${q.prompt}`)
            .join("\n");
          await tx
            .insertInto("tasks")
            .values({
              kind: "coaching",
              title: `Coach ${actor.name}: “${a.title}” FAQ`,
              details: `Best attempts are below the ${a.faq_pass_percent}% pass mark. Questions answered wrongly:\n${wrong}`,
              ambassador_id: actor.id,
              owner_id: profile.sales_executive_id,
              due_at: new Date(Date.now() + 2 * 86_400_000),
              source_type: "learning_assignment",
              source_id: a.id,
            })
            .onConflict((oc) => oc.doNothing())
            .execute();
        }
      }
    }

    let nextVideo: { id: string; title: string } | null = null;
    if (completed) {
      const next = await sql<{ id: string; title: string }>`
        select v.id, v.title from lms.learning_assignments x join lms.learning_videos v on v.id = x.video_id
        where x.ambassador_id = ${actor.id} and x.status = 'pending' and v.status = 'published'
        order by v.sr_no limit 1`.execute(tx);
      nextVideo = next.rows[0] ?? null;
    }
    const showAnswers =
      settings["learning.show_answers"] === "always" || grade.passed || attemptsLeft === 0;
    return {
      faqDone: true,
      passed: grade.passed,
      completed,
      attemptsLeft,
      // A4 rule 5: right/wrong and explanations, not the %, unless "show own score" is on.
      score: settings["learning.show_own_faq_score"] ? grade.scorePercent : null,
      questions: grade.questions.map((q) => ({
        questionId: q.questionId,
        prompt: q.prompt,
        isCorrect: q.isCorrect,
        selected: q.selected,
        correctOptionIds: showAnswers ? q.correctOptionIds : null,
        explanation: showAnswers ? q.explanation : null,
      })),
      nextVideo,
    };
  });
}

/** Today in the org time zone (helper for pages). */
export async function todayKey(): Promise<DateKey> {
  const settings = await getSettings();
  return dateKey(new Date(), settings["org.timezone"]);
}
