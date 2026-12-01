import { createAdminClient } from "@/app/lib/supabase/admin";
import { buildDailyReportHtml, sendReportEmail } from "@/app/lib/reporting-setup";

function indiaClock() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "0";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minuteOfDay: Number(get("hour")) * 60 + Number(get("minute")) };
}
function timeToMinutes(value: string) {
  const [hour = "0", minute = "0"] = value.slice(0, 5).split(":");
  return Number(hour) * 60 + Number(minute);
}

// Polled periodically by the same external scheduler that already hits the other app/api/cron/* routes
// (Bearer CRON_SECRET) — no in-process timer, since this app runs serverless. Sends at most once per India
// calendar day, at/after the admin-configured time, deduped via reporting_setup_runs.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });

  const admin = createAdminClient();
  const { data: setup, error: setupError } = await admin.from("reporting_setup").select("enabled, send_time, roles, metrics, recipient_emails").eq("id", 1).maybeSingle();
  if (setupError || !setup) return Response.json({ ok: false, message: "Reporting setup is unavailable. Run the reporting_setup database migration." }, { status: 500 });
  if (!setup.enabled) return Response.json({ ok: true, ran: false, message: "Reporting Setup is turned off." });
  if (!setup.recipient_emails?.length) return Response.json({ ok: true, ran: false, message: "No recipient emails configured." });

  const now = indiaClock();
  if (now.minuteOfDay < timeToMinutes(setup.send_time)) return Response.json({ ok: true, ran: false, message: "Waiting for the configured send time." });

  const { data: already } = await admin.from("reporting_setup_runs").select("id").eq("run_date", now.date).maybeSingle();
  if (already) return Response.json({ ok: true, ran: false, message: "Already sent today." });

  try {
    const report = await buildDailyReportHtml(setup.roles ?? [], setup.metrics ?? []);
    await sendReportEmail(setup.recipient_emails, report);
  } catch (e) {
    return Response.json({ ok: false, message: e instanceof Error ? e.message : "Could not send the report." }, { status: 500 });
  }

  const { error: logError } = await admin.from("reporting_setup_runs").insert({ run_date: now.date, recipient_count: setup.recipient_emails.length });
  if (logError) return Response.json({ ok: false, message: logError.message }, { status: 500 });
  return Response.json({ ok: true, ran: true, message: `Sent to ${setup.recipient_emails.length} recipient(s).` });
}
