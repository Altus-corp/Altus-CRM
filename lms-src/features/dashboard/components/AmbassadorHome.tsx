import Link from "next/link";
import { Phone, Send } from "lucide-react";
import { buttonClasses } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { KpiCard } from "@lms/components/ui/KpiCard";
import { PageHeader } from "@lms/components/ui/PageHeader";
import { ProgressBar } from "@lms/components/ui/ProgressBar";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { formatDuration } from "@lms/features/learning/domain/watch";
import { getMyLearning } from "@lms/features/learning/services/my-learning";
import type { Actor } from "@lms/lib/server/auth";
import { formatAge, formatDateKey } from "@lms/lib/shared/format";
import { cn } from "@lms/lib/shared/cn";
import { ambassadorDashboard } from "../services/dashboards";

/** A10 · Ambassador dashboard. Learning prompts here are gentle and never show delay days. */
export async function AmbassadorHome({ actor }: { actor: Actor }) {
  const [d, learning] = await Promise.all([ambassadorDashboard(actor), getMyLearning(actor)]);
  const s = learning.summary;
  const firstName = actor.name.split(" ")[0] ?? actor.name;
  const feed = [
    ...d.needsYou.calls.map((c) => ({
      key: `call-${c.lead_name}-${String(c.at)}`,
      text: `${c.lead_name} asked for a call after watching your demo.`,
      sub: `Your Sales Executive has a priority task · ${formatAge(c.at)}`,
      href: "/shares",
    })),
    ...d.needsYou.unopened.map((u) => ({
      key: `unopened-${u.lead_name}-${String(u.sent_at)}`,
      text: `${u.lead_name} hasn't opened "${u.video}" yet.`,
      sub: `Sent ${formatAge(u.sent_at)} · a friendly nudge can help`,
      href: "/shares?status=unopened",
    })),
    ...d.needsYou.newDemos.map((v) => ({
      key: `demo-${v.id}`,
      text: `New demo video: ${v.title}`,
      sub: `${v.code} · ready to send`,
      href: "/demos",
    })),
    ...(learning.upNext[0] && !learning.upNext[0].locked
      ? [
          {
            key: "learning",
            text: `Your next video is ready: ${learning.upNext[0].title}`,
            sub: `${formatDuration(learning.upNext[0].durationSeconds)} · pick up where you left off`,
            href: `/learning/${learning.upNext[0].videoId}`,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={`Hello ${firstName}`}
        sub={
          <span className="inline-flex flex-wrap items-center gap-x-2">
            {d.joinedOn && <span>Ambassador since {formatDateKey(d.joinedOn)}</span>}
            {d.salesExecutive && (
              <span>
                · Your Sales Executive: <b>{d.salesExecutive.name}</b>
                {d.salesExecutive.mobile && (
                  <a
                    href={`tel:${d.salesExecutive.mobile}`}
                    className="ml-1.5 inline-flex items-center gap-1 text-contact-phone hover:underline"
                    aria-label={`Call ${d.salesExecutive.name}`}
                  >
                    <Phone aria-hidden size={13} /> Call
                  </a>
                )}
              </span>
            )}
          </span>
        }
        actions={
          <Link href="/demos" className={buttonClasses("primary")}>
            <Send aria-hidden size={14} /> Send a demo
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard
          label="Learning"
          value={`${s.completedRequired} / ${s.totalRequired}`}
          sub={
            s.nextIdeal
              ? `next: ${s.nextIdeal.title}`
              : s.totalRequired
                ? "path complete"
                : "no videos yet"
          }
          href="/learning"
        />
        <KpiCard
          label="Demos sent"
          value={d.kpis.sent}
          sub={`to ${d.kpis.sentPeople} people this month`}
          href="/shares"
        />
        <KpiCard
          label="Leads brought"
          value={d.kpis.leads}
          sub={`${d.kpis.leadsOpen} in progress`}
          href="/shares"
        />
        <KpiCard label="Meetings" value={d.kpis.meetings} sub="this month" href="/shares" />
        <KpiCard label="Won" value={d.kpis.won} sub="this month" href="/shares" />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Continue learning"
            sub={
              s.totalRequired
                ? `${s.completedRequired} of ${s.totalRequired} videos complete`
                : undefined
            }
            actions={
              <Link href="/learning" className={buttonClasses("ghost", "sm")}>
                All videos
              </Link>
            }
          />
          <CardBody className="flex flex-col gap-2">
            {s.totalRequired > 0 && (
              <ProgressBar
                value={(s.completedRequired / s.totalRequired) * 100}
                label="Learning path progress"
                tone="ok"
              />
            )}
            {learning.upNext.length === 0 ? (
              <p className="text-cell text-muted">
                {s.totalRequired
                  ? "You've finished every video. Well done."
                  : "No training videos have been published yet."}
              </p>
            ) : (
              <ul className="divide-y divide-line-2">
                {learning.upNext.map((v) => (
                  <li key={v.videoId} className="flex items-center gap-2 py-2 text-cell">
                    <span className="w-7 text-muted tabular-nums">#{v.srNo}</span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        v.locked ? "text-muted" : "font-bold",
                      )}
                    >
                      {v.title}
                    </span>
                    {v.locked ? (
                      <span className="text-[11px] text-muted">Locked</span>
                    ) : (
                      <Link
                        href={`/learning/${v.videoId}`}
                        className={buttonClasses("secondary", "sm")}
                      >
                        {v.watchPercent > 0 ? "Resume" : "Play"}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Needs you" sub="Things worth a minute today" />
          <CardBody className="p-0">
            {feed.length === 0 ? (
              <EmptyState title="All clear" body="Nothing needs you right now." />
            ) : (
              <ul className="divide-y divide-line-2">
                {feed.slice(0, 8).map((f) => (
                  <li key={f.key}>
                    <Link href={f.href} className="block px-3.5 py-2.5 hover:bg-hover">
                      <span className="block text-cell font-bold text-ink">{f.text}</span>
                      <span className="block text-[11px] text-muted">{f.sub}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Most opened videos" sub="Your demos that people watch" />
          <CardBody className="p-0">
            {d.mostOpened.length === 0 ? (
              <EmptyState
                title="No demos sent yet"
                body="Send your first demo video to a prospect. You'll see who opens it here."
                action={
                  <Link href="/demos" className={buttonClasses("primary", "sm")}>
                    Send a demo
                  </Link>
                }
              />
            ) : (
              <Table label="Most opened videos">
                <thead>
                  <tr>
                    <Th>Video</Th>
                    <Th align="right">Sent</Th>
                    <Th align="right">Opened</Th>
                    <Th align="right">Avg watch</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.mostOpened.map((v) => (
                    <Tr key={v.code}>
                      <Td className="max-w-[16rem] truncate">
                        <span className="mr-1.5 text-muted">{v.code}</span>
                        {v.title}
                      </Td>
                      <Td align="right">{v.sent}</Td>
                      <Td align="right">{v.opened}</Td>
                      <Td align="right">{v.avgWatch === null ? "—" : `${v.avgWatch}%`}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>

        {d.leaderboard && (
          <Card>
            <CardHeader
              title="Leaderboard"
              sub="This month · ranked by meetings, then leads with feedback, then won"
            />
            <CardBody className="p-0">
              {d.leaderboard.length === 0 ? (
                <EmptyState title="No one on the board yet" />
              ) : (
                <Table label="Leaderboard">
                  <thead>
                    <tr>
                      <Th>#</Th>
                      <Th>Ambassador</Th>
                      <Th align="right">Meetings</Th>
                      <Th align="right">Leads with feedback</Th>
                      <Th align="right">Won</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.leaderboard.map((r) => (
                      <Tr key={r.rank} selected={r.me}>
                        <Td className="text-muted">{r.rank}</Td>
                        <Td className={cn(r.me && "font-bold")}>
                          {r.name}
                          {r.me && " (you)"}
                        </Td>
                        <Td align="right">{r.meetings}</Td>
                        <Td align="right">{r.feedback}</Td>
                        <Td align="right">{r.won}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
