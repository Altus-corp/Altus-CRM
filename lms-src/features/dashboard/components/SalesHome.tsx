import Link from "next/link";
import { buttonClasses } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { ContactIcons } from "@lms/components/ui/ContactIcons";
import { DelayBadge } from "@lms/components/ui/DelayBadge";
import { KpiCard } from "@lms/components/ui/KpiCard";
import { PageHeader } from "@lms/components/ui/PageHeader";
import { Pill } from "@lms/components/ui/Pill";
import { ProgressBar } from "@lms/components/ui/ProgressBar";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { RemindDialog } from "@lms/features/learning/components/RemindDialog";
import type { Actor } from "@lms/lib/server/auth";
import { formatAge, formatDateTime } from "@lms/lib/shared/format";
import { phoneDigits } from "@lms/lib/shared/phone";
import { salesDashboard } from "../services/dashboards";

const TEMP_TONE = { hot: "bad", warm: "pend", cold: "info" } as const;

function greeting(tz = "Asia/Kolkata") {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(
      new Date(),
    ),
  );
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** R1 · Sales dashboard (Sales Executive). */
export async function SalesHome({ actor }: { actor: Actor }) {
  const d = await salesDashboard(actor);
  const k = d.kpis;
  const firstName = actor.name.split(" ")[0] ?? actor.name;
  return (
    <>
      <PageHeader
        title={`${greeting()} ${firstName}`}
        sub={`Sales Executive · ${d.ambassadors} Ambassadors · ${d.openLeads} open leads`}
        actions={
          <>
            <Link href="/tasks" className={buttonClasses("secondary")}>
              Tasks
            </Link>
            <Link href="/leads" className={buttonClasses("primary")}>
              Leads
            </Link>
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard
          label="New follow ups"
          value={k.newFollowups}
          sub={k.oldestNewAt ? `oldest ${formatAge(k.oldestNewAt)}` : "none waiting"}
          variant={k.newFollowupsAlert ? "alert" : "default"}
          href="/tasks?kind=demo_followup&status=new"
        />
        <KpiCard
          label="Calls requested"
          value={k.callsRequested}
          sub={`due within ${d.settings.callHours} h`}
          variant={k.callsSoon > 0 ? "alert" : "default"}
          href="/tasks?kind=priority_call"
        />
        <KpiCard
          label="Follow ups overdue"
          value={k.overdue}
          sub={`escalates at ${d.settings.escalateHours} h`}
          href="/tasks?status=overdue"
        />
        <KpiCard label="Meets today" value={k.meetsToday} href="/tasks?view=meetings" />
        <KpiCard
          label="Ambassadors delayed"
          value={k.delayedAmbassadors}
          sub={`${k.delayedVideos} videos`}
          href="/tracker?status=delayed"
        />
      </div>

      <Card className="mt-3">
        <CardHeader
          title="New follow ups"
          sub="Prospects who watched a demo. Call them before the card turns red."
          actions={
            <Link href="/tasks?kind=demo_followup" className={buttonClasses("ghost", "sm")}>
              All follow ups
            </Link>
          }
        />
        <CardBody className="p-0">
          {d.newFollowups.length === 0 ? (
            <EmptyState
              title="No new follow ups"
              body="When an Ambassador shares a demo, the follow-up lands here."
            />
          ) : (
            <Table label="New follow ups">
              <thead>
                <tr>
                  <Th>Prospect</Th>
                  <Th>Ambassador</Th>
                  <Th align="right">Videos</Th>
                  <Th>Feedback</Th>
                  <Th>Due</Th>
                  <Th>Waiting</Th>
                  <Th>Contact</Th>
                </tr>
              </thead>
              <tbody>
                {d.newFollowups.map((f) => (
                  <Tr key={f.taskId}>
                    <Td>
                      <Link href={`/leads/${f.leadId}`} className="font-bold hover:text-brand">
                        {f.leadName}
                      </Link>
                      <span className="ml-1.5 text-[11px] text-muted">{f.leadNo}</span>
                    </Td>
                    <Td>{f.ambassador ?? "—"}</Td>
                    <Td align="right">{f.videos}</Td>
                    <Td>
                      {f.temperature ? (
                        <Pill tone={TEMP_TONE[f.temperature]}>
                          {f.temperature[0]!.toUpperCase() + f.temperature.slice(1)}
                        </Pill>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </Td>
                    <Td>{formatDateTime(f.dueAt)}</Td>
                    <Td className={f.late ? "font-bold text-brand" : ""}>
                      {formatAge(f.createdAt)}
                    </Td>
                    <Td>
                      <ContactIcons
                        name={f.leadName}
                        links={{
                          phone: `tel:${f.mobile}`,
                          whatsapp: `https://wa.me/${phoneDigits(f.mobile)}`,
                        }}
                      />
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>

      <Card className="mt-3">
        <CardHeader
          title="My Ambassadors · learning"
          sub="Remind sends the pending video links. Delay days are never shown to the Ambassador."
          actions={
            <>
              {k.delayedAmbassadors > 0 && <RemindDialog allDelayed label="Remind all delayed" />}
              <Link href="/tracker" className={buttonClasses("ghost", "sm")}>
                Open tracker
              </Link>
            </>
          }
        />
        <CardBody className="p-0">
          {d.learning.length === 0 ? (
            <EmptyState
              title="No Ambassadors yet"
              body="Ambassadors assigned to you by the Admin appear here."
            />
          ) : (
            <Table label="My Ambassadors learning">
              <thead>
                <tr>
                  <Th>Ambassador</Th>
                  <Th>Progress</Th>
                  <Th align="right" staffOnly>
                    FAQ avg
                  </Th>
                  <Th staffOnly>Delay</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {d.learning.map((a) => (
                  <Tr key={a.id}>
                    <Td>
                      <Link
                        href={`/tracker?ambassador=${a.id}`}
                        className="font-bold hover:text-brand"
                      >
                        {a.name}
                      </Link>
                    </Td>
                    <Td className="min-w-40">
                      <div className="flex items-center gap-2">
                        <ProgressBar
                          value={a.total ? (a.done / a.total) * 100 : 0}
                          label={`${a.name} progress`}
                          tone="ok"
                          showValue={false}
                          className="w-24"
                        />
                        <span className="text-[11px] text-muted tabular-nums">
                          {a.done}/{a.total}
                        </span>
                      </div>
                    </Td>
                    <Td align="right">{a.faqAvg === null ? "—" : `${a.faqAvg}%`}</Td>
                    <Td>
                      {a.maxDelay > 0 ? (
                        <DelayBadge days={a.maxDelay} />
                      ) : (
                        <span className="text-muted">On time</span>
                      )}
                    </Td>
                    <Td align="right">
                      {a.done < a.total && <RemindDialog ambassadorIds={[a.id]} />}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>

      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard
          label="Demo leads this month"
          value={k.demoLeads}
          sub={`from ${k.demoLeadsAmbassadors} Ambassadors`}
          href="/leads?source=ambassador_demo"
        />
        <KpiCard
          label="Followed up within 24 h"
          value={k.followup24.percent === null ? "—" : `${k.followup24.percent}%`}
          sub={`${k.followup24.within} of ${k.followup24.total} this month`}
        />
        <KpiCard
          label="Demo to meeting"
          value={k.demoToMeeting === null ? "—" : `${k.demoToMeeting}%`}
          sub="this month"
        />
        <KpiCard
          label="Nurture running"
          value={k.nurtureRunning}
          sub={`${k.nurtureStopped} stopped this week`}
        />
      </div>
    </>
  );
}
