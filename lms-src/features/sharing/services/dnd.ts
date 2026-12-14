import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import { hasRole, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem, withUser } from "@lms/lib/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@lms/lib/shared/errors";
import { normaliseEmail, toE164 } from "@lms/lib/shared/phone";

/**
 * Do Not Call master (/dnd). Staff add; only Admin removes, because removal re-enables
 * messaging (AMB-15). Adding stops nurture for matching leads at once; the database
 * refuses new links and messages to them (lms.lead_is_blocked).
 */

export const addDndSchema = z.object({
  mobile: z.string().trim().max(20).optional().or(z.literal("")),
  email: z.string().trim().max(254).optional().or(z.literal("")),
  reason: z.string().trim().min(2, "Say why.").max(300),
});

export async function listDnd(actor: Actor, q?: string) {
  if (!actor.isStaff) throw new NotFoundError();
  return withUser(actor, async (tx) => {
    const rows = await sql<{
      id: string;
      mobile: string | null;
      email: string | null;
      reason: string;
      source: string;
      added_by: string | null;
      created_at: Date;
      removed_at: Date | null;
      removed_by: string | null;
    }>`
      select d.id, d.mobile_e164 as mobile, d.email::text as email, d.reason, d.source,
        a.full_name as added_by, d.created_at, d.removed_at, r.full_name as removed_by
      from lms.dnd_entries d
      left join lms.users a on a.id = d.created_by
      left join lms.users r on r.id = d.removed_by
      ${q ? sql`where d.mobile_e164 ilike ${`%${q.replace(/\D/g, "") || q}%`} or d.email::text ilike ${`%${q}%`} or d.reason ilike ${`%${q}%`}` : sql``}
      order by d.removed_at is not null, d.created_at desc
      limit 500`.execute(tx);
    return rows.rows.map((r) => ({
      id: r.id,
      mobile: r.mobile,
      email: r.email,
      reason: r.reason,
      source: r.source,
      addedBy: r.added_by,
      createdAt: new Date(r.created_at).toISOString(),
      removedAt: r.removed_at ? new Date(r.removed_at).toISOString() : null,
      removedBy: r.removed_by,
    }));
  });
}

export async function addDnd(
  actor: Actor,
  input: z.output<typeof addDndSchema>,
  requestId: string,
) {
  if (!actor.isStaff) throw new ForbiddenError();
  const mobile = input.mobile ? toE164(input.mobile) : null;
  const email = input.email ? normaliseEmail(input.email) : null;
  if (input.mobile && !mobile)
    throw new ValidationError({ mobile: ["Enter a valid mobile number."] });
  if (input.email && !email) throw new ValidationError({ email: ["Enter a valid email."] });
  if (!mobile && !email)
    throw new ValidationError({ mobile: ["Enter a mobile number or an email."] });
  return withSystem(async (tx) => {
    const existing = await sql<{ id: string }>`
      select id from lms.dnd_entries where removed_at is null
        and ((${mobile}::text is not null and mobile_e164 = ${mobile}) or (${email}::text is not null and lower(email::text) = ${email}))
      limit 1`.execute(tx);
    if (existing.rows[0]) return { id: existing.rows[0].id, already: true };
    const row = await tx
      .insertInto("dnd_entries")
      .values({
        mobile_e164: mobile,
        email,
        reason: input.reason,
        source: "manual",
        created_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    // Matching leads: stop nurture now and note it on their timeline (cover Rule 4).
    const leads = await sql<{ id: string }>`
      select id from lms.leads
      where (${mobile}::text is not null and mobile_e164 = ${mobile}) or (${email}::text is not null and lower(email::text) = ${email})`.execute(
      tx,
    );
    for (const l of leads.rows) {
      await sql`update lms.nurture_runs set status = 'stopped', stop_reason = 'dnd', stopped_by = ${actor.id}, ended_at = now()
                where lead_id = ${l.id} and status in ('running', 'paused')`.execute(tx);
      await tx
        .insertInto("lead_activities")
        .values({
          lead_id: l.id,
          kind: "dnd",
          actor_id: actor.id,
          summary: `Added to Do Not Call: ${input.reason}`.slice(0, 500),
          payload: jsonb({ dndId: row.id }),
        })
        .execute();
    }
    await audit(tx, {
      actor,
      action: "dnd.add",
      entityType: "dnd_entry",
      entityId: row.id,
      after: { mobile, email, reason: input.reason },
      requestId,
    });
    return { id: row.id, already: false };
  });
}

export async function removeDnd(actor: Actor, id: string, requestId: string) {
  if (!hasRole(actor, "admin"))
    throw new ForbiddenError("Only an Admin can remove someone from Do Not Call.");
  await withSystem(async (tx) => {
    const row = await tx
      .updateTable("dnd_entries")
      .set({ removed_at: new Date(), removed_by: actor.id })
      .where("id", "=", id)
      .where("removed_at", "is", null)
      .returning(["id", "mobile_e164", "email"])
      .executeTakeFirst();
    if (!row) throw new NotFoundError("Entry not found.");
    await audit(tx, {
      actor,
      action: "dnd.remove",
      entityType: "dnd_entry",
      entityId: id,
      before: row,
      requestId,
    });
  });
}
