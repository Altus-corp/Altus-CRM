import "server-only";
import { sql } from "kysely";
import { withSystem } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { readSettings } from "@lms/lib/server/settings";

/**
 * F8.05: a demo follow-up not started within `followups.escalate_hours` (24 h) escalates
 * to the owner's Manager: escalated_at set, an escalation row (one open per lead) and
 * notifications to both. Runs hourly; `now` comes from the job so tests can move the clock.
 */
export async function escalateFollowups(now: Date): Promise<{ escalated: number }> {
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const hours = settings["followups.escalate_hours"];
    const due = await sql<{
      id: string;
      lead_id: string;
      lead_name: string;
      owner_id: string;
      owner_name: string;
      manager_id: string | null;
    }>`
      select t.id, t.lead_id, l.full_name as lead_name, t.owner_id, o.full_name as owner_name,
        (select st.manager_id from lms.sales_team_members m join lms.sales_teams st on st.id = m.team_id
          where m.user_id = t.owner_id and st.manager_id is not null limit 1) as manager_id
      from lms.tasks t join lms.leads l on l.id = t.lead_id join lms.users o on o.id = t.owner_id
      where t.kind = 'demo_followup' and t.status = 'open' and t.started_at is null and t.escalated_at is null
        and t.created_at <= ${now}::timestamptz - make_interval(hours => ${hours})
      order by t.created_at
      for update of t skip locked
      limit 500`.execute(tx);
    for (const t of due.rows) {
      await tx.updateTable("tasks").set({ escalated_at: now }).where("id", "=", t.id).execute();
      const title = `${t.owner_name} hasn't started the follow up for ${t.lead_name} (${hours} h)`;
      await sql`
        insert into lms.escalations (kind, subject_type, subject_id, owner_id, manager_id, title, opened_at)
        values ('followup_not_started', 'lead', ${t.lead_id}, ${t.owner_id}, ${t.manager_id}, ${title.slice(0, 200)}, ${now})
        on conflict do nothing`.execute(tx);
      if (t.manager_id) {
        await notify(tx, {
          userId: t.manager_id,
          kind: "escalation",
          title: `Escalation: follow up not started for ${t.lead_name}`,
          body: title,
          href: "/team",
          dedupeKey: `esc:followup:${t.id}:manager`,
        });
      }
      await notify(tx, {
        userId: t.owner_id,
        kind: "escalation",
        title: `Escalated to your Manager: ${t.lead_name}`,
        body: `This follow up wasn't started within ${hours} hours. Open it to call now.`,
        href: `/tasks/${t.id}`,
        dedupeKey: `esc:followup:${t.id}:owner`,
      });
    }
    return { escalated: due.rows.length };
  });
}

/**
 * A9/A10: tell the sender once when a shared link is still unopened after
 * `shares.nudge_after_hours` (48 h), so they can nudge the prospect.
 */
export async function alertUnopenedShares(now: Date): Promise<{ alerted: number }> {
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const hours = settings["shares.nudge_after_hours"];
    const rows = await sql<{
      batch_id: string;
      sender_id: string;
      lead_id: string;
      lead_name: string;
    }>`
      select distinct on (b.id) b.id as batch_id, b.sender_id, l.id as lead_id, l.full_name as lead_name
      from lms.share_batches b
      join lms.tracked_links t on t.share_batch_id = b.id
      join lms.leads l on l.id = b.lead_id
      where b.created_at <= ${now}::timestamptz - make_interval(hours => ${hours})
        and b.created_at > ${now}::timestamptz - interval '14 days'
        and l.contact_status = 'active' and l.consent_status <> 'withdrawn'
        and not exists (select 1 from lms.tracked_links x where x.share_batch_id = b.id and x.first_opened_at is not null)
        and t.revoked_at is null and t.expires_at > ${now}
      order by b.id
      limit 500`.execute(tx);
    let alerted = 0;
    for (const r of rows.rows) {
      const before = await tx
        .selectFrom("notifications")
        .select("id")
        .where("dedupe_key", "=", `unopened:${r.batch_id}`)
        .executeTakeFirst();
      if (before) continue;
      await notify(tx, {
        userId: r.sender_id,
        kind: "unopened",
        title: `${r.lead_name} hasn't opened your videos yet`,
        body: `It's been ${hours} hours. A friendly nudge often helps.`,
        href: "/shares?status=unopened",
        dedupeKey: `unopened:${r.batch_id}`,
      });
      alerted += 1;
    }
    return { alerted };
  });
}
