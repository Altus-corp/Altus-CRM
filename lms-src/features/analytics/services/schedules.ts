import "server-only";
import { sql } from "kysely";
import { getEnv } from "@lms/config/env";
import { overviewDashboard, teamDashboard } from "@lms/features/dashboard/services/dashboards";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { audit } from "@lms/lib/server/audit";
import { actorForUser, type Actor } from "@lms/lib/server/auth";
import { withSystem } from "@lms/lib/server/db";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { readSettings } from "@lms/lib/server/settings";
import { dateKey } from "@lms/lib/shared/dates";
import { NotFoundError } from "@lms/lib/shared/errors";
import { previousWeek, weekStart } from "../domain/period";
import { demoAnalytics } from "./demos";
import {
  canOpenReport,
  demoSummary,
  overviewSummary,
  REPORT_PATHS,
  REPORT_TITLES,
  teamSummary,
  type ReportKind,
} from "./reports";

/**
 * Weekly scheduled emails for M1, M2 and Z8 (`reports.weekly`, Mondays 09:00). Each person
 * schedules their own reports; the email is built in their own scope at send time, so a
 * role or team change applies to the next email.
 */

export async function mySchedules(actor: Actor): Promise<ReportKind[]> {
  return withSystem(async (tx) => {
    const r = await tx
      .selectFrom("report_schedules")
      .select("report")
      .where("user_id", "=", actor.id)
      .execute();
    return r.map((x) => x.report as ReportKind);
  });
}

export async function setSchedule(actor: Actor, report: ReportKind, on: boolean) {
  if (!canOpenReport(actor, report)) throw new NotFoundError();
  return withSystem(async (tx) => {
    if (on) {
      const r = await sql`
        insert into lms.report_schedules (user_id, report) values (${actor.id}, ${report})
        on conflict (user_id, report) do nothing`.execute(tx);
      if (Number(r.numAffectedRows ?? 0) > 0) {
        await audit(tx, {
          actor,
          action: "report_schedule.create",
          entityType: "report_schedule",
          after: { report },
        });
      }
    } else {
      const r = await tx
        .deleteFrom("report_schedules")
        .where("user_id", "=", actor.id)
        .where("report", "=", report)
        .executeTakeFirst();
      if (Number(r.numDeletedRows) > 0) {
        await audit(tx, {
          actor,
          action: "report_schedule.delete",
          entityType: "report_schedule",
          before: { report },
        });
      }
    }
    return { report, scheduled: on };
  });
}

/** The email body lines for one report in the recipient's scope (last full week for M2/Z8). */
async function reportLines(actor: Actor, report: ReportKind, now: Date, tz: string) {
  const week = previousWeek(dateKey(now, tz));
  const q = { period: "custom" as const, from: week.from, to: week.to };
  const lines =
    report === "team"
      ? teamSummary(await teamDashboard(actor))
      : report === "overview"
        ? overviewSummary(await overviewDashboard(actor, q))
        : demoSummary(await demoAnalytics(actor, q, { now, withOptions: false }));
  const text = lines
    .map((l) => `• ${l.metric}: ${l.value}${"note" in l && l.note ? ` (${l.note})` : ""}`)
    .join("\n");
  const query = report === "team" ? "" : `?period=custom&from=${week.from}&to=${week.to}`;
  return { text, link: `${REPORT_PATHS[report]}${query}`, label: week.label };
}

/**
 * Sends each due schedule once per week (idempotency key `report:<schedule>:<week>`).
 * Run at 09:00 on Monday; a later run the same week sends nothing new.
 */
export async function sendWeeklyReports(now: Date) {
  const { tz, due } = await withSystem(async (tx) => {
    const tz = (await readSettings(tx))["org.timezone"];
    const monday = weekStart(dateKey(now, tz));
    const due = await sql<{ id: string; user_id: string; report: ReportKind; email: string }>`
      select s.id, s.user_id, s.report, u.email from lms.report_schedules s
      join lms.users u on u.id = s.user_id and u.status = 'active'
      where s.last_sent_on is null or s.last_sent_on < ${monday}::date
      order by s.created_at limit 200`.execute(tx);
    return { tz, due: due.rows };
  });
  const monday = weekStart(dateKey(now, tz));
  let sent = 0;
  let skipped = 0;
  for (const s of due) {
    const actor = await actorForUser(s.user_id);
    if (!actor || !canOpenReport(actor, s.report)) {
      // The role changed since scheduling: stop sending rather than widen or leak scope.
      await withSystem((tx) => tx.deleteFrom("report_schedules").where("id", "=", s.id).execute());
      skipped += 1;
      continue;
    }
    const r = await reportLines(actor, s.report, now, tz);
    await withSystem(async (tx) => {
      const msg = await renderTemplate(tx, "weekly_report", "email", {
        name: actor.name.split(" ")[0],
        report: `${REPORT_TITLES[s.report]} · ${r.label}\n\n${r.text}`,
        link: new URL(r.link, getEnv().APP_URL).toString(),
      });
      const queued = await enqueueMessage(tx, {
        channel: "email",
        to: s.email,
        subject: `${msg.subject ?? "Your weekly Altus LMS report"} · ${REPORT_TITLES[s.report]}`,
        body: msg.body,
        templateId: msg.templateId,
        relatedType: "report_schedule",
        relatedId: s.id,
        idempotencyKey: `report:${s.id}:${monday}`,
      });
      await tx
        .updateTable("report_schedules")
        .set({ last_sent_on: dateKey(now, tz) })
        .where("id", "=", s.id)
        .execute();
      if (queued) sent += 1;
    });
  }
  return { due: due.length, sent, skipped };
}
