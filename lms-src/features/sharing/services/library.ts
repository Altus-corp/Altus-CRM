import "server-only";
import { sql } from "kysely";
import { playbackUrl, thumbnailUrls } from "@lms/features/media/services/media";
import { audit } from "@lms/lib/server/audit";
import { hasRole, scopeOf, type Actor } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { getSettings } from "@lms/lib/server/settings";
import { ForbiddenError, NotFoundError } from "@lms/lib/shared/errors";
import { canSendVideo, parseWhoCanSend } from "../domain/rules";

/**
 * A5 library, A5 KPIs, preview and A8 recipients.
 *
 * Counters follow the "sent_counters" scope (Z7): own, own team (an SE and their
 * Ambassadors), team (a Manager's teams) or full. These are aggregate read models run as
 * the system role with that explicit scope; no raw media path ever leaves the server.
 */

export async function senderScope(tx: Tx, actor: Actor): Promise<string[] | "all"> {
  const scope = scopeOf(actor, "sent_counters");
  if (scope === "full") return "all";
  if (scope === "none" || scope === "own") return [actor.id];
  const r = await sql<{ id: string }>`
    select ${actor.id}::uuid as id
    union select p.user_id from lms.ambassador_profiles p where p.sales_executive_id = ${actor.id}
    union select p.user_id from lms.ambassador_profiles p
      where ${scope === "team"} and p.sales_executive_id in (
        select m.user_id from lms.sales_team_members m join lms.sales_teams t on t.id = m.team_id
        where t.manager_id = ${actor.id})
    union select m.user_id from lms.sales_team_members m join lms.sales_teams t on t.id = m.team_id
      where ${scope === "team"} and t.manager_id = ${actor.id}`.execute(tx);
  return r.rows.map((x) => x.id);
}

const inScope = (column: string, senders: string[] | "all") =>
  senders === "all" ? sql`true` : sql`${sql.ref(column)} = any(${senders}::uuid[])`;

async function senderRegion(tx: Tx, actor: Actor): Promise<string | null> {
  const r = await tx
    .selectFrom("ambassador_profiles")
    .select("region")
    .where("user_id", "=", actor.id)
    .executeTakeFirst();
  return r?.region ?? null;
}

export type LibraryRow = {
  id: string;
  code: string;
  title: string;
  description: string;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  product: string | null;
  tag: string | null;
  tagId: string | null;
  productId: string | null;
  timesSent: number;
  lastSentAt: string | null;
};

export type LibraryFilter = {
  q?: string;
  tagId?: string;
  productId?: string;
  sort?: "code" | "name" | "most_sent" | "last_sent";
};

/** A5 · videos the actor may send, with the actor's (or scope's) counters. */
export async function listDemoLibrary(actor: Actor, f: LibraryFilter = {}) {
  if (actor.permissions.demo_send !== "yes")
    throw new ForbiddenError("You can't send demo videos.");
  const { rows, tags, products } = await withSystem(async (tx) => {
    const senders = await senderScope(tx, actor);
    const region = await senderRegion(tx, actor);
    const order =
      f.sort === "name"
        ? sql`d.title`
        : f.sort === "most_sent"
          ? sql`times_sent desc, d.code`
          : f.sort === "last_sent"
            ? sql`last_sent_at desc nulls last, d.code`
            : sql`d.code`;
    const res = await sql<{
      id: string;
      code: string;
      title: string;
      description: string;
      duration_seconds: number | null;
      thumbnail_path: string | null;
      product: string | null;
      product_id: string | null;
      tag: string | null;
      tag_id: string | null;
      who_can_send: unknown;
      times_sent: string;
      last_sent_at: Date | null;
    }>`
      select d.id, d.code, d.title, d.description, m.duration_seconds, m.thumbnail_path,
        p.name as product, d.product_id, t.name as tag, d.tag_id, d.who_can_send,
        coalesce((select sum(s.times_sent) from lms.sender_video_stats s
          where s.demo_video_id = d.id and ${inScope("s.sender_id", senders)}), 0) as times_sent,
        (select max(s.last_sent_at) from lms.sender_video_stats s
          where s.demo_video_id = d.id and ${inScope("s.sender_id", senders)}) as last_sent_at
      from lms.demo_videos d
      left join lms.media_assets m on m.id = d.media_asset_id
      left join lms.products p on p.id = d.product_id
      left join lms.tags t on t.id = d.tag_id
      where d.status = 'active' and d.kind = 'demo' and m.status = 'ready'
        ${f.q ? sql`and (d.title ilike ${`%${f.q}%`} or d.code ilike ${`%${f.q}%`} or d.description ilike ${`%${f.q}%`})` : sql``}
        ${f.tagId ? sql`and d.tag_id = ${f.tagId}` : sql``}
        ${f.productId ? sql`and d.product_id = ${f.productId}` : sql``}
      order by ${order}`.execute(tx);
    const visible = res.rows.filter((r) =>
      canSendVideo(parseWhoCanSend(r.who_can_send), {
        id: actor.id,
        isStaff: actor.isStaff,
        region,
      }),
    );
    const tagRows = await tx.selectFrom("tags").select(["id", "name"]).orderBy("name").execute();
    const productRows = await tx
      .selectFrom("products")
      .select(["id", "name"])
      .where("active", "=", true)
      .orderBy("name")
      .execute();
    return { rows: visible, tags: tagRows, products: productRows };
  });
  const thumbs = await thumbnailUrls(rows.map((r) => r.thumbnail_path));
  return {
    rows: rows.map((r): LibraryRow => ({
      id: r.id,
      code: r.code,
      title: r.title,
      description: r.description,
      durationSeconds: r.duration_seconds,
      thumbnailUrl: r.thumbnail_path ? (thumbs.get(r.thumbnail_path) ?? null) : null,
      product: r.product,
      productId: r.product_id,
      tag: r.tag,
      tagId: r.tag_id,
      timesSent: Number(r.times_sent),
      lastSentAt: r.last_sent_at ? new Date(r.last_sent_at).toISOString() : null,
    })),
    tags: tags.map((t) => ({ value: t.id, label: t.name })),
    products: products.map((p) => ({ value: p.id, label: p.name })),
    showsScope: scopeOf(actor, "sent_counters") !== "own",
  };
}

/** A5 KPIs for this calendar month (08 §3). */
export async function demoSummary(actor: Actor) {
  const settings = await getSettings();
  const tz = settings["org.timezone"];
  return withSystem(async (tx) => {
    const senders = await senderScope(tx, actor);
    const month = sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`;
    const r = await sql<{
      sent: string;
      people: string;
      opened_people: string;
      feedback: string;
      hot: string;
      leads_open: string;
      meetings: string;
    }>`
      with b as (select * from lms.share_batches where ${inScope("sender_id", senders)} and created_at >= ${month})
      select
        (select count(*) from lms.tracked_links l join b on b.id = l.share_batch_id) as sent,
        (select count(distinct lead_id) from b) as people,
        (select count(distinct l.lead_id) from lms.tracked_links l join b on b.id = l.share_batch_id
          where l.first_opened_at is not null) as opened_people,
        (select count(*) from lms.feedback_responses f join lms.tracked_links l on l.id = f.link_id
          join lms.share_batches sb on sb.id = l.share_batch_id
          where ${inScope("sb.sender_id", senders)} and f.submitted_at >= ${month}) as feedback,
        (select count(*) from lms.feedback_responses f join lms.tracked_links l on l.id = f.link_id
          join lms.share_batches sb on sb.id = l.share_batch_id
          where ${inScope("sb.sender_id", senders)} and f.submitted_at >= ${month} and f.temperature = 'hot') as hot,
        (select count(*) from lms.leads l join lms.lead_stages s on s.id = l.stage_id
          where ${inScope("l.introducer_id", senders)} and s.kind in ('open', 'meeting') and l.contact_status = 'active') as leads_open,
        (select count(distinct m.lead_id) from lms.meetings m join lms.leads l on l.id = m.lead_id
          where ${inScope("l.introducer_id", senders)} and m.status <> 'cancelled') as meetings`.execute(
      tx,
    );
    const row = r.rows[0];
    const people = Number(row?.people ?? 0);
    return {
      sent: Number(row?.sent ?? 0),
      people,
      openedPercent: people ? Math.floor((Number(row?.opened_people ?? 0) / people) * 100) : null,
      openedPeople: Number(row?.opened_people ?? 0),
      feedback: Number(row?.feedback ?? 0),
      hot: Number(row?.hot ?? 0),
      leadsOpen: Number(row?.leads_open ?? 0),
      meetings: Number(row?.meetings ?? 0),
    };
  });
}

/** "Show on my laptop" / thumbnail play: a short-lived signed URL, logged (07 §3). */
export async function demoPreview(actor: Actor, demoId: string, requestId: string) {
  if (actor.permissions.demo_send !== "yes" && !hasRole(actor, "admin")) throw new NotFoundError();
  const row = await withSystem(async (tx) => {
    const v = await tx
      .selectFrom("demo_videos as d")
      .innerJoin("media_assets as m", "m.id", "d.media_asset_id")
      .select([
        "d.id",
        "d.code",
        "d.title",
        "d.status",
        "d.who_can_send",
        "m.provider",
        "m.provider_ref",
        "m.duration_seconds",
      ])
      .where("d.id", "=", demoId)
      .executeTakeFirst();
    if (!v) return null;
    if (!hasRole(actor, "admin")) {
      if (v.status !== "active") return null;
      const region = await senderRegion(tx, actor);
      if (
        !canSendVideo(parseWhoCanSend(v.who_can_send), {
          id: actor.id,
          isStaff: actor.isStaff,
          region,
        })
      )
        return null;
    }
    await audit(tx, {
      actor,
      action: "demo.preview",
      entityType: "demo_video",
      entityId: v.id,
      requestId,
    });
    return v;
  });
  if (!row) throw new NotFoundError("Video not found.");
  const url = await playbackUrl({
    provider: row.provider,
    provider_ref: row.provider_ref,
    duration_seconds: row.duration_seconds,
  });
  return { id: row.id, code: row.code, title: row.title, url };
}

export type RecipientRow = {
  linkId: string;
  person: string;
  company: string | null;
  sentAt: string;
  via: string[];
  opened: boolean;
  watchPercent: number;
  feedback: "hot" | "warm" | "cold" | null;
  stage: string;
  ambassador: string | null;
};

/** A8 · who received one demo video (scoped; stage only for Ambassadors). */
export async function demoRecipients(actor: Actor, demoId: string, q?: string) {
  return withSystem(async (tx) => {
    const senders = await senderScope(tx, actor);
    const video = await tx
      .selectFrom("demo_videos")
      .select(["id", "code", "title"])
      .where("id", "=", demoId)
      .executeTakeFirst();
    if (!video) throw new NotFoundError("Video not found.");
    const res = await sql<{
      link_id: string;
      person: string;
      company: string | null;
      sent_at: Date;
      via: string[];
      opened: boolean;
      watch_percent: number;
      feedback: "hot" | "warm" | "cold" | null;
      stage: string;
      ambassador: string;
      lead_id: string;
    }>`
      select l.id as link_id, l.lead_id, ld.full_name as person, ld.company, l.created_at as sent_at, b.channels as via,
        l.first_opened_at is not null as opened, l.watch_percent,
        (select f.temperature from lms.feedback_responses f where f.link_id = l.id order by f.submitted_at desc limit 1) as feedback,
        s.label as stage, u.full_name as ambassador
      from lms.tracked_links l
      join lms.share_batches b on b.id = l.share_batch_id
      join lms.leads ld on ld.id = l.lead_id
      join lms.lead_stages s on s.id = ld.stage_id
      join lms.users u on u.id = b.sender_id
      where l.demo_video_id = ${demoId} and ${inScope("b.sender_id", senders)}
        ${q ? sql`and (ld.full_name ilike ${`%${q}%`} or ld.company ilike ${`%${q}%`})` : sql``}
      order by l.created_at desc
      limit 500`.execute(tx);
    const showSender = actor.isStaff;
    const rows = res.rows.map((r): RecipientRow => ({
      linkId: r.link_id,
      person: r.person,
      company: r.company,
      sentAt: new Date(r.sent_at).toISOString(),
      via: r.via,
      opened: r.opened,
      watchPercent: r.watch_percent,
      feedback: r.feedback,
      stage: r.stage,
      ambassador: showSender ? r.ambassador : null,
    }));
    return {
      video: { id: video.id, code: video.code, title: video.title },
      people: new Set(res.rows.map((r) => r.lead_id)).size,
      rows,
      showSender,
    };
  });
}

/** The active WhatsApp demo_share template, for the live preview in the send form (A6). */
export async function shareTemplateBody(): Promise<string | null> {
  const row = await withSystem((tx) =>
    tx
      .selectFrom("message_templates")
      .select("body")
      .where("purpose", "=", "demo_share")
      .where("channel", "=", "whatsapp")
      .where("active", "=", true)
      .orderBy("updated_at", "desc")
      .executeTakeFirst(),
  );
  return row?.body ?? null;
}
