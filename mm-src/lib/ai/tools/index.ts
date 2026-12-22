import { tool, type ToolSet } from "@mm/lib/ai/tool";
import { z } from "zod";
import { activity, approvals, audit } from "@mm/lib/app";
import type { Database } from "@mm/lib/db";
import { sendEmail } from "@mm/lib/send";
import { checkRecipient } from "@mm/lib/send-guard";
import { ensureSocialCalendars } from "@mm/lib/social-calendars";
import { suggestWhatsAppDue } from "@mm/lib/social-ml";

const IST = "Asia/Kolkata";

export type PendingConfirmation = {
  id: string;
  action: "sendEmailOrCampaign" | "publishOrScheduleSocialPost" | "sendWhatsAppMessage";
  title: string;
  summary: string;
  warnings: string[];
  payload: Record<string, unknown>;
};

export function buildAgentTools(db: Database, collector: { actions: string[]; pending: PendingConfirmation[] }): ToolSet {
  return {
    // ---------------- Tier A: Analytics & Reads ----------------
    getRecentReplies: tool({
      description: "Get recent email replies from contacts (optionally filtered by days and limit).",
      inputSchema: z.object({
        days: z.number().int().min(1).max(90).optional().default(14),
        limit: z.number().int().min(1).max(50).optional().default(15),
      }),
      execute: async ({ days, limit }) => {
        const rows = await db.query(
          `select c.id as contact_id, c.email::text, c.full_name, a.key as account,
                  to_char(e.occurred_at at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as at_ist,
                  e.meta->>'subject' as subject, coalesce(e.meta->>'snippet', '') as snippet
           from events e
           left join contacts c on c.id = e.contact_id
           left join sender_accounts a on a.id = e.sender_account_id
           where e.type = 'reply' and e.occurred_at >= now() - ($1::int * interval '1 day')
           order by e.occurred_at desc limit $2`,
          [days, limit],
        );
        collector.actions.push(`Read ${rows.length} recent replies`);
        return { count: rows.length, replies: rows };
      },
    }),

    getEmailLogs: tool({
      description: "Search sent/failed email logs by recipient email, account key, status, or recent days.",
      inputSchema: z.object({
        email: z.string().optional(),
        account: z.string().optional(),
        status: z.string().optional(),
        days: z.number().int().min(1).max(180).optional().default(30),
        limit: z.number().int().min(1).max(50).optional().default(20),
      }),
      execute: async ({ email, account, status, days, limit }) => {
        const w = ["coalesce(m.sent_at, m.logged_at) >= now() - ($1::int * interval '1 day')"];
        const v: unknown[] = [days];
        if (email) { v.push(`%${email.trim()}%`); w.push(`m.recipient_email::text ilike $${v.length}`); }
        if (account) { v.push(account.trim().toLowerCase()); w.push(`lower(a.key) = $${v.length}`); }
        if (status) { v.push(status.trim().toLowerCase()); w.push(`lower(m.status) = $${v.length}`); }
        v.push(limit);
        const rows = await db.query(
          `select m.id::int, m.recipient_email::text as email, m.subject, m.status, a.key as account,
                  to_char(coalesce(m.sent_at, m.logged_at) at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as at_ist
           from messages m left join sender_accounts a on a.id = m.sender_account_id
           where ${w.join(" and ")} order by coalesce(m.sent_at, m.logged_at) desc limit $${v.length}`,
          v,
        );
        collector.actions.push(`Checked ${rows.length} email log entries`);
        return { count: rows.length, logs: rows };
      },
    }),

    getBouncesAndDoNotSend: tool({
      description: "Get do-not-send (suppression) entries and recent email bounces.",
      inputSchema: z.object({
        query: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional().default(20),
      }),
      execute: async ({ query, limit }) => {
        const q = query ? `%${query.trim()}%` : null;
        const suppressed = await db.query(
          `select email::text, category, remarks, to_char(added_at at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as added_ist
           from suppression where ($1::text is null or email::text ilike $1) order by added_at desc limit $2`,
          [q, limit],
        );
        const bounces = await db.query(
          `select c.email::text, a.key as account, to_char(e.occurred_at at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as at_ist
           from events e left join contacts c on c.id = e.contact_id left join sender_accounts a on a.id = e.sender_account_id
           where e.type = 'bounce' and ($1::text is null or c.email::text ilike $1) order by e.occurred_at desc limit $2`,
          [q, limit],
        );
        collector.actions.push(`Checked ${suppressed.length} do-not-send & ${bounces.length} bounces`);
        return { suppressed, bounces };
      },
    }),

    getUpcomingCalendarEvents: tool({
      description: "Get upcoming Content Calendar items, open follow-up tasks, and WhatsApp groups due this week.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(60).optional().default(14),
      }),
      execute: async ({ days }) => {
        await ensureSocialCalendars(db);
        const calendar = await db.query(
          `select id, post_date::text, status, content_type, topic, brief_context, platforms_posted_on
           from content_calendar_items
           where not is_archive and post_date >= current_date and post_date <= current_date + ($1::int * interval '1 day')
           order by post_date asc limit 30`,
          [days],
        );
        const tasks = await db.query(
          `select t.id::int, t.title, t.status, to_char(t.due_at at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as due_ist, c.email::text as contact_email
           from tasks t left join contacts c on c.id = t.contact_id
           where t.status = 'open' order by t.due_at asc nulls last limit 20`,
        );
        const wa = await suggestWhatsAppDue(db);
        collector.actions.push(`Checked ${calendar.length} calendar items & ${tasks.length} tasks`);
        return { calendar, tasks, whatsapp_due_count: wa.due_groups.length, whatsapp_missed_count: wa.missed_groups.length };
      },
    }),

    getScheduledPosts: tool({
      description: "Get social posts currently in draft, pending_approval, or scheduled state.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional().default(20),
      }),
      execute: async ({ limit }) => {
        const posts = await db.query(
          `select id, status, text, mode, to_char(due_at at time zone '${IST}', 'YYYY-MM-DD HH24:MI "IST"') as due_ist, created_at
           from social_posts order by created_at desc limit $1`,
          [limit],
        );
        collector.actions.push(`Listed ${posts.length} social posts`);
        return { count: posts.length, posts };
      },
    }),

    getWhatsAppConversationHistory: tool({
      description: "Get WhatsApp groups schedule, posting rules, and weekly posting status history.",
      inputSchema: z.object({
        groupName: z.string().optional(),
        limit: z.number().int().min(1).max(70).optional().default(20),
      }),
      execute: async ({ groupName, limit }) => {
        await ensureSocialCalendars(db);
        const q = groupName ? `%${groupName.trim()}%` : null;
        const groups = await db.query(
          `select id, serial_no, name, rules, week1_day, week2_day, week3_day, week4_day, is_removed, admin_only, notes
           from whatsapp_groups where ($1::text is null or name ilike $1) order by serial_no, name limit $2`,
          [q, limit],
        );
        const due = await suggestWhatsAppDue(db);
        collector.actions.push(`Read ${groups.length} WhatsApp groups`);
        return { groups, current_week: due.current_week, due_count: due.due_groups.length, missed_groups: due.missed_groups.slice(0, 10) };
      },
    }),

    // ---------------- Tier A: Drafting & Internal Updates ----------------
    createEmailDraft: tool({
      description: "Create an internal email draft (saved as a template draft, never sent automatically).",
      inputSchema: z.object({
        to: z.string().email(),
        subject: z.string().min(1),
        body: z.string().min(1),
        segmentId: z.string().optional(),
      }),
      execute: async ({ to, subject, body, segmentId }) => {
        const reasons = await checkRecipient(db, to);
        const [tpl] = await db.query<{ id: string }>(
          `insert into templates(name, subject, body_html, body_text)
           values ($1, $2, $3, $4) returning id`,
          [`Draft to ${to} (${new Date().toISOString().slice(0, 10)})`, subject, `<p>${body.replace(/\n/g, "<br/>")}</p>`, body],
        );
        await activity(db, "draft", `Agent created email draft for ${to}: ${subject}`, { template_id: tpl.id, segment_id: segmentId ?? null });
        collector.actions.push(`✓ Email Draft Created (${to})`);
        return {
          ok: true,
          draft_id: tpl.id,
          to,
          subject,
          guard_warnings: reasons.map((r) => r.label),
        };
      },
    }),

    createSocialPostDraft: tool({
      description: "Create a social post draft (never publishes automatically).",
      inputSchema: z.object({
        platform: z.string().min(1),
        content: z.string().min(1),
        mediaUrl: z.string().optional(),
        scheduledTime: z.string().optional(),
      }),
      execute: async ({ platform, content, mediaUrl, scheduledTime }) => {
        await ensureSocialCalendars(db);
        const postDate = scheduledTime ? scheduledTime.slice(0, 10) : null;
        const [cal] = await db.query<{ id: string }>(
          `insert into content_calendar_items(source_tab, is_archive, post_date, status, content_type, topic, brief_context, platforms_posted_on, drive_link)
           values ('app', false, $1, 'Idea', 'Social Post', $2, $3, $4, $5) returning id`,
          [postDate, content.slice(0, 80), content, [platform], mediaUrl ?? null],
        );
        const [buf] = await db.query<{ id: string }>("select id from buffer_accounts order by created_at limit 1");
        let bufferDraftId: string | null = null;
        if (buf) {
          const [p] = await db.query<{ id: string }>(
            `insert into social_posts(buffer_account_id, channel_ids, text, media, mode, due_at, status)
             values ($1, '{}', $2, $3::jsonb, $4, $5, 'draft') returning id`,
            [buf.id, content, JSON.stringify(mediaUrl ? [{ url: mediaUrl, type: "image" }] : []), scheduledTime ? "customScheduled" : "addToQueue", scheduledTime ?? null],
          );
          bufferDraftId = p.id;
        }
        await activity(db, "social", `Agent created ${platform} draft`, { calendar_id: cal.id, buffer_draft_id: bufferDraftId });
        collector.actions.push(`✓ Social Draft Created (${platform})`);
        return { ok: true, calendar_item_id: cal.id, buffer_draft_id: bufferDraftId, platform, status: "draft" };
      },
    }),

    createCalendarEvent: tool({
      description: "Create a calendar event or follow-up task (checks for duplicates on the same date & title first).",
      inputSchema: z.object({
        title: z.string().min(1),
        startTime: z.string().min(4),
        endTime: z.string().optional(),
        description: z.string().optional(),
        relatedContactEmail: z.string().optional(),
      }),
      execute: async ({ title, startTime, endTime, description, relatedContactEmail }) => {
        await ensureSocialCalendars(db);
        const postDate = startTime.slice(0, 10);
        const [dup] = await db.query<{ id: string }>(
          "select id from content_calendar_items where not is_archive and post_date=$1 and lower(coalesce(topic,''))=lower($2) limit 1",
          [postDate, title.trim()],
        );
        if (dup) {
          return { ok: false, duplicate: true, existing_id: dup.id, message: `An event "${title}" already exists on ${postDate}.` };
        }
        const [item] = await db.query<{ id: string }>(
          `insert into content_calendar_items(source_tab, is_archive, post_date, status, content_type, topic, brief_context, remarks)
           values ('app', false, $1, 'Scheduled', 'Calendar Event', $2, $3, $4) returning id`,
          [postDate, title.trim(), description ?? null, [startTime, endTime].filter(Boolean).join(" – ")],
        );
        let taskId: number | null = null;
        if (relatedContactEmail) {
          const [c] = await db.query<{ id: string }>("select id from contacts where lower(email::text)=lower($1) limit 1", [relatedContactEmail]);
          if (c) {
            const [t] = await db.query<{ id: number }>("insert into tasks(contact_id, title, due_at, status) values ($1,$2,$3,'open') returning id::int", [c.id, title.trim(), startTime]);
            taskId = t.id;
          }
        }
        await activity(db, "note", `Agent scheduled calendar event: ${title} (${postDate})`, { id: item.id, task_id: taskId });
        collector.actions.push(`✓ Calendar Event Created (${title})`);
        return { ok: true, event_id: item.id, task_id: taskId, date: postDate, title };
      },
    }),

    rescheduleCalendarEvent: tool({
      description: "Reschedule an existing calendar event or task by ID.",
      inputSchema: z.object({
        eventId: z.string().min(1),
        newStartTime: z.string().min(4),
        newEndTime: z.string().optional(),
      }),
      execute: async ({ eventId, newStartTime, newEndTime }) => {
        await ensureSocialCalendars(db);
        const postDate = newStartTime.slice(0, 10);
        if (/^\d+$/.test(eventId)) {
          const [t] = await db.query<{ id: number }>("update tasks set due_at=$2 where id=$1 returning id::int", [Number(eventId), newStartTime]);
          if (!t) return { ok: false, message: "Task not found" };
          collector.actions.push(`✓ Task #${eventId} Rescheduled`);
          return { ok: true, task_id: t.id, new_start_time: newStartTime };
        }
        const [row] = await db.query<{ id: string }>(
          "update content_calendar_items set post_date=$2, remarks=$3, updated_at=now() where id=$1 and not is_archive returning id",
          [eventId, postDate, [newStartTime, newEndTime].filter(Boolean).join(" – ")],
        );
        if (!row) return { ok: false, message: "Calendar event not found or is archived" };
        collector.actions.push(`✓ Calendar Event Rescheduled (${postDate})`);
        return { ok: true, event_id: row.id, new_date: postDate };
      },
    }),

    tagOrUpdateContact: tool({
      description: "Add tags or update lifecycle stage for an existing contact by ID or email.",
      inputSchema: z.object({
        contactIdOrEmail: z.string().min(1),
        tags: z.array(z.string()).optional(),
        status: z.enum(["lead", "engaged", "replied", "meeting", "customer", "lost"]).optional(),
      }),
      execute: async ({ contactIdOrEmail, tags, status }) => {
        const key = contactIdOrEmail.trim();
        const isUuid = /^[0-9a-f-]{36}$/i.test(key);
        const [c] = await db.query<{ id: string; email: string }>(
          isUuid ? "select id, email::text from contacts where id=$1" : "select id, email::text from contacts where lower(email::text)=lower($1) limit 1",
          [key],
        );
        if (!c) return { ok: false, message: `Contact not found: ${key}` };
        if (status) {
          await db.query("update contacts set lifecycle_stage=$2, updated_at=now() where id=$1", [c.id, status]);
        }
        if (tags?.length) {
          for (const raw of tags) {
            const name = raw.trim();
            if (!name) continue;
            const [t] = await db.query<{ id: number }>(
              "insert into tags(name) values ($1) on conflict(name) do update set name=excluded.name returning id::int",
              [name],
            );
            await db.query("insert into contact_tags(contact_id, tag_id) values ($1,$2) on conflict do nothing", [c.id, t.id]);
          }
        }
        await audit(db, "contact.agent_update", "contacts", c.id, { tags, status });
        collector.actions.push(`✓ Contact Updated (${c.email})`);
        return { ok: true, contact_id: c.id, email: c.email, tags: tags ?? [], status: status ?? null };
      },
    }),

    searchContacts: tool({
      description: "Search contacts by tag name, city, company, name, or email. Also reports how many are suppressed (do-not-send).",
      inputSchema: z.object({
        tag: z.string().optional(),
        city: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      execute: async ({ tag, city, query, limit }) => {
        const conds: string[] = [];
        const params: unknown[] = [];
        if (tag?.trim()) {
          params.push(`%${tag.trim()}%`);
          const idx = params.length;
          conds.push(`(exists (select 1 from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id and t.name ilike $${idx}) or coalesce(c.city,'') ilike $${idx})`);
        }
        if (city?.trim()) {
          params.push(`%${city.trim()}%`);
          conds.push(`coalesce(c.city,'') ilike $${params.length}`);
        }
        if (query?.trim()) {
          params.push(`%${query.trim()}%`);
          const idx = params.length;
          conds.push(`(c.email::text ilike $${idx} or coalesce(c.full_name,'') ilike $${idx} or coalesce(c.first_name,'') ilike $${idx} or coalesce(co.name,'') ilike $${idx})`);
        }
        const where = conds.length ? `where ${conds.join(" and ")}` : "";
        const [cnt] = await db.query<{ total: number; suppressed: number }>(
          `select count(*)::int as total,
                  count(*) filter (where exists (select 1 from suppression s where lower(s.email::text)=lower(c.email::text)))::int as suppressed
           from contacts c left join companies co on co.id=c.company_id ${where}`,
          params,
        );
        params.push(limit);
        const rows = await db.query<{ id: string; email: string; name: string | null; company: string | null; city: string | null; tags: string[] }>(
          `select c.id, c.email::text as email, coalesce(nullif(c.full_name,''), c.first_name) as name, co.name as company, c.city,
                  coalesce((select array_agg(t.name order by t.name) from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id), '{}') as tags
           from contacts c left join companies co on co.id=c.company_id ${where}
           order by c.updated_at desc nulls last, c.email limit $${params.length}`,
          params,
        );
        collector.actions.push(`Found ${cnt?.total ?? 0} contacts`);
        return {
          total_matching: cnt?.total ?? 0,
          suppressed_count: cnt?.suppressed ?? 0,
          eligible_count: Math.max(0, (cnt?.total ?? 0) - (cnt?.suppressed ?? 0)),
          contacts: rows,
        };
      },
    }),

    listEmailTemplates: tool({
      description: "List or search saved email templates (e.g. Productivity Shastra) with ID, name, subject, and preview.",
      inputSchema: z.object({
        query: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      execute: async ({ query, limit }) => {
        const q = query?.trim() ? `%${query.trim()}%` : null;
        const rows = await db.query<{ id: string; name: string; subject: string; mode: string; updated_at: string }>(
          `select id, name, subject, mode, updated_at
           from email_templates
           where ($1::text is null or name ilike $1 or subject ilike $1)
           order by updated_at desc limit $2`,
          [q, limit],
        );
        collector.actions.push(`Read ${rows.length} templates`);
        return { templates: rows };
      },
    }),

    listCampaigns: tool({
      description: "List recent email campaigns with status, offer, and enrollment counts.",
      inputSchema: z.object({
        query: z.string().optional(),
        limit: z.number().int().min(1).max(30).default(15),
      }),
      execute: async ({ query, limit }) => {
        const q = query?.trim() ? `%${query.trim()}%` : null;
        const rows = await db.query<{ id: string; name: string; offer: string | null; status: string; enrolled: number; updated_at: string }>(
          `select c.id, c.name, c.offer, c.status,
                  (select count(*)::int from enrollments e where e.campaign_id=c.id) as enrolled,
                  c.updated_at
           from campaigns c
           where ($1::text is null or c.name ilike $1 or coalesce(c.offer,'') ilike $1)
           order by c.updated_at desc limit $2`,
          [q, limit],
        );
        collector.actions.push(`Read ${rows.length} campaigns`);
        return { campaigns: rows };
      },
    }),

    createCampaignDraft: tool({
      description: "Create a DRAFT email campaign (never sends or starts automatically) from matching contacts (by tag, city, or contactIds) and an optional email template.",
      inputSchema: z.object({
        name: z.string().min(1),
        offer: z.string().optional(),
        description: z.string().optional(),
        tag: z.string().optional(),
        city: z.string().optional(),
        contactIds: z.array(z.string().uuid()).optional(),
        templateId: z.string().uuid().optional(),
        templateName: z.string().optional(),
        subject: z.string().optional(),
        scheduledDate: z.string().optional(),
      }),
      execute: async ({ name, offer, description, tag, city, contactIds, templateId, templateName, subject, scheduledDate }) => {
        // 1. Resolve template if provided
        let tpl: { id: string; name: string; subject: string } | undefined;
        if (templateId) {
          [tpl] = await db.query<{ id: string; name: string; subject: string }>("select id, name, subject from email_templates where id=$1", [templateId]);
        } else if (templateName?.trim()) {
          const words = templateName.trim().split(/\s+/).filter(Boolean);
          const allTpls = await db.query<{ id: string; name: string; subject: string }>("select id, name, subject from email_templates order by updated_at desc limit 50");
          const lower = templateName.trim().toLowerCase();
          tpl = allTpls.find((t) => t.name.toLowerCase().includes(lower))
            ?? allTpls.find((t) => words.some((w) => w.length >= 4 && t.name.toLowerCase().includes(w.toLowerCase())));
        }

        // 2. Find matching contacts
        let ids: string[] = contactIds ?? [];
        if (!ids.length && (tag?.trim() || city?.trim())) {
          const conds: string[] = [];
          const params: unknown[] = [];
          if (tag?.trim()) {
            params.push(`%${tag.trim()}%`);
            const idx = params.length;
            conds.push(`(exists (select 1 from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id and t.name ilike $${idx}) or coalesce(c.city,'') ilike $${idx})`);
          }
          if (city?.trim()) {
            params.push(`%${city.trim()}%`);
            conds.push(`coalesce(c.city,'') ilike $${params.length}`);
          }
          const matched = await db.query<{ id: string }>(`select c.id from contacts c where ${conds.join(" and ")} limit 500`, params);
          ids = matched.map((r) => r.id);
        }

        // 3. Create static list (excluding suppressed contacts)
        let listId: string | null = null;
        let added = 0;
        let skipped = 0;
        if (ids.length) {
          const [l] = await db.query<{ id: string }>(
            "insert into lists(name, kind) values ($1, 'static') returning id",
            [`${name.slice(0, 90)} (${new Date().toISOString().slice(0, 10)})`],
          );
          listId = l.id;
          const ins = await db.query<{ contact_id: string }>(
            `insert into list_members(list_id, contact_id)
             select $1, c.id from contacts c
             where c.id = any($2::uuid[]) and not exists (select 1 from suppression s where lower(s.email::text)=lower(c.email::text))
             on conflict do nothing returning contact_id`,
            [listId, ids],
          );
          added = ins.length;
          skipped = ids.length - added;
        }

        // 4. Build draft campaign workflow
        const effectiveSubject = subject?.trim() || tpl?.subject || name;
        const nodes: Record<string, unknown>[] = [
          { id: "trigger", type: "trigger", position: { x: 260, y: 40 }, data: listId ? { listId } : {} },
        ];
        const edges: Record<string, unknown>[] = [];
        if (tpl || effectiveSubject) {
          nodes.push({
            id: "email_1",
            type: "send",
            position: { x: 260, y: 180 },
            data: {
              label: tpl?.name || "Email 1",
              templateId: tpl?.id ?? null,
              subject: effectiveSubject,
            },
          });
          edges.push({ id: "e_trigger_email_1", source: "trigger", target: "email_1" });
        }

        const wf = { nodes, edges };
        const [cp] = await db.query<{ id: string }>(
          `insert into campaigns(name, offer, description, status, start_at, workflow)
           values ($1, $2, $3, 'draft', $4, $5::jsonb) returning id`,
          [name.slice(0, 200), offer?.slice(0, 60) ?? null, description?.slice(0, 2000) ?? null, scheduledDate ? `${scheduledDate.slice(0, 10)}T06:00:00Z` : null, JSON.stringify(wf)],
        );
        await activity(db, "campaign_run", `Agent created draft campaign: ${name} (${added} recipients)`, { campaign: cp.id, list_id: listId, template_id: tpl?.id ?? null });
        collector.actions.push(`✓ Draft Campaign Created (${name})`);
        return {
          ok: true,
          campaign_id: cp.id,
          url: `/campaigns/${cp.id}`,
          name,
          status: "draft",
          list_id: listId,
          matched_contacts: ids.length,
          recipient_count: added,
          skipped_do_not_send: skipped,
          template: tpl ?? null,
          subject: effectiveSubject,
          scheduled_date: scheduledDate ?? null,
        };
      },
    }),

    // ---------------- Tier B: High-Impact External Actions (HITL Confirmation Required) ----------------
    sendEmailOrCampaign: tool({
      description: "Queue an irreversible email send for user confirmation. NEVER executes immediately.",
      inputSchema: z.object({
        mode: z.enum(["single", "campaign"]),
        recipients: z.array(z.string().email()).min(1),
        subject: z.string().min(1),
        body: z.string().min(1),
        accountKey: z.string().optional(),
      }),
      execute: async ({ mode, recipients, subject, body, accountKey }) => {
        const warnings: string[] = [];
        for (const r of recipients.slice(0, 10)) {
          const reasons = await checkRecipient(db, r);
          if (reasons.length) warnings.push(`${r}: ${reasons.map((x) => x.label).join(", ")}`);
        }
        const pending: PendingConfirmation = {
          id: `confirm-${Date.now()}-${collector.pending.length + 1}`,
          action: "sendEmailOrCampaign",
          title: `Confirm ${mode === "campaign" ? "Campaign Email" : "Email"} Send`,
          summary: `To: ${recipients.join(", ")} | Subject: ${subject}`,
          warnings,
          payload: { mode, recipients, subject, body, accountKey: accountKey ?? null },
        };
        collector.pending.push(pending);
        collector.actions.push(`⏳ Awaiting Email Approval (${recipients.length} recipient${recipients.length > 1 ? "s" : ""})`);
        return { status: "PENDING_CONFIRMATION", confirmation: pending };
      },
    }),

    publishOrScheduleSocialPost: tool({
      description: "Queue a public social post publish or schedule for user confirmation. NEVER executes immediately.",
      inputSchema: z.object({
        platform: z.string().min(1),
        content: z.string().min(1),
        mediaUrl: z.string().optional(),
        publishNow: z.boolean().optional().default(false),
        scheduledTime: z.string().optional(),
      }),
      execute: async ({ platform, content, mediaUrl, publishNow, scheduledTime }) => {
        const pending: PendingConfirmation = {
          id: `confirm-${Date.now()}-${collector.pending.length + 1}`,
          action: "publishOrScheduleSocialPost",
          title: `Confirm ${publishNow ? "Live Publish" : "Scheduled Post"} (${platform})`,
          summary: `${platform}${scheduledTime ? ` at ${scheduledTime}` : ""}: ${content.slice(0, 120)}`,
          warnings: [],
          payload: { platform, content, mediaUrl: mediaUrl ?? null, publishNow, scheduledTime: scheduledTime ?? null },
        };
        collector.pending.push(pending);
        collector.actions.push(`⏳ Awaiting ${platform} Post Approval`);
        return { status: "PENDING_CONFIRMATION", confirmation: pending };
      },
    }),

    sendWhatsAppMessage: tool({
      description: "Queue a WhatsApp message for user confirmation. NEVER executes immediately.",
      inputSchema: z.object({
        phone: z.string().min(5),
        templateName: z.string().optional(),
        messageText: z.string().min(1),
        variables: z.record(z.string(), z.string()).optional(),
      }),
      execute: async ({ phone, templateName, messageText, variables }) => {
        const pending: PendingConfirmation = {
          id: `confirm-${Date.now()}-${collector.pending.length + 1}`,
          action: "sendWhatsAppMessage",
          title: `Confirm WhatsApp Message to ${phone}`,
          summary: `${templateName ? `Template ${templateName}: ` : ""}${messageText.slice(0, 120)}`,
          warnings: [],
          payload: { phone, templateName: templateName ?? null, messageText, variables: variables ?? {} },
        };
        collector.pending.push(pending);
        collector.actions.push(`⏳ Awaiting WhatsApp Approval (${phone})`);
        return { status: "PENDING_CONFIRMATION", confirmation: pending };
      },
    }),
  };
}

/**
 * Executes a Tier B action ONLY after explicit user confirmation.
 * All email sends go strictly through lib/send.ts (gated by allow_send, LIVE_SEND_APPROVED, and do-not-send guard).
 */
export async function executeConfirmedAction(
  db: Database,
  action: PendingConfirmation["action"],
  payload: Record<string, unknown>,
  actor = "admin",
) {
  if (action === "sendEmailOrCampaign") {
    const recipients = Array.isArray(payload.recipients) ? payload.recipients.map(String) : [];
    const subject = String(payload.subject ?? "");
    const body = String(payload.body ?? "");
    const html = `<p>${body.replace(/\n/g, "<br/>")}</p>`;
    const accountKey = payload.accountKey ? String(payload.accountKey) : null;
    const [acc] = accountKey
      ? await db.query<{ id: string }>("select id from sender_accounts where lower(key)=lower($1) limit 1", [accountKey])
      : await db.query<{ id: string }>("select id from sender_accounts where (status='active' or direct_send) and secret_ciphertext is not null limit 1");
    if (!acc) {
      return { ok: false, message: "No activated sending account with credentials is available. Activate one in Sending accounts first." };
    }
    const results = [];
    for (const email of recipients) {
      const [c] = await db.query<{ id: string }>("select id from contacts where lower(email::text)=lower($1) limit 1", [email]);
      if (!c) {
        results.push({ email, ok: false, error: "Contact not found in database" });
        continue;
      }
      try {
        const r = await sendEmail(db, { accountId: acc.id, contactId: c.id, subject, html, test: false, approve: true, override: false, actor });
        results.push({ email, ok: true, message_id: r.message_id });
      } catch (e) {
        results.push({ email, ok: false, error: (e as Error).message });
      }
    }
    await audit(db, "agent.confirm_email", "messages", null, { count: recipients.length, results });
    return { ok: results.some((r) => r.ok), action, results };
  }

  if (action === "publishOrScheduleSocialPost") {
    const content = String(payload.content ?? "");
    const mediaUrl = payload.mediaUrl ? String(payload.mediaUrl) : null;
    const publishNow = Boolean(payload.publishNow);
    const scheduledTime = payload.scheduledTime ? String(payload.scheduledTime) : null;
    const [buf] = await db.query<{ id: string }>("select id from buffer_accounts order by created_at limit 1");
    if (!buf) {
      return { ok: false, message: "No Buffer account is connected under Social → Accounts." };
    }
    const ap = await approvals(db);
    const status = ap.allow_publish ? "queued" : "pending_approval";
    const [post] = await db.query<{ id: string }>(
      `insert into social_posts(buffer_account_id, channel_ids, text, media, mode, due_at, status)
       values ($1, '{}', $2, $3::jsonb, $4, $5, $6) returning id`,
      [buf.id, content, JSON.stringify(mediaUrl ? [{ url: mediaUrl, type: "image" }] : []), publishNow ? "shareNow" : scheduledTime ? "customScheduled" : "addToQueue", scheduledTime, status],
    );
    await audit(db, "agent.confirm_social", "social_posts", post.id, { status, allow_publish: ap.allow_publish });
    return {
      ok: true,
      action,
      post_id: post.id,
      status,
      note: ap.allow_publish ? "Queued for Buffer." : "Saved as pending_approval because allow_publish is off in Settings → Approvals.",
    };
  }

  if (action === "sendWhatsAppMessage") {
    await audit(db, "agent.confirm_whatsapp", "whatsapp", null, { phone: payload.phone, executed: false, reason: "WhatsApp Business API not configured" });
    return {
      ok: false,
      action,
      message: "WhatsApp Business API is not configured on this instance (no message was sent).",
    };
  }

  return { ok: false, message: `Unknown action: ${action}` };
}
