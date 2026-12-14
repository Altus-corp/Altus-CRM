import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import { scopeOf, type Actor } from "@lms/lib/server/auth";
import { withSystem } from "@lms/lib/server/db";
import { readSettings } from "@lms/lib/server/settings";
import { ForbiddenError, NotFoundError, ValidationError } from "@lms/lib/shared/errors";

/**
 * Z5 nurture series builder. Seen with "content_rules" view, changed with edit.
 * A series is a list of educational videos sent N days after a prospect's first share,
 * inside the send window. Steps already sent to someone can't be removed (the send log
 * points at them), but they can be moved or have their timing changed.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function access(actor: Actor): "view" | "edit" {
  const s = scopeOf(actor, "content_rules");
  if (s === "edit") return "edit";
  if (s === "view") return "view";
  throw new ForbiddenError();
}

export const stepSchema = z.object({
  id: z.uuid().optional(),
  dayOffset: z.coerce.number().int().min(0, "0 or more.").max(365, "At most 365."),
  educationalVideoId: z.uuid("Choose a video."),
  channels: z.array(z.enum(["email", "whatsapp"])).min(1, "Choose at least one channel."),
  emailTemplateId: z.uuid().nullable().default(null),
  whatsappTemplateId: z.uuid().nullable().default(null),
});

export const seriesSchema = z.object({
  name: z.string().trim().min(2, "Name the series.").max(80),
  productId: z.uuid().nullable().default(null),
  status: z.enum(["active", "paused", "archived"]),
  intervalDays: z.coerce.number().int().min(1).max(60),
  windowStart: z.string().regex(HHMM, "Use HH:MM."),
  windowEnd: z.string().regex(HHMM, "Use HH:MM."),
  skipSundays: z.boolean(),
  skipHolidays: z.boolean(),
  stopOnWon: z.boolean(),
  stopOnReply: z.boolean(),
  endAction: z.enum(["task_call_prospect", "none"]),
  steps: z.array(stepSchema).min(1, "Add at least one video.").max(30),
});
export type SeriesInput = z.output<typeof seriesSchema>;

/** Rules a schema can't express. Pure, so it is unit tested. */
export function checkSeries(input: SeriesInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (k: string, m: string) => (errors[k] ??= []).push(m);
  if (input.windowStart >= input.windowEnd) add("windowEnd", "Must be after the start.");
  input.steps.forEach((s, i) => {
    const prev = input.steps[i - 1];
    if (prev && s.dayOffset <= prev.dayOffset)
      add(`steps.${i}`, "Each video must go out on a later day than the one before.");
    if (i === 0 && s.dayOffset < 1)
      add(`steps.${i}`, "The first video goes out at least 1 day after the share.");
  });
  const videos = input.steps.map((s) => s.educationalVideoId);
  if (new Set(videos).size !== videos.length) add("steps", "Each video can be in the series once.");
  return errors;
}

export async function listSeries(actor: Actor) {
  const mode = access(actor);
  const r = await withSystem((tx) =>
    sql<{
      id: string;
      name: string;
      status: string;
      product: string | null;
      steps: string;
      running: string;
      sent: string;
      videos: string;
    }>`
      select s.id, s.name, s.status, p.name as product,
        (select count(*) from lms.nurture_steps st where st.series_id = s.id) as steps,
        (select count(*) from lms.nurture_runs r where r.series_id = s.id and r.status = 'running') as running,
        (select count(*) from lms.nurture_sends ns join lms.nurture_runs r on r.id = ns.run_id where r.series_id = s.id) as sent,
        (select count(*) from lms.demo_videos d where d.nurture_series_id = s.id) as videos
      from lms.nurture_series s left join lms.products p on p.id = s.product_id
      order by s.status = 'archived', s.name`.execute(tx),
  );
  return {
    canEdit: mode === "edit",
    series: r.rows.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      product: s.product,
      steps: Number(s.steps),
      running: Number(s.running),
      sent: Number(s.sent),
      videos: Number(s.videos),
    })),
  };
}

/** Choices for the builder: educational videos, products, nurture templates. */
export async function seriesOptions() {
  return withSystem(async (tx) => {
    const [videos, products, templates, settings] = await Promise.all([
      tx
        .selectFrom("demo_videos")
        .select(["id", "code", "title", "status"])
        .where("kind", "=", "educational")
        .where("status", "<>", "archived")
        .orderBy("code")
        .execute(),
      tx
        .selectFrom("products")
        .select(["id", "name"])
        .where("active", "=", true)
        .orderBy("name")
        .execute(),
      tx
        .selectFrom("message_templates")
        .select(["id", "name", "channel", "approval_status"])
        .where("purpose", "=", "nurture_step")
        .where("active", "=", true)
        .orderBy("name")
        .execute(),
      readSettings(tx),
    ]);
    return {
      videos: videos.map((v) => ({
        value: v.id,
        label: `${v.code} ${v.title}${v.status === "hidden" ? " (hidden)" : ""}`,
      })),
      products: products.map((p) => ({ value: p.id, label: p.name })),
      emailTemplates: templates
        .filter((t) => t.channel === "email")
        .map((t) => ({ value: t.id, label: t.name })),
      whatsappTemplates: templates
        .filter((t) => t.channel === "whatsapp")
        .map((t) => ({
          value: t.id,
          label: `${t.name}${t.approval_status === "approved" ? "" : " (not approved yet)"}`,
        })),
      defaults: {
        windowStart: settings["nurture.window_start"],
        windowEnd: settings["nurture.window_end"],
      },
    };
  });
}
export type SeriesOptions = Awaited<ReturnType<typeof seriesOptions>>;

export async function getSeries(actor: Actor, id: string) {
  const mode = access(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const s = await tx
      .selectFrom("nurture_series")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!s) throw new NotFoundError("Series not found.");
    const steps = await sql<{
      id: string;
      position: number;
      day_offset: number;
      educational_video_id: string;
      channels: string[];
      email_template_id: string | null;
      whatsapp_template_id: string | null;
      sent: string;
    }>`
      select st.*, (select count(*) from lms.nurture_sends ns where ns.step_id = st.id) as sent
      from lms.nurture_steps st where st.series_id = ${id} order by st.position`.execute(tx);
    const runs = await sql<{ status: string; n: string }>`
      select status, count(*) as n from lms.nurture_runs where series_id = ${id} group by status`.execute(
      tx,
    );
    const usedBy = await tx
      .selectFrom("demo_videos")
      .select(["code", "title"])
      .where("nurture_series_id", "=", id)
      .orderBy("code")
      .execute();
    return {
      canEdit: mode === "edit",
      id: s.id,
      name: s.name,
      productId: s.product_id,
      status: s.status,
      intervalDays: s.interval_days,
      windowStart: String(s.window_start).slice(0, 5),
      windowEnd: String(s.window_end).slice(0, 5),
      skipSundays: s.skip_sundays,
      skipHolidays: s.skip_holidays,
      stopOnWon: s.stop_on_won,
      stopOnReply: s.stop_on_reply,
      endAction: s.end_action as "task_call_prospect" | "none",
      updatedAt: new Date(s.updated_at).toISOString(),
      usedBy: usedBy.map((v) => `${v.code} ${v.title}`),
      runs: Object.fromEntries(runs.rows.map((r) => [r.status, Number(r.n)])) as Record<
        string,
        number
      >,
      steps: steps.rows.map((st) => ({
        id: st.id,
        dayOffset: st.day_offset,
        educationalVideoId: st.educational_video_id,
        channels: st.channels.filter((c): c is "email" | "whatsapp" =>
          ["email", "whatsapp"].includes(c),
        ),
        emailTemplateId: st.email_template_id,
        whatsappTemplateId: st.whatsapp_template_id,
        sent: Number(st.sent),
      })),
    };
  });
}
export type SeriesDetail = Awaited<ReturnType<typeof getSeries>>;

export async function saveSeries(
  actor: Actor,
  id: string | null,
  input: SeriesInput,
  requestId: string,
) {
  if (access(actor) !== "edit") throw new ForbiddenError();
  if (id !== null && !UUID.test(id)) throw new NotFoundError();
  const errors = checkSeries(input);
  if (Object.keys(errors).length) throw new ValidationError(errors);

  return withSystem(async (tx) => {
    // References must be the right kind of thing.
    const videoIds = input.steps.map((s) => s.educationalVideoId);
    const videos = await tx
      .selectFrom("demo_videos")
      .select("id")
      .where("id", "in", videoIds)
      .where("kind", "=", "educational")
      .where("status", "<>", "archived")
      .execute();
    const okVideos = new Set(videos.map((v) => v.id));
    const templateIds = input.steps.flatMap((s) =>
      [s.emailTemplateId, s.whatsappTemplateId].filter((t): t is string => Boolean(t)),
    );
    const templates = templateIds.length
      ? await tx
          .selectFrom("message_templates")
          .select(["id", "channel"])
          .where("id", "in", templateIds)
          .where("purpose", "=", "nurture_step")
          .execute()
      : [];
    const channelOf = new Map(templates.map((t) => [t.id, t.channel]));
    const refErrors: Record<string, string[]> = {};
    input.steps.forEach((s, i) => {
      const k = `steps.${i}`;
      if (!okVideos.has(s.educationalVideoId))
        (refErrors[k] ??= []).push("Choose an educational video that isn't archived.");
      if (s.emailTemplateId && channelOf.get(s.emailTemplateId) !== "email")
        (refErrors[k] ??= []).push("That email template isn't a nurture template.");
      if (s.whatsappTemplateId && channelOf.get(s.whatsappTemplateId) !== "whatsapp")
        (refErrors[k] ??= []).push("That WhatsApp template isn't a nurture template.");
    });
    if (Object.keys(refErrors).length) throw new ValidationError(refErrors);

    const values = {
      name: input.name,
      product_id: input.productId,
      status: input.status,
      interval_days: input.intervalDays,
      window_start: input.windowStart,
      window_end: input.windowEnd,
      skip_sundays: input.skipSundays,
      skip_holidays: input.skipHolidays,
      stop_on_won: input.stopOnWon,
      stop_on_reply: input.stopOnReply,
      end_action: input.endAction,
    };
    const dup = await tx
      .selectFrom("nurture_series")
      .select("id")
      .where(sql<boolean>`lower(name) = lower(${input.name})`)
      .$if(id !== null, (q) => q.where("id", "<>", id as string))
      .executeTakeFirst();
    if (dup) throw new ValidationError({ name: ["Another series has this name."] });

    let seriesId = id;
    if (seriesId) {
      const r = await tx
        .updateTable("nurture_series")
        .set(values)
        .where("id", "=", seriesId)
        .returning("id")
        .executeTakeFirst();
      if (!r) throw new NotFoundError("Series not found.");
    } else {
      seriesId = (
        await tx
          .insertInto("nurture_series")
          .values(values)
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    }

    const existing = await sql<{ id: string; sent: string }>`
      select st.id, (select count(*) from lms.nurture_sends ns where ns.step_id = st.id) as sent
      from lms.nurture_steps st where st.series_id = ${seriesId}`.execute(tx);
    const keep = new Set(input.steps.map((s) => s.id).filter(Boolean));
    for (const s of input.steps) {
      if (s.id && !existing.rows.some((e) => e.id === s.id))
        throw new ValidationError({ steps: ["A step changed while you were editing. Reload."] });
    }
    const removed = existing.rows.filter((e) => !keep.has(e.id));
    if (removed.some((e) => Number(e.sent) > 0)) {
      throw new ValidationError({
        steps: [
          "A video that has already been sent to prospects can't be removed. Pause or archive the series instead.",
        ],
      });
    }
    if (removed.length) {
      await tx
        .deleteFrom("nurture_steps")
        .where(
          "id",
          "in",
          removed.map((r) => r.id),
        )
        .execute();
    }
    await sql`set constraints lms.nurture_steps_position deferred`.execute(tx);
    for (const [i, s] of input.steps.entries()) {
      const row = {
        position: i + 1,
        day_offset: s.dayOffset,
        educational_video_id: s.educationalVideoId,
        channels: s.channels,
        email_template_id: s.emailTemplateId,
        whatsapp_template_id: s.whatsappTemplateId,
      };
      if (s.id) {
        await tx.updateTable("nurture_steps").set(row).where("id", "=", s.id).execute();
      } else {
        await tx
          .insertInto("nurture_steps")
          .values({ ...row, series_id: seriesId })
          .execute();
      }
    }
    await audit(tx, {
      actor,
      action: id ? "nurture_series.update" : "nurture_series.create",
      entityType: "nurture_series",
      entityId: seriesId,
      after: { ...values, steps: input.steps.length },
      requestId,
    });
    return { id: seriesId };
  });
}
