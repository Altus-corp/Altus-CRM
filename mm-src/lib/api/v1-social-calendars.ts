import { activity, audit } from "@mm/lib/app";
import { parseXlsxBuffer } from "@mm/lib/xlsx";
import {
  ensureSocialCalendars,
  getSocialSyncStatus,
  importContentCalendarWorkbook,
  importWhatsAppGroupsWorkbook,
  refreshContentCalendarFromSheet,
  refreshWhatsAppGroupsFromSheet,
  markWhatsAppCells,
} from "@mm/lib/social-calendars";
import { classifyRepliesMl, suggestBestSendTime, suggestContentIdeas, suggestWhatsAppDue } from "@mm/lib/social-ml";
import { HttpError, need, route, uuid } from "@mm/lib/api/v1";

export function registerSocialCalendars() {
  // ---------- Content calendar ----------
  route("GET", "social/calendar", "Content calendar items, read-only archive, idea banks, and Content Type Guide", async ({ db }) => {
    await ensureSocialCalendars(db);
    const items = await db.query(
      `select id, external_key, source_tab, is_archive, post_date::text, status, objective, content_type, topic,
              brief_context, design_brief, drive_link, approval_status, platforms_posted_on,
              facebook_status, instagram_status, linkedin_status, post_links, email_note, whatsapp_note,
              newsletter_note, remarks, buffer_post_id, created_at, updated_at
       from content_calendar_items where not is_archive order by post_date asc nulls last, created_at desc`,
    );
    const archive = await db.query(
      `select id, external_key, source_tab, is_archive, post_date::text, status, objective, content_type, topic,
              brief_context, design_brief, drive_link, approval_status, platforms_posted_on,
              facebook_status, instagram_status, linkedin_status, post_links, email_note, whatsapp_note,
              newsletter_note, remarks, created_at, updated_at
       from content_calendar_items where is_archive order by post_date desc nulls last, created_at desc`,
    );
    const idea_banks = await db.query(
      "select id, bank, title, content, notes, status, raw, updated_at from content_idea_banks order by bank, updated_at desc",
    );
    const type_guides = await db.query(
      "select id, content_type, required_fields, caption_tips, design_notes, raw, updated_at from content_type_guides order by content_type",
    );
    const sync = await getSocialSyncStatus(db);
    return { items, archive, idea_banks, type_guides, sync: sync.calendar };
  });

  route("POST", "social/calendar", "Create a content calendar item", async ({ db, body }) => {
    await ensureSocialCalendars(db);
    const platforms = Array.isArray(body.platforms_posted_on) ? body.platforms_posted_on.map(String) : [];
    const postLinks = body.post_links && typeof body.post_links === "object" ? body.post_links : {};
    const [row] = await db.query(
      `insert into content_calendar_items (
         source_tab, is_archive, post_date, status, objective, content_type, topic, brief_context,
         design_brief, drive_link, approval_status, platforms_posted_on, facebook_status, instagram_status,
         linkedin_status, post_links, email_note, whatsapp_note, newsletter_note, remarks
       ) values ('app', false, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, $18)
       returning *`,
      [
        body.post_date || null,
        String(body.status ?? "Idea"),
        body.objective ?? null,
        body.content_type ?? null,
        body.topic ?? null,
        body.brief_context ?? null,
        body.design_brief ?? null,
        body.drive_link ?? null,
        body.approval_status ?? null,
        platforms,
        body.facebook_status ?? null,
        body.instagram_status ?? null,
        body.linkedin_status ?? null,
        JSON.stringify(postLinks),
        body.email_note ?? null,
        body.whatsapp_note ?? null,
        body.newsletter_note ?? null,
        body.remarks ?? null,
      ],
    );
    await audit(db, "social_calendar.create", "content_calendar_items", String(row.id));
    return row;
  });

  route("PATCH", "social/calendar/:id", "Update a content calendar item (archive items are read-only)", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const [cur] = await db.query<{ is_archive: boolean }>("select is_archive from content_calendar_items where id=$1", [id]);
    if (!cur) throw new HttpError(404, "Not found");
    if (cur.is_archive) throw new HttpError(403, "Archived items from Previous Content calendar are read-only");
    const platforms = Array.isArray(body.platforms_posted_on) ? body.platforms_posted_on.map(String) : undefined;
    const postLinks = body.post_links && typeof body.post_links === "object" ? JSON.stringify(body.post_links) : undefined;
    const [row] = await db.query(
      `update content_calendar_items set
         post_date = coalesce($2, post_date),
         status = coalesce($3, status),
         objective = coalesce($4, objective),
         content_type = coalesce($5, content_type),
         topic = coalesce($6, topic),
         brief_context = coalesce($7, brief_context),
         design_brief = coalesce($8, design_brief),
         drive_link = coalesce($9, drive_link),
         approval_status = coalesce($10, approval_status),
         platforms_posted_on = coalesce($11, platforms_posted_on),
         facebook_status = coalesce($12, facebook_status),
         instagram_status = coalesce($13, instagram_status),
         linkedin_status = coalesce($14, linkedin_status),
         post_links = coalesce($15::jsonb, post_links),
         email_note = coalesce($16, email_note),
         whatsapp_note = coalesce($17, whatsapp_note),
         newsletter_note = coalesce($18, newsletter_note),
         remarks = coalesce($19, remarks),
         updated_at = now()
       where id = $1
       returning *, post_date::text`,
      [
        id,
        body.post_date === "" ? null : body.post_date ?? null,
        body.status ?? null,
        body.objective ?? null,
        body.content_type ?? null,
        body.topic ?? null,
        body.brief_context ?? null,
        body.design_brief ?? null,
        body.drive_link ?? null,
        body.approval_status ?? null,
        platforms ?? null,
        body.facebook_status ?? null,
        body.instagram_status ?? null,
        body.linkedin_status ?? null,
        postLinks ?? null,
        body.email_note ?? null,
        body.whatsapp_note ?? null,
        body.newsletter_note ?? null,
        body.remarks ?? null,
      ],
    );
    await audit(db, "social_calendar.update", "content_calendar_items", id);
    return row;
  });

  route("POST", "social/calendar/:id/draft", "Turn a calendar item into a Buffer draft (never publishes)", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const [item] = await db.query<{ id: string; topic: string | null; brief_context: string | null; design_brief: string | null; drive_link: string | null; post_date: string | null }>(
      "select id, topic, brief_context, design_brief, drive_link, post_date::text from content_calendar_items where id=$1",
      [id],
    );
    if (!item) throw new HttpError(404, "Calendar item not found");
    const [buf] = body.buffer_account_id
      ? await db.query<{ id: string }>("select id from buffer_accounts where id=$1", [uuid(String(body.buffer_account_id))])
      : await db.query<{ id: string }>("select id from buffer_accounts order by created_at limit 1");
    if (!buf) throw new HttpError(400, "Connect a Buffer account under Social → Accounts first to create a draft");

    const text = [item.topic, item.brief_context, item.design_brief].filter(Boolean).join("\n\n").slice(0, 2200) || "Draft from content calendar";
    const [post] = await db.query<{ id: string; status: string }>(
      `insert into social_posts(buffer_account_id, channel_ids, text, media, mode, due_at, status)
       values ($1, $2, $3, $4::jsonb, 'addToQueue', $5, 'draft') returning id, status`,
      [buf.id, Array.isArray(body.channel_ids) ? body.channel_ids.map(String) : [], text, JSON.stringify([]), item.post_date ? `${item.post_date}T05:30:00.000Z` : null],
    );
    await db.query("update content_calendar_items set buffer_post_id=$1, updated_at=now() where id=$2", [post.id, id]);
    await activity(db, "social", "Created Buffer draft from content calendar", { calendar_item_id: id, post_id: post.id });
    return { ok: true, post_id: post.id, status: "draft" };
  });

  route("POST", "social/calendar/refresh", "Manual read-only refresh from the Content Calendar Google Sheet (or uploaded .xlsx)", async ({ db, body }) => {
    try {
      if (typeof body.file_base64 === "string" && body.file_base64.trim()) {
        const wb = parseXlsxBuffer(Buffer.from(body.file_base64, "base64"));
        const res = await importContentCalendarWorkbook(db, wb, "xlsx_upload");
        await activity(db, "sync", `Imported ${res.total} rows into Content calendar`, res.counts);
        return res;
      }
      const res = await refreshContentCalendarFromSheet(db);
      await activity(db, "sync", `Refreshed Content calendar (${res.total} rows)`, res.counts);
      return res;
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  });

  // ---------- Idea banks & Content Type Guide ----------
  route("POST", "social/idea-banks", "Add an item to an idea bank", async ({ db, body }) => {
    await ensureSocialCalendars(db);
    const bank = String(need(body.bank, "bank"));
    if (!["reel_video", "hook_steps", "carousel_ideas"].includes(bank)) throw new HttpError(400, "Invalid bank");
    const [row] = await db.query(
      "insert into content_idea_banks(bank, title, content, notes, status) values ($1,$2,$3,$4,$5) returning *",
      [bank, body.title ?? null, body.content ?? null, body.notes ?? null, body.status ?? "Idea"],
    );
    return row;
  });

  route("PATCH", "social/idea-banks/:id", "Edit an idea bank item", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const [row] = await db.query(
      `update content_idea_banks set
         title = coalesce($2, title), content = coalesce($3, content),
         notes = coalesce($4, notes), status = coalesce($5, status), updated_at = now()
       where id = $1 returning *`,
      [id, body.title ?? null, body.content ?? null, body.notes ?? null, body.status ?? null],
    );
    if (!row) throw new HttpError(404, "Not found");
    return row;
  });

  route("POST", "social/type-guides", "Add a Content Type Guide entry", async ({ db, body }) => {
    await ensureSocialCalendars(db);
    const ct = String(need(body.content_type, "content_type")).trim();
    const [row] = await db.query(
      "insert into content_type_guides(content_type, required_fields, caption_tips, design_notes) values ($1,$2,$3,$4) returning *",
      [ct, body.required_fields ?? null, body.caption_tips ?? null, body.design_notes ?? null],
    );
    return row;
  });

  route("PATCH", "social/type-guides/:id", "Edit a Content Type Guide entry", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const [row] = await db.query(
      `update content_type_guides set
         content_type = coalesce($2, content_type), required_fields = coalesce($3, required_fields),
         caption_tips = coalesce($4, caption_tips), design_notes = coalesce($5, design_notes), updated_at = now()
       where id = $1 returning *`,
      [id, body.content_type ?? null, body.required_fields ?? null, body.caption_tips ?? null, body.design_notes ?? null],
    );
    if (!row) throw new HttpError(404, "Not found");
    return row;
  });

  // ---------- WhatsApp groups ----------
  route("GET", "social/whatsapp-groups", "WhatsApp groups schedule grid and weekly history", async ({ db }) => {
    await ensureSocialCalendars(db);
    const groups = await db.query(
      `select id, serial_no, name, whatsapp_link, week1_day, week2_day, week3_day, week4_day,
              rules, is_removed, admin_only, notes, updated_at
       from whatsapp_groups order by nullif(regexp_replace(coalesce(serial_no,''), '[^0-9]', '', 'g'), '')::int nulls last, name`,
    );
    const weeks = await db.query(
      `select id::int, group_id, week_label, week_date::text, status, notes, updated_at, marked_at
       from whatsapp_group_weeks order by week_date asc nulls last, week_label asc`,
    );
    const sync = await getSocialSyncStatus(db);
    return { groups, weeks, sync: sync.whatsapp };
  });

  route("POST", "social/whatsapp-groups", "Create a WhatsApp group", async ({ db, body }) => {
    await ensureSocialCalendars(db);
    const name = String(need(body.name, "name")).trim();
    const [row] = await db.query(
      `insert into whatsapp_groups(serial_no, name, whatsapp_link, week1_day, week2_day, week3_day, week4_day, rules, is_removed, admin_only, notes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [
        body.serial_no ?? null, name, body.whatsapp_link ?? null,
        body.week1_day ?? null, body.week2_day ?? null, body.week3_day ?? null, body.week4_day ?? null,
        body.rules ?? null, Boolean(body.is_removed), Boolean(body.admin_only), body.notes ?? null,
      ],
    );
    await audit(db, "whatsapp_group.create", "whatsapp_groups", String(row.id));
    return row;
  });

  route("PATCH", "social/whatsapp-groups/:id", "Update a WhatsApp group and its rules", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const [row] = await db.query(
      `update whatsapp_groups set
         serial_no = coalesce($2, serial_no),
         name = coalesce($3, name),
         whatsapp_link = coalesce($4, whatsapp_link),
         week1_day = coalesce($5, week1_day),
         week2_day = coalesce($6, week2_day),
         week3_day = coalesce($7, week3_day),
         week4_day = coalesce($8, week4_day),
         rules = coalesce($9, rules),
         is_removed = coalesce($10, is_removed),
         admin_only = coalesce($11, admin_only),
         notes = coalesce($12, notes),
         updated_at = now()
       where id = $1 returning *`,
      [
        id,
        body.serial_no ?? null, body.name ?? null, body.whatsapp_link ?? null,
        body.week1_day ?? null, body.week2_day ?? null, body.week3_day ?? null, body.week4_day ?? null,
        body.rules ?? null,
        body.is_removed === undefined ? null : Boolean(body.is_removed),
        body.admin_only === undefined ? null : Boolean(body.admin_only),
        body.notes ?? null,
      ],
    );
    if (!row) throw new HttpError(404, "Not found");
    await audit(db, "whatsapp_group.update", "whatsapp_groups", id);
    return row;
  });

  route("PATCH", "social/whatsapp-groups/:id/week", "Update a week cell for a WhatsApp group", async ({ db, params, body }) => {
    await ensureSocialCalendars(db);
    const id = uuid(params.id);
    const weekLabel = String(need(body.week_label, "week_label")).trim();
    const status = String(body.status ?? "").trim();
    const [row] = await db.query(
      `insert into whatsapp_group_weeks(group_id, week_label, week_date, status, notes, marked_at, updated_at)
       values ($1, $2, $3, $4, $5, case when $4 = '' then null else now() end, now())
       on conflict (group_id, week_label) do update set
         status = excluded.status,
         marked_at = case when excluded.status = whatsapp_group_weeks.status then whatsapp_group_weeks.marked_at else excluded.marked_at end,
         notes = coalesce(excluded.notes, whatsapp_group_weeks.notes),
         updated_at = now()
       returning id::int, group_id, week_label, week_date::text, status, notes`,
      [id, weekLabel, body.week_date ?? null, status, body.notes ?? null],
    );
    await audit(db, "whatsapp_group_week.update", "whatsapp_group_weeks", `${id}:${weekLabel}`, { status });
    return row;
  });

  route("POST", "social/whatsapp-groups/marks", "Put one mark on many WhatsApp tracker cells at once (bulk marking)", async ({ db, body }) => {
    const status = String(body.status ?? "").trim();
    if (status.length > 60) throw new HttpError(400, "Mark is too long (60 characters at most).");
    const raw = Array.isArray(body.cells) ? body.cells : null;
    if (!raw || !raw.length) throw new HttpError(400, "cells must be a non-empty list");
    if (raw.length > 3000) throw new HttpError(400, "Too many cells at once (3,000 at most).");
    const cells = raw.map((c: unknown) => {
      const o = (c ?? {}) as Record<string, unknown>;
      const label = String(o.week_label ?? "").trim();
      const date = o.week_date == null || o.week_date === "" ? null : String(o.week_date);
      if (!label || label.length > 40) throw new HttpError(400, "Each cell needs a date label.");
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "Cell dates must look like 2026-12-21.");
      return { group_id: uuid(String(o.group_id ?? "")), week_label: label, week_date: date };
    });
    const updated = await markWhatsAppCells(db, cells, status);
    await audit(db, "whatsapp_group_week.bulk_update", "whatsapp_group_weeks", `${updated} cells`, { status, cells: updated });
    return { updated };
  });

  route("POST", "social/whatsapp-groups/refresh", "Manual read-only refresh from the WhatsApp Groups Google Sheet (or uploaded .xlsx)", async ({ db, body }) => {
    try {
      if (typeof body.file_base64 === "string" && body.file_base64.trim()) {
        const wb = parseXlsxBuffer(Buffer.from(body.file_base64, "base64"));
        const res = await importWhatsAppGroupsWorkbook(db, wb, "xlsx_upload");
        await activity(db, "sync", `Imported ${res.groups} WhatsApp groups (${res.weeks} week cells)`);
        return res;
      }
      const res = await refreshWhatsAppGroupsFromSheet(db);
      await activity(db, "sync", `Refreshed WhatsApp groups (${res.groups} groups, ${res.weeks} week cells)`);
      return res;
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  });

  // ---------- ML Suggestions (read-only, never auto-executes) ----------
  route("POST", "social/ml/content-ideas", "Suggest next content ideas from idea banks, hooks, and past posts", ({ db }) => suggestContentIdeas(db));
  route("POST", "social/ml/whatsapp-due", "Suggest WhatsApp groups due this week and flag Missed groups", ({ db }) => suggestWhatsAppDue(db));
  route("POST", "social/ml/reply-classify", "Classify email replies for review (interested / not_interested / opt_out / question)", ({ db, body }) =>
    classifyRepliesMl(db, typeof body.text === "string" ? body.text : undefined),
  );
  route("POST", "social/ml/best-send-time", "Suggest likely best email send time from past human opens", ({ db }) => suggestBestSendTime(db));
}
