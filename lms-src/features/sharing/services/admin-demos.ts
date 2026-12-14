import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { playbackUrl, thumbnailUrls } from "@lms/features/media/services/media";
import { audit } from "@lms/lib/server/audit";
import { requireRole, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem } from "@lms/lib/server/db";
import { NotFoundError, RuleViolationError } from "@lms/lib/shared/errors";
import { describeWhoCanSend, parseWhoCanSend, whoCanSendSchema } from "../domain/rules";

/**
 * Z3 · Demo video manager. Codes (DV-001, EV-001) are given by the database and never
 * change. Hidden videos leave the library, but links already sent keep working until they
 * expire. Educational videos (EV) are used by nurture series, not sent by hand.
 */

export const demoFieldsSchema = z.object({
  kind: z.enum(["demo", "educational"]).default("demo"),
  title: z.string().trim().min(2, "Enter a name.").max(160),
  description: z.string().trim().max(2000).default(""),
  productId: z.uuid().nullable().optional(),
  tagId: z.uuid().nullable().optional(),
  mediaAssetId: z.uuid().nullable().optional(),
  feedbackFormId: z.uuid().nullable().optional(),
  nurtureSeriesId: z.uuid().nullable().optional(),
  whoCanSend: whoCanSendSchema.default({ mode: "all" }),
  status: z.enum(["active", "hidden"]).default("hidden"),
});
export type DemoFields = z.output<typeof demoFieldsSchema>;

export async function listAdminDemos(actor: Actor) {
  requireRole(actor, "admin");
  const data = await withSystem(async (tx) => {
    const rows = await sql<{
      id: string;
      code: string;
      kind: "demo" | "educational";
      title: string;
      description: string;
      status: "active" | "hidden" | "archived";
      product: string | null;
      tag: string | null;
      form: string | null;
      series: string | null;
      who_can_send: unknown;
      duration_seconds: number | null;
      thumbnail_path: string | null;
      sent: string;
      opened: string;
    }>`
      select d.id, d.code, d.kind, d.title, d.description, d.status, p.name as product, t.name as tag,
        f.name as form, s.name as series, d.who_can_send, m.duration_seconds, m.thumbnail_path,
        (select count(*) from lms.tracked_links l where l.demo_video_id = d.id) as sent,
        (select count(*) from lms.tracked_links l where l.demo_video_id = d.id and l.first_opened_at is not null) as opened
      from lms.demo_videos d
      left join lms.products p on p.id = d.product_id
      left join lms.tags t on t.id = d.tag_id
      left join lms.feedback_forms f on f.id = d.feedback_form_id
      left join lms.nurture_series s on s.id = d.nurture_series_id
      left join lms.media_assets m on m.id = d.media_asset_id
      order by d.status = 'archived', d.kind, d.code`.execute(tx);
    return rows.rows;
  });
  const thumbs = await thumbnailUrls(data.map((r) => r.thumbnail_path));
  return data.map((r) => ({
    id: r.id,
    code: r.code,
    kind: r.kind,
    title: r.title,
    description: r.description,
    status: r.status,
    product: r.product,
    tag: r.tag,
    form: r.form,
    series: r.series,
    whoCanSend: describeWhoCanSend(parseWhoCanSend(r.who_can_send)),
    durationSeconds: r.duration_seconds,
    thumbnailUrl: r.thumbnail_path ? (thumbs.get(r.thumbnail_path) ?? null) : null,
    sent: Number(r.sent),
    opened: Number(r.opened),
  }));
}

export async function demoFormOptions(actor: Actor) {
  requireRole(actor, "admin");
  return withSystem(async (tx) => ({
    products: (
      await tx
        .selectFrom("products")
        .select(["id", "name"])
        .where("active", "=", true)
        .orderBy("name")
        .execute()
    ).map((x) => ({ value: x.id, label: x.name })),
    tags: (await tx.selectFrom("tags").select(["id", "name"]).orderBy("name").execute()).map(
      (x) => ({ value: x.id, label: x.name }),
    ),
    forms: (
      await tx.selectFrom("feedback_forms").select(["id", "name"]).orderBy("name").execute()
    ).map((x) => ({ value: x.id, label: x.name })),
    series: (
      await tx
        .selectFrom("nurture_series")
        .select(["id", "name"])
        .where("status", "<>", "archived")
        .orderBy("name")
        .execute()
    ).map((x) => ({ value: x.id, label: x.name })),
    ambassadors: (
      await sql<{ id: string; name: string }>`select u.id, u.full_name as name from lms.users u
        join lms.ambassador_profiles p on p.user_id = u.id where u.status <> 'suspended' order by u.full_name`.execute(
        tx,
      )
    ).rows.map((x) => ({ value: x.id, label: x.name })),
    regions: (
      await sql<{
        region: string;
      }>`select distinct region from lms.ambassador_profiles where region is not null order by region`.execute(
        tx,
      )
    ).rows.map((x) => x.region),
  }));
}

export async function getAdminDemo(actor: Actor, id: string) {
  requireRole(actor, "admin");
  const row = await withSystem((tx) =>
    tx
      .selectFrom("demo_videos as d")
      .leftJoin("media_assets as m", "m.id", "d.media_asset_id")
      .select([
        "d.id",
        "d.code",
        "d.kind",
        "d.title",
        "d.description",
        "d.product_id",
        "d.tag_id",
        "d.media_asset_id",
        "d.feedback_form_id",
        "d.nurture_series_id",
        "d.who_can_send",
        "d.status",
        "m.provider",
        "m.provider_ref",
        "m.duration_seconds",
        "m.thumbnail_path",
      ])
      .where("d.id", "=", id)
      .executeTakeFirst(),
  );
  if (!row) throw new NotFoundError("Video not found.");
  const preview =
    row.provider && row.provider_ref
      ? await playbackUrl({
          provider: row.provider,
          provider_ref: row.provider_ref,
          duration_seconds: row.duration_seconds,
        })
      : null;
  const thumb = row.thumbnail_path
    ? ((await thumbnailUrls([row.thumbnail_path])).get(row.thumbnail_path) ?? null)
    : null;
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    title: row.title,
    description: row.description,
    productId: row.product_id,
    tagId: row.tag_id,
    mediaAssetId: row.media_asset_id,
    feedbackFormId: row.feedback_form_id,
    nurtureSeriesId: row.nurture_series_id,
    whoCanSend: parseWhoCanSend(row.who_can_send),
    status: row.status,
    durationSeconds: row.duration_seconds,
    previewUrl: preview,
    thumbnailUrl: thumb,
  };
}

function activeNeedsMedia(f: DemoFields) {
  if (f.status === "active" && !f.mediaAssetId) {
    throw new RuleViolationError("MEDIA_REQUIRED", "Add the video file before making it active.");
  }
}

export async function createDemo(actor: Actor, f: DemoFields, requestId: string) {
  requireRole(actor, "admin");
  activeNeedsMedia(f);
  return withSystem(async (tx) => {
    const row = await tx
      .insertInto("demo_videos")
      .values({
        code: "pending", // replaced by the trigger (DV-/EV- sequence)
        kind: f.kind,
        title: f.title,
        description: f.description,
        product_id: f.productId ?? null,
        tag_id: f.tagId ?? null,
        media_asset_id: f.mediaAssetId ?? null,
        feedback_form_id: f.feedbackFormId ?? null,
        nurture_series_id: f.nurtureSeriesId ?? null,
        who_can_send: jsonb(f.whoCanSend),
        status: f.status,
        created_by: actor.id,
      })
      .returning(["id", "code"])
      .executeTakeFirstOrThrow();
    await audit(tx, {
      actor,
      action: "demo.create",
      entityType: "demo_video",
      entityId: row.id,
      after: { ...f, code: row.code },
      requestId,
    });
    return row;
  });
}

export async function updateDemo(actor: Actor, id: string, f: DemoFields, requestId: string) {
  requireRole(actor, "admin");
  activeNeedsMedia(f);
  await withSystem(async (tx) => {
    const before = await tx
      .selectFrom("demo_videos")
      .selectAll()
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!before) throw new NotFoundError("Video not found.");
    if (before.kind !== f.kind)
      throw new RuleViolationError(
        "KIND_FIXED",
        "A video's kind and code never change. Add a new video instead.",
      );
    if (before.status === "archived")
      throw new RuleViolationError("ARCHIVED", "Archived videos can't be edited.");
    await tx
      .updateTable("demo_videos")
      .set({
        title: f.title,
        description: f.description,
        product_id: f.productId ?? null,
        tag_id: f.tagId ?? null,
        media_asset_id: f.mediaAssetId ?? null,
        feedback_form_id: f.feedbackFormId ?? null,
        nurture_series_id: f.nurtureSeriesId ?? null,
        who_can_send: jsonb(f.whoCanSend),
        status: f.status,
      })
      .where("id", "=", id)
      .execute();
    await audit(tx, {
      actor,
      action: "demo.update",
      entityType: "demo_video",
      entityId: id,
      before,
      after: f,
      requestId,
    });
  });
}

export async function setDemoStatus(
  actor: Actor,
  id: string,
  status: "active" | "hidden" | "archived",
  requestId: string,
) {
  requireRole(actor, "admin");
  await withSystem(async (tx) => {
    const before = await tx
      .selectFrom("demo_videos")
      .select(["status", "media_asset_id"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!before) throw new NotFoundError("Video not found.");
    if (before.status === "archived")
      throw new RuleViolationError("ARCHIVED", "This video is archived.");
    if (status === "active" && !before.media_asset_id)
      throw new RuleViolationError("MEDIA_REQUIRED", "Add the video file first.");
    await tx.updateTable("demo_videos").set({ status }).where("id", "=", id).execute();
    await audit(tx, {
      actor,
      action: `demo.${status}`,
      entityType: "demo_video",
      entityId: id,
      before: { status: before.status },
      after: { status },
      requestId,
    });
  });
}
