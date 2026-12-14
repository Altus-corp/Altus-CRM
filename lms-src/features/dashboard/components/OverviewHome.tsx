import Link from "next/link";
import { buttonClasses } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { KpiCard } from "@lms/components/ui/KpiCard";
import { PageHeader } from "@lms/components/ui/PageHeader";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { PeriodControl } from "@lms/features/analytics/components/PeriodControl";
import { AutoPrint, ReportActions } from "@lms/features/analytics/components/ReportActions";
import { mySchedules } from "@lms/features/analytics/services/schedules";
import { FilterBar } from "@lms/components/shared/UrlFilters";
import type { Actor } from "@lms/lib/server/auth";
import { overviewDashboard } from "../services/dashboards";
import { StageBars } from "./StageBars";

const show = (v: number | null) => (v === null ? "—" : `${v}%`);
const STAGE_LABEL = {
  complete: "Path complete",
  in_progress: "In progress",
  delayed: "Delayed",
  not_started: "Not started",
} as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-baseline justify-between border-b border-line-2 py-1.5 text-cell last:border-0">
      <span className="text-ink-2">{label}</span>
      <span className="font-bold tabular-nums">{value}</span>
    </div>
  );
}

/** Z8 · LMS overview for the owner (the Admin's dashboard and /admin/overview). */
export async function OverviewHome({
  actor,
  query = {},
  print = false,
}: {
  actor: Actor;
  query?: { period?: string; from?: string; to?: string };
  print?: boolean;
}) {
  const [d, schedules] = await Promise.all([overviewDashboard(actor, query), mySchedules(actor)]);
  const k = d.kpis;
  const qs = new URLSearchParams(
    Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"),
  ).toString();
  const periodQs = qs ? `?${qs}` : "";
  return (
    <>
      <AutoPrint enabled={print} />
      <PageHeader
        module="Admin"
        title="LMS overview"
        sub={`${d.period.label} · ${d.people} people with access`}
        actions={
          <ReportActions report="overview" scheduled={schedules.includes("overview")} query={qs} />
        }
      />
      <FilterBar className="mb-3 print:hidden">
        <PeriodControl current={d.period.kind} from={d.period.from} to={d.period.to} />
      </FilterBar>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <KpiCard
          label="Ambassadors"
          value={k.ambassadors}
          sub={`${k.joined} joined in the period`}
          href="/ambassadors"
        />
        <KpiCard
          label="Path complete in 30 d"
          value={show(k.pathComplete30)}
          sub={k.pathCohort ? `of ${k.pathCohort} eligible` : "no one at 30 days yet"}
        />
        <KpiCard label="Avg FAQ" value={show(k.avgFaq)} sub="best attempt per video" />
        <KpiCard label="Share to lead" value="100%" sub="every share creates a lead" />
        <KpiCard
          label="Follow-up within 24 h"
          value={show(k.followup24.percent)}
          sub={`${k.followup24.within} of ${k.followup24.total}`}
        />
        <KpiCard
          label="Demo to won"
          value={show(k.demoToWon)}
          sub={`${k.won} of ${k.prospects} prospects`}
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardHeader
            title="Learning"
            actions={
              <Link href="/tracker" className={buttonClasses("ghost", "sm")}>
                Tracker
              </Link>
            }
          />
          <CardBody>
            <Stat label="Published videos" value={d.learning.videos} />
            <Stat label="Ambassadors delayed" value={d.learning.delayedAmbassadors} />
            <Stat label="Delayed videos" value={d.learning.delayedVideos} />
            <Stat label="Complete" value={d.learning.stages.complete} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Demos"
            actions={
              <Link href={`/analytics/demos${periodQs}`} className={buttonClasses("ghost", "sm")}>
                Analytics
              </Link>
            }
          />
          <CardBody>
            <Stat label="Videos sent" value={d.demos.links} />
            <Stat label="Opened" value={d.demos.openRate === null ? "—" : `${d.demos.openRate}%`} />
            <Stat label="Feedback received" value={d.demos.feedback} />
            <Stat label="Blocked sends (DND / not interested)" value={d.demos.blocked} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Follow up"
            actions={
              <Link href="/tasks" className={buttonClasses("ghost", "sm")}>
                Tasks
              </Link>
            }
          />
          <CardBody>
            <Stat label="Open" value={d.followup.open} />
            <Stat label="Overdue" value={d.followup.overdue} />
            <Stat label="Meets" value={d.followup.meets} />
            <Stat label="Transcripts saved" value={d.followup.transcripts} />
          </CardBody>
        </Card>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader
            title="Trained vs untrained"
            sub="Leads introduced in the period, by the Ambassador's learning stage"
          />
          <CardBody className="p-0">
            <Table label="Trained vs untrained">
              <thead>
                <tr>
                  <Th>Stage</Th>
                  <Th align="right">Ambassadors</Th>
                  <Th align="right">Leads each</Th>
                  <Th align="right">Meeting rate</Th>
                  <Th align="right">Won</Th>
                </tr>
              </thead>
              <tbody>
                {d.trained.map((g) => (
                  <Tr key={g.stage}>
                    <Td className="font-bold">{STAGE_LABEL[g.stage]}</Td>
                    <Td align="right">{g.ambassadors}</Td>
                    <Td align="right">{g.leadsEach ?? "—"}</Td>
                    <Td align="right">{show(g.meetingRate)}</Td>
                    <Td align="right">{g.won}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Ambassadors by learning stage" />
          <CardBody>
            <StageBars stages={d.learning.stages} />
          </CardBody>
        </Card>
      </div>

      <Card className="mt-3">
        <CardHeader
          title="Content health"
          sub="Drop-off points, most-missed FAQ questions, demos nobody sends and weak nurture steps"
        />
        <CardBody className="p-0">
          {d.health.length === 0 ? (
            <EmptyState
              title="Nothing flagged"
              body="Signals appear once Ambassadors start learning and sharing."
            />
          ) : (
            <Table label="Content health">
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th>Signal</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {d.health.map((h) => (
                  <Tr key={`${h.kind}:${h.item}`}>
                    <Td className="max-w-[24rem] truncate">{h.item}</Td>
                    <Td>{h.signal}</Td>
                    <Td align="right">
                      <Link href={h.href} className={buttonClasses("secondary", "sm")}>
                        {h.action}
                      </Link>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>
    </>
  );
}
