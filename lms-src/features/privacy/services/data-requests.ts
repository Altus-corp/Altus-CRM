import "server-only";
import { createHash } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { getEnv } from "@lms/config/env";
import { audit } from "@lms/lib/server/audit";
import { hasRole, type Actor } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { adminClient, MEDIA_BUCKET } from "@lms/lib/server/supabase";
import { NotFoundError, RuleViolationError, ValidationError } from "@lms/lib/shared/errors";

/**
 * Data requests (05 §PII, Phase 8): an Admin finds a prospect or a user, downloads
 * everything the LMS holds about them as JSON, or erases them.
 *
 * Erasing keeps the rows that other people's numbers are built from (shares, links, watch
 * %, tasks, learning progress), so dashboards and audit trails stay correct, but removes
 * every field that identifies or describes the person. For a prospect, a salted hash of
 * the mobile and email is kept in `erased_contacts`, so nobody can add or message them
 * again by mistake. The audit log is append-only and is kept as the legal record.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ERASED_NAME = "Erased prospect";

export const eraseSchema = z.object({
  reason: z.string().trim().min(5, "Say why (for the audit log).").max(300),
  confirm: z.literal("ERASE", { error: "Type ERASE to confirm." }),
});

function requireAdmin(actor: Actor) {
  if (!hasRole(actor, "admin")) throw new NotFoundError();
}

/** Salted SHA-256 of a normalised mobile (E.164) or email (lower case). */
export function contactHash(value: string): string {
  return createHash("sha256")
    .update(`${getEnv().IP_HASH_SALT}:contact:${value.trim().toLowerCase()}`)
    .digest("hex");
}

/** True when this mobile or email belonged to an erased prospect. */
export async function isErasedContact(
  tx: Tx,
  mobile: string | null,
  email: string | null,
): Promise<boolean> {
  const hashes = [mobile, email].filter((v): v is string => !!v).map(contactHash);
  if (!hashes.length) return false;
  const row = await tx
    .selectFrom("erased_contacts")
    .select("hash")
    .where("hash", "in", hashes)
    .executeTakeFirst();
  return !!row;
}

/** A placeholder that satisfies the E.164 check and stays unique (+999 is unassigned). */
export function erasedMobile(leadNo: string): string {
  const digits = leadNo.replace(/\D/g, "").slice(-10).padStart(10, "0");
  return `+9990${digits}`;
}

export type Subject =
  | { kind: "lead"; id: string; label: string; detail: string; erased: boolean }
  | { kind: "user"; id: string; label: string; detail: string; status: string };

/** Search by lead number, mobile, email or name. */
export async function findSubjects(actor: Actor, q: string): Promise<Subject[]> {
  requireAdmin(actor);
  const term = q.trim();
  if (term.length < 3) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const digits = term.replace(/[^\d+]/g, "");
  return withSystem(async (tx) => {
    const leads = await sql<{
      id: string;
      lead_no: string;
      full_name: string;
      mobile_e164: string;
      owner: string;
    }>`
      select l.id, l.lead_no, l.full_name, l.mobile_e164, o.full_name as owner
      from lms.leads l join lms.users o on o.id = l.owner_id
      where l.lead_no ilike ${term} or l.full_name ilike ${like} or l.email::text ilike ${like}
        or (${digits.length >= 6} and l.mobile_e164 like ${`%${digits.replace(/^\+/, "")}%`})
      order by l.created_at desc limit 20`.execute(tx);
    const users = await sql<{
      id: string;
      full_name: string;
      email: string;
      status: string;
      roles: string[];
    }>`
      select u.id, u.full_name, u.email::text as email, u.status,
        coalesce(array_agg(r.role::text) filter (where r.role is not null), '{}') as roles
      from lms.users u left join lms.user_roles r on r.user_id = u.id
      where u.full_name ilike ${like} or u.email::text ilike ${like}
        or (${digits.length >= 6} and u.mobile_e164 like ${`%${digits.replace(/^\+/, "")}%`})
      group by u.id order by u.full_name limit 20`.execute(tx);
    return [
      ...leads.rows.map((l): Subject => ({
        kind: "lead",
        id: l.id,
        label: `${l.full_name} · ${l.lead_no}`,
        detail: `Prospect · owner ${l.owner}`,
        erased: l.full_name === ERASED_NAME,
      })),
      ...users.rows.map((u): Subject => ({
        kind: "user",
        id: u.id,
        label: u.full_name,
        detail: `${u.email} · ${u.roles.join(", ") || "no role"}`,
        status: u.status,
      })),
    ];
  });
}

async function rows(tx: Tx, query: ReturnType<typeof sql>) {
  return (await query.execute(tx)).rows;
}

/** Everything held about one prospect, for a data access request. */
export async function exportLead(actor: Actor, id: string, requestId: string) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const lead = (await rows(tx, sql`select * from lms.leads where id = ${id}`))[0];
    if (!lead) throw new NotFoundError("Prospect not found.");
    const links = sql`(select id from lms.tracked_links where lead_id = ${id})`;
    const data = {
      exportedAt: new Date().toISOString(),
      subject: "prospect",
      lead,
      products: await rows(tx, sql`select * from lms.lead_products where lead_id = ${id}`),
      activities: await rows(
        tx,
        sql`select * from lms.lead_activities where lead_id = ${id} order by occurred_at`,
      ),
      calls: await rows(tx, sql`select * from lms.call_logs where lead_id = ${id} order by at`),
      shares: await rows(
        tx,
        sql`select * from lms.share_batches where lead_id = ${id} order by created_at`,
      ),
      links: await rows(
        tx,
        sql`select id, demo_video_id, source, created_at, expires_at, revoked_at, first_opened_at,
          open_count, furthest_second, watch_percent from lms.tracked_links where lead_id = ${id}`,
      ),
      linkEvents: await rows(
        tx,
        sql`select link_id, kind, at, device, detail from lms.link_events
          where link_id in ${links} order by at`,
      ),
      feedback: await rows(tx, sql`select * from lms.feedback_responses where lead_id = ${id}`),
      meetings: await rows(
        tx,
        sql`select m.id, m.scheduled_for, m.started_at, m.ended_at, m.attendees, m.summary,
          m.action_points, m.status, t.text as transcript
          from lms.meetings m left join lms.meeting_transcripts t on t.meeting_id = m.id
          where m.lead_id = ${id}`,
      ),
      tasks: await rows(
        tx,
        sql`select id, kind, title, details, status, due_at, closed_at, outcome_notes
          from lms.tasks where lead_id = ${id}`,
      ),
      nurture: await rows(tx, sql`select * from lms.nurture_runs where lead_id = ${id}`),
      messages: await rows(
        tx,
        sql`select id, channel, to_address, rendered_subject, rendered_body, status, created_at,
          sent_at from lms.outbound_messages where related_type = 'lead' and related_id = ${id}
          order by created_at`,
      ),
      stopRequests: await rows(
        tx,
        sql`select * from lms.share_stop_requests where lead_id = ${id}`,
      ),
    };
    await audit(tx, {
      actor,
      action: "privacy.export",
      entityType: "lead",
      entityId: id,
      requestId,
    });
    return data;
  });
}

/** Removes everything that identifies a prospect; keeps anonymous counts (irreversible). */
export async function eraseLead(
  actor: Actor,
  id: string,
  input: z.output<typeof eraseSchema>,
  requestId: string,
) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const lead = await tx
      .selectFrom("leads")
      .select(["id", "lead_no", "full_name", "mobile_e164", "email"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!lead) throw new NotFoundError("Prospect not found.");
    if (lead.full_name === ERASED_NAME)
      throw new RuleViolationError("ALREADY_ERASED", "This prospect was already erased.");

    const contacts = [
      { value: lead.mobile_e164, kind: "mobile" },
      ...(lead.email ? [{ value: String(lead.email), kind: "email" }] : []),
    ];
    for (const c of contacts) {
      await tx
        .insertInto("erased_contacts")
        .values({ hash: contactHash(c.value), kind: c.kind })
        .onConflict((oc) => oc.column("hash").doNothing())
        .execute();
    }
    const now = new Date();
    const links = sql`(select id from lms.tracked_links where lead_id = ${id})`;
    const statements = [
      sql`update lms.leads set full_name = ${ERASED_NAME}, mobile_e164 = ${erasedMobile(lead.lead_no)},
          email = null, company = null, city = null, relationship = null, needs = '{}',
          team_size = null, best_time_to_call = null, next_follow_up_at = null,
          contact_status = 'dnd', consent_status = 'withdrawn',
          consent_withdrawn_at = coalesce(consent_withdrawn_at, ${now})
        where id = ${id}`,
      sql`update lms.lead_activities set summary = 'Erased', payload = '{}'::jsonb where lead_id = ${id}`,
      sql`update lms.call_logs set notes = null where lead_id = ${id}`,
      sql`update lms.share_batches set personal_line = null, message_rendered = '[erased]',
          email_subject = null where lead_id = ${id}`,
      sql`update lms.tracked_links set revoked_at = coalesce(revoked_at, ${now}) where lead_id = ${id}`,
      sql`update lms.link_events set device = '{}'::jsonb, ip_hash = null, detail = null
        where link_id in ${links}`,
      sql`update lms.feedback_responses set answers = '{}'::jsonb where lead_id = ${id}`,
      sql`delete from lms.meeting_transcripts where meeting_id in
        (select id from lms.meetings where lead_id = ${id})`,
      sql`update lms.meetings set attendees = '[]'::jsonb, summary = null, action_points = '[]'::jsonb,
          transcript_path = null, recording_url = null,
          transcript_status = case when transcript_status = 'saved' then 'unavailable' else transcript_status end
        where lead_id = ${id}`,
      sql`update lms.tasks set title = 'Follow-up (erased prospect)', details = null,
          outcome_notes = null, draft = '{}'::jsonb where lead_id = ${id}`,
      // opted_out: a permanent stop, so the run can never restart (Z5 rule 2).
      sql`update lms.nurture_runs set status = 'stopped', stop_reason = 'opted_out',
          next_send_at = null, ended_at = coalesce(ended_at, ${now})
        where lead_id = ${id} and status in ('running', 'paused')`,
      sql`update lms.nurture_runs set stop_note = null where lead_id = ${id}`,
      sql`update lms.outbound_messages set to_address = '[erased]', cc_address = null,
          rendered_subject = null, rendered_body = '[erased]', provider_template = null,
          status = case when status = 'queued' then 'cancelled'::lms.message_status else status end
        where related_type = 'lead' and related_id = ${id}`,
      sql`update lms.share_stop_requests set reason = '[erased]' where lead_id = ${id}`,
      sql`update lms.escalations set title = 'Erased prospect' where subject_type = 'lead'
        and subject_id = ${id}`,
      sql`delete from lms.dnd_entries where mobile_e164 = ${lead.mobile_e164}
        or (${lead.email}::text is not null and lower(email::text) = lower(${lead.email}::text))`,
      sql`delete from lms.blocked_send_attempts where mobile_e164 = ${lead.mobile_e164}
        or (${lead.email}::text is not null and lower(email::text) = lower(${lead.email}::text))`,
      sql`update lms.notifications set title = 'Prospect erased', body = null
        where href like ${`%${id}%`}`,
    ];
    for (const s of statements) await s.execute(tx);
    await audit(tx, {
      actor,
      action: "privacy.erase",
      entityType: "lead",
      entityId: id,
      after: { lead_no: lead.lead_no, reason: input.reason },
      requestId,
    });
    return { erased: true, leadNo: lead.lead_no };
  });
}

/** Everything held about one user (Ambassador or staff), for a data access request. */
export async function exportUser(actor: Actor, id: string, requestId: string) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const user = (
      await rows(
        tx,
        sql`select id, full_name, email::text as email, mobile_e164, photo_path, status,
          invited_at, activated_at, suspended_at, suspended_reason, last_seen_at, created_at
        from lms.users where id = ${id}`,
      )
    )[0];
    if (!user) throw new NotFoundError("User not found.");
    const assignments = sql`(select id from lms.learning_assignments where ambassador_id = ${id})`;
    const data = {
      exportedAt: new Date().toISOString(),
      subject: "user",
      user,
      roles: await rows(tx, sql`select role, granted_at from lms.user_roles where user_id = ${id}`),
      ambassadorProfile:
        (await rows(tx, sql`select * from lms.ambassador_profiles where user_id = ${id}`))[0] ??
        null,
      teams: await rows(
        tx,
        sql`select t.name, m.added_at from lms.sales_team_members m
          join lms.sales_teams t on t.id = m.team_id where m.user_id = ${id}`,
      ),
      learning: await rows(
        tx,
        sql`select a.id, v.title as video, a.ideal_date, a.target_date, a.status, a.completed_at
          from lms.learning_assignments a join lms.learning_videos v on v.id = a.video_id
          where a.ambassador_id = ${id} order by a.ideal_date`,
      ),
      watchSessions: await rows(
        tx,
        sql`select assignment_id, started_at, last_heartbeat_at, ended_furthest, device
          from lms.watch_sessions where assignment_id in ${assignments} order by started_at`,
      ),
      faqAttempts: await rows(
        tx,
        sql`select assignment_id, attempt_no, started_at, submitted_at, score_percent, passed
          from lms.faq_attempts where assignment_id in ${assignments}`,
      ),
      notes: await rows(
        tx,
        sql`select video_id, body, updated_at from lms.learning_notes where ambassador_id = ${id}`,
      ),
      sharesSent: await rows(
        tx,
        sql`select b.id, b.created_at, l.lead_no, b.channels from lms.share_batches b
          join lms.leads l on l.id = b.lead_id where b.sender_id = ${id} order by b.created_at`,
      ),
      tasks: await rows(
        tx,
        sql`select id, kind, title, status, due_at, closed_at from lms.tasks where owner_id = ${id}`,
      ),
      notifications: await rows(
        tx,
        sql`select kind, title, body, created_at, read_at from lms.notifications
          where user_id = ${id} order by created_at`,
      ),
      reportSchedules: await rows(
        tx,
        sql`select report, created_at from lms.report_schedules where user_id = ${id}`,
      ),
      integrations: await rows(
        tx,
        sql`select provider, status, created_at from lms.integration_connections where user_id = ${id}`,
      ),
    };
    await audit(tx, {
      actor,
      action: "privacy.export",
      entityType: "user",
      entityId: id,
      requestId,
    });
    return data;
  });
}

/**
 * Erases a suspended user: name, email, mobile, photo, notes, notifications, saved views,
 * report schedules and Google connection go; their sign-in is deleted. Learning progress,
 * shares and tasks stay, attached to "Former user", so team numbers don't change.
 */
export async function eraseUser(
  actor: Actor,
  id: string,
  input: z.output<typeof eraseSchema>,
  requestId: string,
) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  if (id === actor.id) throw new ValidationError({ id: ["You can't erase yourself."] });
  const result = await withSystem(async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select(["id", "status", "full_name", "photo_path"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new NotFoundError("User not found.");
    if (user.status !== "suspended")
      throw new RuleViolationError("SUSPEND_FIRST", "Suspend the user before erasing them.");
    const statements = [
      sql`update lms.users set full_name = ${`Former user ${id.slice(0, 8)}`},
          email = ${`erased-${id}@erased.invalid`}, mobile_e164 = null, photo_path = null,
          suspended_reason = 'Erased (data request)'
        where id = ${id}`,
      sql`update lms.ambassador_profiles set city = null, region = null where user_id = ${id}`,
      sql`delete from lms.learning_notes where ambassador_id = ${id}`,
      sql`delete from lms.notifications where user_id = ${id}`,
      sql`delete from lms.saved_views where user_id = ${id}`,
      sql`delete from lms.report_schedules where user_id = ${id}`,
      sql`delete from lms.integration_connections where user_id = ${id}`,
      sql`update lms.watch_sessions set device = '{}'::jsonb
        where assignment_id in (select id from lms.learning_assignments where ambassador_id = ${id})`,
    ];
    for (const s of statements) await s.execute(tx);
    await audit(tx, {
      actor,
      action: "privacy.erase",
      entityType: "user",
      entityId: id,
      after: { reason: input.reason },
      requestId,
    });
    return { erased: true, photoPath: user.photo_path };
  });
  // Outside the transaction: the sign-in and photo live in Supabase Auth and Storage.
  const admin = adminClient();
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error && !/not found/i.test(error.message)) throw error;
  if (result.photoPath) await admin.storage.from(MEDIA_BUCKET).remove([result.photoPath]);
  return { erased: true };
}

/**
 * Retention (OPEN-06): link events and meeting transcripts older than the setting go.
 * Watch % and open counts live on the link itself, so dashboards are unaffected.
 */
export async function purgeExpiredPersonalData(tx: Tx, now: Date, months: number) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - months);
  const events = await tx.deleteFrom("link_events").where("at", "<", cutoff).executeTakeFirst();
  const gone = await tx
    .deleteFrom("meeting_transcripts")
    .where("fetched_at", "<", cutoff)
    .returning("meeting_id")
    .execute();
  if (gone.length) {
    await tx
      .updateTable("meetings")
      .set({ transcript_status: "unavailable" })
      .where(
        "id",
        "in",
        gone.map((g) => g.meeting_id),
      )
      .execute();
  }
  return {
    linkEvents: Number(events.numDeletedRows),
    transcripts: gone.length,
  };
}
