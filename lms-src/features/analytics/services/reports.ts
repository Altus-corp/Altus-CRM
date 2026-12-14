import "server-only";
import {
  overviewDashboard,
  teamDashboard,
  type OverviewDashboard,
} from "@lms/features/dashboard/services/dashboards";
import type { Actor } from "@lms/lib/server/auth";
import { hasRole } from "@lms/lib/server/auth";
import { sheet, type ExportSheet } from "@lms/lib/server/export";
import { NotFoundError } from "@lms/lib/shared/errors";
import { demoAnalytics, type AnalyticsQuery, type DemoAnalytics } from "./demos";

/**
 * Report exports and weekly emails for M1, M2 and Z8 (04 §6 layer 4): every table comes from
 * the same service the screen uses, so an export never has more rows or columns than the
 * screen, and the scope is the caller's.
 */

export const REPORTS = ["team", "demo_analytics", "overview"] as const;
export type ReportKind = (typeof REPORTS)[number];

export const REPORT_TITLES: Record<ReportKind, string> = {
  team: "Team learning and follow-up",
  demo_analytics: "Demo video analytics",
  overview: "LMS overview",
};

export const REPORT_PATHS: Record<ReportKind, string> = {
  team: "/team",
  demo_analytics: "/analytics/demos",
  overview: "/admin/overview",
};

/** Who may open (and so export or schedule) each report (04 §4). */
export function canOpenReport(actor: Actor, report: ReportKind): boolean {
  if (report === "overview") return hasRole(actor, "admin");
  if (report === "team") return hasRole(actor, "sales_manager", "admin");
  return hasRole(actor, "sales_executive", "sales_manager", "admin");
}

const pc = (v: number | null) => (v === null ? "—" : `${v}%`);
type Line = { metric: string; value: string | number; note?: string };
const summarySheet = (lines: Line[]) =>
  sheet(
    "Summary",
    [
      { header: "Metric", value: (l: Line) => l.metric },
      { header: "Value", value: (l: Line) => l.value },
      { header: "Note", value: (l: Line) => l.note ?? null },
    ],
    lines,
  );

export function demoSummary(d: DemoAnalytics): Line[] {
  const k = d.kpis;
  return [
    { metric: "Period", value: `${d.period.label} (${d.period.from} to ${d.period.to})` },
    { metric: "Videos sent", value: k.videosSent, note: `to ${k.prospects} prospects` },
    {
      metric: "Opened",
      value: pc(k.openedPercent),
      note: `${k.opened} of ${k.prospects} prospects`,
    },
    { metric: "Avg watch", value: pc(k.avgWatch), note: "of length, opened links" },
    { metric: "Feedback", value: k.feedback, note: `${pc(k.feedbackOfWatchers)} of watchers` },
    { metric: "Meetings", value: k.meetings, note: `${pc(k.meetingPercent)} of prospects` },
    { metric: "Won", value: k.won, note: k.wonValue ? `value ${k.wonValue}` : undefined },
    {
      metric: "Not opened in 48 h",
      value: d.notOpened.prospects,
      note: `${d.notOpened.nudges} nudges sent`,
    },
  ].map((l) => (l.note === undefined ? { metric: l.metric, value: l.value } : (l as Line)));
}

function demoSheets(d: DemoAnalytics): ExportSheet[] {
  const m = d.matrix;
  return [
    summarySheet(demoSummary(d)),
    sheet(
      "By video",
      [
        { header: "Code", value: (r: DemoAnalytics["byVideo"][number]) => r.code },
        { header: "Video", value: (r) => r.title },
        { header: "Sent", value: (r) => r.sent },
        { header: "Prospects", value: (r) => r.prospects },
        { header: "Opened %", value: (r) => r.openedPercent },
        { header: "Avg watch %", value: (r) => r.avgWatch },
        { header: "Feedback", value: (r) => r.feedback },
        { header: "Meetings", value: (r) => r.meetings },
        { header: "Won", value: (r) => r.won },
      ],
      d.byVideo,
    ),
    sheet(
      "Funnel",
      [
        { header: "Stage", value: (r: DemoAnalytics["funnel"][number]) => r.label },
        { header: "Prospects", value: (r) => r.value },
        { header: "% of sent", value: (r) => r.percent },
      ],
      d.funnel,
    ),
    sheet(
      "Top Ambassadors",
      [
        { header: "Rank", value: (r: DemoAnalytics["top"][number]) => r.rank },
        { header: "Ambassador", value: (r) => r.name },
        { header: "Sent", value: (r) => r.sent },
        { header: "Prospects", value: (r) => r.prospects },
        { header: "Opened", value: (r) => r.opened },
        { header: "Feedback", value: (r) => r.feedback },
        { header: "Meetings", value: (r) => r.meetings },
        { header: "Won", value: (r) => r.won },
      ],
      d.top,
    ),
    {
      name: "Matrix",
      columns: [{ header: "" }, ...m.cols.map((c) => ({ header: c.label }))],
      rows: m.rows.map((r) => [
        r.sub ? `${r.label} · ${r.sub}` : r.label,
        ...m.cols.map((c) => m.cells[`${r.id}:${c.id}`] ?? 0),
      ]),
    },
    sheet(
      "Nurture",
      [
        { header: "Status", value: (r: [string, number | string]) => r[0] },
        { header: "Runs", value: (r) => r[1] },
      ],
      [
        ["Started in period", d.nurture.total],
        ["Running", d.nurture.running],
        ["Paused", d.nurture.paused],
        ["Ended", d.nurture.ended],
        ["Stopped by a rule", d.nurture.stoppedByRule],
        ["Stopped by hand", d.nurture.stoppedManual],
        ["Opted out", d.nurture.optedOut],
        ["Reply rate", pc(d.nurture.replyRate)],
      ],
    ),
  ];
}

type Team = Awaited<ReturnType<typeof teamDashboard>>;

export function teamSummary(d: Team): Line[] {
  const k = d.kpis;
  return [
    { metric: "Ambassadors", value: d.ambassadors },
    {
      metric: "Path complete in 30 days",
      value: pc(k.pathComplete30),
      note: `of ${k.pathCohort} who joined 30+ days ago`,
    },
    {
      metric: "Ambassadors delayed",
      value: k.delayedAmbassadors,
      note:
        k.delayedWeekAgo === null
          ? `${k.delayedVideos} videos`
          : `${k.delayedVideos} videos · ${k.delayedWeekAgo} a week ago`,
    },
    { metric: "Avg FAQ", value: pc(k.avgFaq), note: "best attempt per video" },
    {
      metric: "Demo follow-up within 24 h",
      value: pc(k.followup24.percent),
      note: `${k.followup24.within} of ${k.followup24.total} this month`,
    },
    { metric: "Escalations open", value: k.escalationsOpen },
  ];
}

function teamSheets(d: Team): ExportSheet[] {
  return [
    summarySheet(teamSummary(d)),
    sheet(
      "SE comparison",
      [
        { header: "Sales Executive", value: (r: Team["ses"][number]) => r.name },
        { header: "Ambassadors", value: (r) => r.ambassadors },
        { header: "On time", value: (r) => r.onTime },
        { header: "Avg FAQ %", value: (r) => r.avgFaq },
        { header: "Reminders", value: (r) => r.reminders },
        { header: "Demo leads", value: (r) => r.demoLeads },
        { header: "Follow-up ≤ 24 h %", value: (r) => r.followup24 },
        { header: "Demo → meeting %", value: (r) => r.demoToMeeting },
        { header: "Meets", value: (r) => r.meets },
        { header: "Won", value: (r) => r.won },
      ],
      d.ses,
    ),
    sheet(
      "Escalations",
      [
        { header: "Item", value: (r: Team["escalations"][number]) => r.title },
        { header: "Kind", value: (r) => r.kind },
        { header: "Owner", value: (r) => r.owner },
        { header: "Opened", value: (r) => r.openedAt.slice(0, 10) },
      ],
      d.escalations,
    ),
    sheet(
      "Ambassadors",
      [
        { header: "Ambassador", value: (r: Team["learning"][number]) => r.name },
        {
          header: "Sales Executive",
          value: (r) => d.ses.find((s) => s.id === r.seId)?.name ?? null,
        },
        { header: "Joined", value: (r) => r.joinedOn },
        { header: "Completed", value: (r) => r.done },
        { header: "Required", value: (r) => r.total },
        { header: "Delayed videos", value: (r) => r.delayedVideos },
        { header: "Max delay (days)", value: (r) => r.maxDelay },
        { header: "Avg FAQ %", value: (r) => r.faqAvg },
        { header: "Stage", value: (r) => r.stage.replace("_", " ") },
      ],
      d.learning,
    ),
  ];
}

export function overviewSummary(d: OverviewDashboard): Line[] {
  const k = d.kpis;
  return [
    { metric: "Period", value: `${d.period.label} (${d.period.from} to ${d.period.to})` },
    { metric: "Ambassadors", value: k.ambassadors, note: `${k.joined} joined in the period` },
    { metric: "Path complete in 30 days", value: pc(k.pathComplete30) },
    { metric: "Avg FAQ", value: pc(k.avgFaq) },
    { metric: "Share to lead", value: "100%", note: "every share creates a lead" },
    {
      metric: "Follow-up within 24 h",
      value: pc(k.followup24.percent),
      note: `${k.followup24.within} of ${k.followup24.total}`,
    },
    { metric: "Demo to won", value: pc(k.demoToWon), note: `${k.won} of ${k.prospects} prospects` },
    { metric: "Videos sent", value: d.demos.links },
    { metric: "Opened", value: pc(d.demos.openRate) },
    { metric: "Feedback received", value: d.demos.feedback },
    { metric: "Blocked sends", value: d.demos.blocked },
    { metric: "Follow-ups open", value: d.followup.open, note: `${d.followup.overdue} overdue` },
    {
      metric: "Meets",
      value: d.followup.meets,
      note: `${d.followup.transcripts} transcripts saved`,
    },
  ];
}

function overviewSheets(d: OverviewDashboard): ExportSheet[] {
  return [
    summarySheet(overviewSummary(d)),
    sheet(
      "Trained vs untrained",
      [
        {
          header: "Stage",
          value: (r: OverviewDashboard["trained"][number]) => r.stage.replace("_", " "),
        },
        { header: "Ambassadors", value: (r) => r.ambassadors },
        { header: "Leads", value: (r) => r.leads },
        { header: "Leads each", value: (r) => r.leadsEach },
        { header: "Meeting rate %", value: (r) => r.meetingRate },
        { header: "Won", value: (r) => r.won },
      ],
      d.trained,
    ),
    sheet(
      "Content health",
      [
        { header: "Item", value: (r: OverviewDashboard["health"][number]) => r.item },
        { header: "Signal", value: (r) => r.signal },
        { header: "Suggested", value: (r) => r.action },
      ],
      d.health,
    ),
  ];
}

/** The sheets for one report, in the caller's scope. 404 when the role may not open it. */
export async function reportSheets(
  actor: Actor,
  report: ReportKind,
  q: AnalyticsQuery,
): Promise<{ filename: string; sheets: ExportSheet[] }> {
  if (!canOpenReport(actor, report)) throw new NotFoundError();
  if (report === "team") {
    return { filename: "team-learning", sheets: teamSheets(await teamDashboard(actor)) };
  }
  if (report === "overview") {
    return { filename: "lms-overview", sheets: overviewSheets(await overviewDashboard(actor, q)) };
  }
  const d = await demoAnalytics(actor, q, { withOptions: false });
  return { filename: "demo-analytics", sheets: demoSheets(d) };
}
