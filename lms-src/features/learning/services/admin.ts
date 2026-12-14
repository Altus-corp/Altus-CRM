import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import type { Actor } from "@lms/lib/server/auth";
import { withSystem, withUser, type Tx } from "@lms/lib/server/db";
import {
  ConflictError,
  NotFoundError,
  RuleViolationError,
  ValidationError,
} from "@lms/lib/shared/errors";
import { dropOffs } from "@lms/features/analytics/services/rollup";
import { readSettings } from "@lms/lib/server/settings";
import { faqProblems } from "../domain/faq";
import { ensurePlanForVideo, recalcIdealDates } from "./plan";

/**
 * Learning content manager (Z1, Z2, F1). Admin edits; a Manager with "View" reads.
 */

export const videoFieldsSchema = z.object({
  title: z.string().trim().min(2, "Enter a name.").max(160),
  description: z.string().trim().max(2000).default(""),
  subjectId: z.uuid().nullable().optional(),
  tagIds: z.array(z.uuid()).max(10).default([]),
  idealDay: z.coerce.number().int().min(0, "Day 0 or later.").max(365),
  isRequired: z.boolean().default(true),
  sequentialLock: z.enum(["path", "on", "off"]).default("path"),
});

export const faqSchema = z.object({
  faqRequired: z.boolean(),
  passPercent: z.coerce.number().int().min(0).max(100),
  retakes: z.coerce.number().int().min(0).max(20),
  shuffle: z.boolean(),
  questions: z
    .array(
      z.object({
        id: z.uuid().optional(),
        type: z.enum(["single", "multiple", "true_false"]),
        prompt: z.string().trim().min(3, "Enter the question.").max(500),
        explanation: z.string().trim().max(1000).default(""),
        options: z
          .array(
            z.object({
              label: z.string().trim().min(1, "Enter the option.").max(300),
              correct: z.boolean(),
            }),
          )
          .min(2, "Add at least two options.")
          .max(8),
      }),
    )
    .max(30),
});

async function defaultPathId(tx: Tx): Promise<string> {
  const path = await tx
    .selectFrom("learning_paths")
    .select("id")
    .where("audience", "=", "ambassador")
    .where("is_default", "=", true)
    .executeTakeFirstOrThrow();
  return path.id;
}

export async function listLearningContent(actor: Actor) {
  const data = await listContent(actor);
  // Highest drop-off (08 §2) reads the nightly rollup plus live sessions (system role).
  const top = await withSystem(
    async (tx) => (await dropOffs(tx, (await readSettings(tx))["org.timezone"]))[0] ?? null,
  );
  return {
    ...data,
    kpis: {
      ...data.kpis,
      dropOff: top
        ? { title: top.title, srNo: top.srNo, atSeconds: top.bucketSecond, percent: top.percent }
        : null,
    },
  };
}

async function listContent(actor: Actor) {
  return withUser(actor, async (tx) => {
    const pathId = await defaultPathId(tx);
    const path = await tx
      .selectFrom("learning_paths")
      .selectAll()
      .where("id", "=", pathId)
      .executeTakeFirstOrThrow();
    const rows = await sql<{
      id: string;
      sr_no: number;
      title: string;
      subject: string | null;
      tags: string[];
      duration_seconds: number | null;
      ideal_day: number;
      faq_count: string;
      faq_pass_percent: number;
      faq_required: boolean;
      status: "draft" | "published" | "archived";
      completed: string;
      due_by_now: string;
      version: number | null;
    }>`
      select v.id, v.sr_no, v.title, s.name as subject,
        coalesce((select array_agg(t.name order by t.name) from lms.learning_video_tags vt join lms.tags t on t.id = vt.tag_id where vt.video_id = v.id), '{}') as tags,
        m.duration_seconds, v.ideal_day, v.faq_pass_percent, v.faq_required, v.status, ver.version,
        (select count(*) from lms.faq_questions q where q.video_id = v.id and q.active) as faq_count,
        (select count(*) from lms.learning_assignments a where a.video_id = v.id and a.status = 'completed') as completed,
        (select count(*) from lms.learning_assignments a where a.video_id = v.id and a.ideal_date <= (now() at time zone 'Asia/Kolkata')::date) as due_by_now
      from lms.learning_videos v
      left join lms.subjects s on s.id = v.subject_id
      left join lms.learning_video_versions ver on ver.id = v.current_version_id
      left join lms.media_assets m on m.id = ver.media_asset_id
      where v.path_id = ${pathId}
      order by (v.status = 'archived'), v.sr_no`.execute(tx);

    const live = rows.rows.filter((r) => r.status !== "archived");
    return {
      path: { id: path.id, name: path.name, sequentialDefault: path.sequential_default },
      rows: rows.rows.map((r) => ({
        id: r.id,
        srNo: r.sr_no,
        title: r.title,
        subject: r.subject,
        tags: r.tags,
        durationSeconds: r.duration_seconds,
        idealDay: r.ideal_day,
        faqCount: Number(r.faq_count),
        faqRequired: r.faq_required,
        passPercent: r.faq_pass_percent,
        status: r.status,
        version: r.version,
        completed: Number(r.completed),
        dueByNow: Number(r.due_by_now),
      })),
      kpis: {
        published: live.filter((r) => r.status === "published").length,
        drafts: live.filter((r) => r.status === "draft").length,
        pathSeconds: live
          .filter((r) => r.status === "published")
          .reduce((s, r) => s + (r.duration_seconds ?? 0), 0),
        faqQuestions: live.reduce((s, r) => s + Number(r.faq_count), 0),
        avgPass: live.length
          ? Math.round(live.reduce((s, r) => s + r.faq_pass_percent, 0) / live.length)
          : null,
      },
    };
  });
}

export async function getLearningVideoForEdit(actor: Actor, videoId: string) {
  return withUser(actor, async (tx) => {
    const v = await tx
      .selectFrom("learning_videos as v")
      .leftJoin("learning_video_versions as ver", "ver.id", "v.current_version_id")
      .leftJoin("media_assets as m", "m.id", "ver.media_asset_id")
      .select([
        "v.id",
        "v.sr_no",
        "v.title",
        "v.description",
        "v.subject_id",
        "v.ideal_day",
        "v.is_required",
        "v.sequential_lock",
        "v.faq_required",
        "v.faq_pass_percent",
        "v.faq_retakes",
        "v.faq_shuffle",
        "v.status",
        "v.updated_at",
        "ver.version",
        "ver.require_rewatch",
        "m.id as media_id",
        "m.provider",
        "m.provider_ref",
        "m.duration_seconds",
        "m.thumbnail_path",
      ])
      .where("v.id", "=", videoId)
      .executeTakeFirst();
    if (!v) throw new NotFoundError("Video not found.");
    const tags = await tx
      .selectFrom("learning_video_tags")
      .select("tag_id")
      .where("video_id", "=", videoId)
      .execute();
    const questions = await tx
      .selectFrom("faq_questions")
      .select(["id", "type", "prompt", "explanation", "position"])
      .where("video_id", "=", videoId)
      .where("active", "=", true)
      .orderBy("position")
      .execute();
    const options = questions.length
      ? await tx
          .selectFrom("faq_options")
          .select(["question_id", "label", "is_correct", "position"])
          .where(
            "question_id",
            "in",
            questions.map((q) => q.id),
          )
          .orderBy("position")
          .execute()
      : [];
    const versions = await tx
      .selectFrom("learning_video_versions as ver")
      .leftJoin("users as u", "u.id", "ver.published_by")
      .select(["ver.version", "ver.published_at", "ver.require_rewatch", "u.full_name"])
      .where("ver.video_id", "=", videoId)
      .orderBy("ver.version", "desc")
      .execute();
    return {
      ...v,
      tagIds: tags.map((t) => t.tag_id),
      questions: questions.map((q) => ({
        id: q.id,
        type: q.type,
        prompt: q.prompt,
        explanation: q.explanation,
        options: options
          .filter((o) => o.question_id === q.id)
          .map((o) => ({ label: o.label, correct: o.is_correct })),
      })),
      versions,
    };
  });
}

export async function createLearningVideo(
  actor: Actor,
  input: z.output<typeof videoFieldsSchema>,
  requestId: string,
) {
  return withSystem(async (tx) => {
    const pathId = await defaultPathId(tx);
    await sql`select pg_advisory_xact_lock(hashtext(${`sr:${pathId}`}))`.execute(tx);
    const max = await tx
      .selectFrom("learning_videos")
      .select((eb) => eb.fn.max("sr_no").as("max"))
      .where("path_id", "=", pathId)
      .executeTakeFirst();
    const row = await tx
      .insertInto("learning_videos")
      .values({
        path_id: pathId,
        sr_no: Number(max?.max ?? 0) + 1,
        title: input.title,
        description: input.description,
        subject_id: input.subjectId ?? null,
        ideal_day: input.idealDay,
        is_required: input.isRequired,
        sequential_lock: input.sequentialLock === "path" ? null : input.sequentialLock === "on",
        created_by: actor.id,
        updated_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    if (input.tagIds.length) {
      await tx
        .insertInto("learning_video_tags")
        .values(input.tagIds.map((t) => ({ video_id: row.id, tag_id: t })))
        .execute();
    }
    await audit(tx, {
      actor,
      action: "learning_video.create",
      entityType: "learning_video",
      entityId: row.id,
      after: input,
      requestId,
    });
    return row;
  });
}

export async function updateLearningVideo(
  actor: Actor,
  videoId: string,
  input: z.output<typeof videoFieldsSchema>,
  requestId: string,
) {
  await withSystem(async (tx) => {
    const before = await tx
      .selectFrom("learning_videos")
      .selectAll()
      .where("id", "=", videoId)
      .forUpdate()
      .executeTakeFirst();
    if (!before) throw new NotFoundError("Video not found.");
    if (before.status === "archived")
      throw new RuleViolationError("ARCHIVED", "This video is archived.");
    await tx
      .updateTable("learning_videos")
      .set({
        title: input.title,
        description: input.description,
        subject_id: input.subjectId ?? null,
        ideal_day: input.idealDay,
        is_required: input.isRequired,
        sequential_lock: input.sequentialLock === "path" ? null : input.sequentialLock === "on",
        updated_by: actor.id,
      })
      .where("id", "=", videoId)
      .execute();
    await tx.deleteFrom("learning_video_tags").where("video_id", "=", videoId).execute();
    if (input.tagIds.length) {
      await tx
        .insertInto("learning_video_tags")
        .values(input.tagIds.map((t) => ({ video_id: videoId, tag_id: t })))
        .execute();
    }
    if (before.ideal_day !== input.idealDay) await recalcIdealDates(tx, videoId);
    await audit(tx, {
      actor,
      action: "learning_video.update",
      entityType: "learning_video",
      entityId: videoId,
      before,
      after: input,
      requestId,
    });
  });
}

/** Attach new media: a new version. Published videos switch at once (Z1 rule 6). */
export async function setLearningVideoMedia(
  actor: Actor,
  videoId: string,
  input: { mediaAssetId: string; requireRewatch: boolean },
  requestId: string,
) {
  await withSystem(async (tx) => {
    const video = await tx
      .selectFrom("learning_videos")
      .selectAll()
      .where("id", "=", videoId)
      .forUpdate()
      .executeTakeFirst();
    if (!video) throw new NotFoundError("Video not found.");
    const media = await tx
      .selectFrom("media_assets")
      .select(["id", "status"])
      .where("id", "=", input.mediaAssetId)
      .executeTakeFirst();
    if (!media || media.status !== "ready")
      throw new ValidationError({ mediaAssetId: ["The video isn't ready."] });
    const last = await tx
      .selectFrom("learning_video_versions")
      .select((eb) => eb.fn.max("version").as("v"))
      .where("video_id", "=", videoId)
      .executeTakeFirst();
    const version = Number(last?.v ?? 0) + 1;
    const published = video.status === "published";
    const ver = await tx
      .insertInto("learning_video_versions")
      .values({
        video_id: videoId,
        version,
        media_asset_id: input.mediaAssetId,
        require_rewatch: input.requireRewatch && published,
        published_at: published ? new Date() : null,
        published_by: published ? actor.id : null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await tx
      .updateTable("learning_videos")
      .set({ current_version_id: ver.id, updated_by: actor.id })
      .where("id", "=", videoId)
      .execute();
    if (published && input.requireRewatch) {
      // Completed Ambassadors watch the new version again; their old attempts stay in history.
      const reset = await tx
        .updateTable("learning_assignments")
        .set({ status: "pending", completed_at: null, version_id: ver.id })
        .where("video_id", "=", videoId)
        .returning("id")
        .execute();
      if (reset.length) {
        await tx
          .updateTable("watch_progress")
          .set({
            furthest_second: 0,
            last_position: 0,
            watch_percent: 0,
            watched_on: null,
            last_accepted_at: null,
          })
          .where(
            "assignment_id",
            "in",
            reset.map((r) => r.id),
          )
          .execute();
      }
    } else {
      await tx
        .updateTable("learning_assignments")
        .set({ version_id: ver.id })
        .where("video_id", "=", videoId)
        .execute();
    }
    await audit(tx, {
      actor,
      action: "learning_video.new_version",
      entityType: "learning_video",
      entityId: videoId,
      after: { version, mediaAssetId: input.mediaAssetId, requireRewatch: input.requireRewatch },
      requestId,
    });
  });
}

export async function saveFaq(
  actor: Actor,
  videoId: string,
  input: z.output<typeof faqSchema>,
  requestId: string,
) {
  const problems = faqProblems(input.questions);
  if (problems.length) throw new ValidationError({ questions: problems });
  await withSystem(async (tx) => {
    const video = await tx
      .selectFrom("learning_videos")
      .select(["id", "status"])
      .where("id", "=", videoId)
      .forUpdate()
      .executeTakeFirst();
    if (!video) throw new NotFoundError("Video not found.");
    if (video.status === "published" && input.faqRequired && input.questions.length === 0) {
      throw new RuleViolationError(
        "FAQ_REQUIRED",
        "A published video with FAQs required needs at least one question.",
      );
    }
    await tx
      .updateTable("learning_videos")
      .set({
        faq_required: input.faqRequired,
        faq_pass_percent: input.passPercent,
        faq_retakes: input.retakes,
        faq_shuffle: input.shuffle,
        updated_by: actor.id,
      })
      .where("id", "=", videoId)
      .execute();
    // Questions are replaced as a set; old ones are deactivated (attempt snapshots keep history).
    await tx
      .updateTable("faq_questions")
      .set({ active: false })
      .where("video_id", "=", videoId)
      .execute();
    let position = 1;
    for (const q of input.questions) {
      const row = await tx
        .insertInto("faq_questions")
        .values({
          video_id: videoId,
          type: q.type,
          prompt: q.prompt,
          explanation: q.explanation,
          position: position++,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tx
        .insertInto("faq_options")
        .values(
          q.options.map((o, i) => ({
            question_id: row.id,
            label: o.label,
            is_correct: o.correct,
            position: i + 1,
          })),
        )
        .execute();
    }
    await audit(tx, {
      actor,
      action: "learning_video.faq_save",
      entityType: "learning_video",
      entityId: videoId,
      after: input,
      requestId,
    });
  });
}

/** F1.08 publish validation, then F1.09 plan backfill. */
export async function publishLearningVideo(actor: Actor, videoId: string, requestId: string) {
  return withSystem(async (tx) => {
    const v = await tx
      .selectFrom("learning_videos as v")
      .leftJoin("learning_video_versions as ver", "ver.id", "v.current_version_id")
      .leftJoin("media_assets as m", "m.id", "ver.media_asset_id")
      .select([
        "v.id",
        "v.title",
        "v.status",
        "v.ideal_day",
        "v.faq_required",
        "v.current_version_id",
        "m.status as media_status",
        "m.duration_seconds",
      ])
      .where("v.id", "=", videoId)
      .forUpdate("v")
      .executeTakeFirst();
    if (!v) throw new NotFoundError("Video not found.");
    if (v.status === "published") throw new ConflictError("Already published.");
    const problems: string[] = [];
    if (!v.current_version_id || v.media_status !== "ready") problems.push("Add the video file.");
    if (!v.duration_seconds || v.duration_seconds <= 0)
      problems.push("The video length is unknown.");
    if (v.title.trim().length < 2) problems.push("Add a name.");
    if (v.faq_required) {
      const n = await tx
        .selectFrom("faq_questions")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("video_id", "=", videoId)
        .where("active", "=", true)
        .executeTakeFirst();
      if (Number(n?.n ?? 0) === 0)
        problems.push("FAQs are required: add at least one question, or untick “FAQ required”.");
    }
    if (problems.length) throw new ValidationError({ publish: problems }, problems[0]);
    await tx
      .updateTable("learning_videos")
      .set({
        status: "published",
        published_at: new Date(),
        archived_at: null,
        updated_by: actor.id,
      })
      .where("id", "=", videoId)
      .execute();
    await tx
      .updateTable("learning_video_versions")
      .set({ published_at: new Date(), published_by: actor.id })
      .where("id", "=", v.current_version_id as string)
      .where("published_at", "is", null)
      .execute();
    const added = await ensurePlanForVideo(tx, videoId);
    await audit(tx, {
      actor,
      action: "learning_video.publish",
      entityType: "learning_video",
      entityId: videoId,
      after: { assignmentsAdded: added },
      requestId,
    });
    return { assignmentsAdded: added };
  });
}

/** Archive instead of delete (Z1 rule 4): hidden from plans, history kept. */
export async function archiveLearningVideo(actor: Actor, videoId: string, requestId: string) {
  await withSystem(async (tx) => {
    const v = await tx
      .selectFrom("learning_videos")
      .select(["id", "status"])
      .where("id", "=", videoId)
      .forUpdate()
      .executeTakeFirst();
    if (!v) throw new NotFoundError("Video not found.");
    await tx
      .updateTable("learning_videos")
      .set({ status: "archived", archived_at: new Date(), updated_by: actor.id })
      .where("id", "=", videoId)
      .execute();
    // Pending (not started) assignments disappear from plans; progress rows are kept.
    await tx
      .deleteFrom("learning_assignments")
      .where("video_id", "=", videoId)
      .where("status", "=", "pending")
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("watch_progress as p")
              .select("p.assignment_id")
              .whereRef("p.assignment_id", "=", "learning_assignments.id"),
          ),
        ),
      )
      .execute();
    await audit(tx, {
      actor,
      action: "learning_video.archive",
      entityType: "learning_video",
      entityId: videoId,
      before: { status: v.status },
      requestId,
    });
  });
}

/** Z1 rule 1: drag reorders Sr. No. in one transaction; progress is kept. */
export async function reorderLearningVideos(actor: Actor, orderedIds: string[], requestId: string) {
  await withSystem(async (tx) => {
    const pathId = await defaultPathId(tx);
    await sql`select pg_advisory_xact_lock(hashtext(${`sr:${pathId}`}))`.execute(tx);
    const current = await tx
      .selectFrom("learning_videos")
      .select(["id", "sr_no", "status"])
      .where("path_id", "=", pathId)
      .orderBy("sr_no")
      .execute();
    const live = current.filter((v) => v.status !== "archived").map((v) => v.id);
    if (orderedIds.length !== live.length || !orderedIds.every((id) => live.includes(id))) {
      throw new ConflictError("The list changed while you were reordering. Reload and try again.");
    }
    const archived = current.filter((v) => v.status === "archived").map((v) => v.id);
    await sql`set constraints lms.learning_videos_sr_unique deferred`.execute(tx);
    const all = [...orderedIds, ...archived];
    for (const [i, id] of all.entries()) {
      await tx
        .updateTable("learning_videos")
        .set({ sr_no: i + 1 })
        .where("id", "=", id)
        .execute();
    }
    await audit(tx, {
      actor,
      action: "learning_video.reorder",
      entityType: "learning_path",
      entityId: pathId,
      before: current.map((v) => v.id),
      after: all,
      requestId,
    });
  });
}

export async function setPathSequential(actor: Actor, sequential: boolean, requestId: string) {
  await withSystem(async (tx) => {
    const pathId = await defaultPathId(tx);
    await tx
      .updateTable("learning_paths")
      .set({ sequential_default: sequential })
      .where("id", "=", pathId)
      .execute();
    await audit(tx, {
      actor,
      action: "learning_path.sequential",
      entityType: "learning_path",
      entityId: pathId,
      after: { sequential },
      requestId,
    });
  });
}
