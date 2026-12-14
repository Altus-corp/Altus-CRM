import Link from "next/link";
import { buttonClasses } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { ContactIcons } from "@lms/components/ui/ContactIcons";
import { KpiCard } from "@lms/components/ui/KpiCard";
import { PageHeader } from "@lms/components/ui/PageHeader";
import { Pill } from "@lms/components/ui/Pill";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { AutoPrint, ReportActions } from "@lms/features/analytics/components/ReportActions";
import { mySchedules } from "@lms/features/analytics/services/schedules";
import type { Actor } from "@lms/lib/server/auth";
import { formatAge } from "@lms/lib/shared/format";
import { phoneDigits } from "@lms/lib/shared/phone";
import { teamDashboard } from "../services/dashboards";
import { StageBars } from "./StageBars";

const KIND_LABEL = {
  learning_delay: "Learning delayed",
  followup_not_started: "Follow-up not started",
  low_faq: "Low FAQ scores",
} as const;

const show = (v: number | null) => (v === null ? "—" : `${v}%`);

/** M1 · Team learning and follow-up (the Manager's dashboard and /team). */
const STAGE_LABEL = {
  complete: "Complete",
  in_progress: "In progress",
  delayed: "Delayed",
  not_started: "Not started",
} as const;

export async function TeamHome({
  actor,
  se,
  print = false,
  basePath = "/dashboard",
}: {
  actor: Actor;
  /** Drill-down: one Sales Executive's Ambassadors (SE → Ambassadors → tracker rows). */
  se?: string | undefined;
  print?: boolean;
  basePath?: string;
}) {
  const [d, schedules] = await Promise.all([teamDashboard(actor), mySchedules(actor)]);
  const k = d.kpis;
  const picked = se ? d.ses.find((s) => s.id === se) : undefined;
  const pickedAmbassadors = picked ? d.learning.filter((a) => a.seId === picked.id) : [];
  const trend =
    k.delayedWeekAgo === null
      ? ""
      : k.delayedAmbassadors === k.delayedWeekAgo
        ? " · same as a week ago"
        : ` · ${k.delayedAmbassadors > k.delayedWeekAgo ? "up" : "down"} from ${k.delayedWeekAgo} a week ago`;
  return (
    <>
      <AutoPrint enabled={print} />
      <PageHeader
        module="Team"
        title="Team learning and follow-up"
        sub={`Sales Manager · ${d.ses.length} Sales Executives · ${d.ambassadors} Ambassadors`}
        actions={<ReportActions report="team" scheduled={schedules.includes("team")} query="" />}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard
          label="Path complete in 30 days"
          value={show(k.pathComplete30)}
          sub={
            k.pathCohort
              ? `of ${k.pathCohort} who joined 30+ days ago`
              : "no one has reached 30 days yet"
          }
        />
        <KpiCard
          label="Ambassadors delayed"
          value={k.delayedAmbassadors}
          sub={`${k.delayedVideos} videos${trend}`}
          variant={k.delayedAmbassadors > 0 ? "alert" : "default"}
          href="/tracker?status=delayed"
        />
        <KpiCard
          label="Avg FAQ"
          value={show(k.avgFaq)}
          sub="best attempt per video"
          href="/tracker?status=low_faq"
        />
        <KpiCard
          label="Demo follow-up within 24 h"
          value={show(k.followup24.percent)}
          sub={`${k.followup24.within} of ${k.followup24.total} this month`}
        />
        <KpiCard
          label="Escalations open"
          value={k.escalationsOpen}
          sub={k.oldestEscalationAt ? `oldest ${formatAge(k.oldestEscalationAt)}` : "none"}
        />
      </div>

      <Card className="mt-3">
        <CardHeader title="Sales Executive comparison" sub="This month" />
        <CardBody className="p-0">
          {d.ses.length === 0 ? (
            <EmptyState
              title="No Sales Executives in your teams"
              body="The Admin adds Sales Executives to teams in Users."
            />
          ) : (
            <Table label="Sales Executive comparison">
              <thead>
                <tr>
                  <Th>Sales Executive</Th>
                  <Th align="right">Ambassadors</Th>
                  <Th align="right">On time</Th>
                  <Th align="right">Avg FAQ</Th>
                  <Th align="right">Reminders</Th>
                  <Th align="right">Demo leads</Th>
                  <Th align="right">Follow-up ≤ 24 h</Th>
                  <Th align="right">Demo → meeting</Th>
                  <Th align="right">Meets</Th>
                  <Th align="right">Won</Th>
                </tr>
              </thead>
              <tbody>
                {d.ses.map((s) => (
                  <Tr key={s.id}>
                    <Td className="font-bold">
                      <Link
                        href={`${basePath}?se=${s.id}#se-drill`}
                        scroll={false}
                        className="hover:text-brand hover:underline"
                      >
                        {s.name}
                      </Link>
                    </Td>
                    <Td align="right">{s.ambassadors}</Td>
                    <Td align="right">
                      {s.onTime} / {s.ambassadors}
                    </Td>
                    <Td align="right">{show(s.avgFaq)}</Td>
                    <Td align="right">{s.reminders}</Td>
                    <Td align="right">{s.demoLeads}</Td>
                    <Td align="right">{show(s.followup24)}</Td>
                    <Td align="right">{show(s.demoToMeeting)}</Td>
                    <Td align="right">{s.meets}</Td>
                    <Td align="right">{s.won}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>

      {picked && (
        <Card id="se-drill" className="mt-3">
          <CardHeader
            title={`${picked.name} · Ambassadors`}
            sub="Open an Ambassador for their tracker rows"
            actions={
              <Link href={basePath} scroll={false} className={buttonClasses("ghost", "sm")}>
                Close
              </Link>
            }
          />
          <CardBody className="p-0">
            {pickedAmbassadors.length === 0 ? (
              <EmptyState title="No Ambassadors assigned" />
            ) : (
              <Table label={`${picked.name}'s Ambassadors`}>
                <thead>
                  <tr>
                    <Th>Ambassador</Th>
                    <Th>Joined</Th>
                    <Th align="right">Path</Th>
                    <Th align="right" staffOnly>
                      Delayed videos
                    </Th>
                    <Th align="right" staffOnly>
                      Max delay
                    </Th>
                    <Th align="right" staffOnly>
                      Avg FAQ
                    </Th>
                    <Th>Stage</Th>
                  </tr>
                </thead>
                <tbody>
                  {pickedAmbassadors.map((a) => (
                    <Tr key={a.id}>
                      <Td className="font-bold">
                        <Link href={`/tracker?ambassador=${a.id}`} className="hover:text-brand">
                          {a.name}
                        </Link>
                      </Td>
                      <Td>{a.joinedOn}</Td>
                      <Td align="right">
                        {a.done} / {a.total}
                      </Td>
                      <Td align="right">{a.delayedVideos}</Td>
                      <Td align="right">{a.maxDelay ? `${a.maxDelay} d` : "—"}</Td>
                      <Td align="right">{show(a.faqAvg)}</Td>
                      <Td>
                        <Pill
                          tone={
                            a.stage === "complete"
                              ? "ok"
                              : a.stage === "delayed"
                                ? "bad"
                                : a.stage === "in_progress"
                                  ? "info"
                                  : "neutral"
                          }
                        >
                          {STAGE_LABEL[a.stage]}
                        </Pill>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      )}

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader
            title="Escalations"
            sub="Follow-ups not started in 24 h, learning delayed over 7 days, repeated low FAQ scores"
          />
          <CardBody className="p-0">
            {d.escalations.length === 0 ? (
              <EmptyState title="No open escalations" />
            ) : (
              <Table label="Escalations">
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th>Owner</Th>
                    <Th>Age</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {d.escalations.map((e) => (
                    <Tr key={e.id}>
                      <Td className="max-w-[20rem] truncate">
                        <Pill
                          tone={e.kind === "followup_not_started" ? "bad" : "warn"}
                          className="mr-1.5"
                        >
                          {KIND_LABEL[e.kind]}
                        </Pill>
                        {e.title}
                      </Td>
                      <Td>{e.owner ?? "—"}</Td>
                      <Td>{formatAge(e.openedAt)}</Td>
                      <Td align="right">
                        <span className="inline-flex items-center gap-1.5">
                          {e.ownerMobile && e.owner && (
                            <ContactIcons
                              name={e.owner}
                              links={{
                                phone: `tel:${e.ownerMobile}`,
                                whatsapp: `https://wa.me/${phoneDigits(e.ownerMobile)}`,
                              }}
                            />
                          )}
                          {e.href && (
                            <Link href={e.href} className={buttonClasses("ghost", "sm")}>
                              View
                            </Link>
                          )}
                        </span>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Ambassadors by learning stage" sub="Each Ambassador counted once" />
          <CardBody>
            <StageBars stages={d.stages} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
