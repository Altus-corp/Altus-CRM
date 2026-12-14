import Link from "next/link";
import { buttonClasses } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { KpiCard } from "@lms/components/ui/KpiCard";
import { PageHeader } from "@lms/components/ui/PageHeader";
import { Pill } from "@lms/components/ui/Pill";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { FilterBar, UrlSelect } from "@lms/components/shared/UrlFilters";
import { cn } from "@lms/lib/shared/cn";
import { formatDateTime, formatNumber } from "@lms/lib/shared/format";
import type { AnalyticsQuery, DemoAnalytics, MatrixMode } from "../services/demos";
import { AutoPrint, ReportActions } from "./ReportActions";
import { PeriodControl } from "./PeriodControl";

const show = (v: number | null) => (v === null ? "—" : `${v}%`);
const DRILL_KEYS = ["dvideo", "dlead", "dsender", "dweek", "dstatus"] as const;
const MATRIX_LABEL: Record<MatrixMode, string> = {
  video_customer: "Video × customer",
  ambassador_video: "Ambassador × video",
  video_week: "Video × week",
};
const STATUS_LABEL = {
  sent: "All videos sent",
  opened: "Opened",
  watched90: "Watched 90%",
  feedback: "With feedback",
  meeting: "Reached a meeting",
  won: "Won",
  unopened48: "Not opened in 48 h",
} as const;

type Patch = Partial<Record<keyof AnalyticsQuery, string | null>>;

/** A link to this page with some query values changed; drill links jump to the drill card. */
function hrefFor(q: AnalyticsQuery, patch: Patch, drill = true): string {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (drill && (DRILL_KEYS as readonly string[]).includes(k)) continue;
    next.set(k, String(v));
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return `/analytics/demos${qs ? `?${qs}` : ""}${drill ? "#drill" : ""}`;
}

/** Query string for exports and Share: the filters, never the drill-down. */
function filterQuery(q: AnalyticsQuery): string {
  const out = new URLSearchParams();
  for (const k of [
    "period",
    "from",
    "to",
    "ambassador",
    "se",
    "product",
    "city",
    "matrix",
  ] as const) {
    const v = q[k];
    if (v) out.set(k, v);
  }
  return out.toString();
}

function Num({
  href,
  children,
  label,
}: {
  href: string;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      className="font-bold text-ink hover:text-brand hover:underline"
      aria-label={label}
    >
      {children}
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-baseline justify-between border-b border-line-2 py-1.5 text-cell last:border-0">
      <span className="text-ink-2">{label}</span>
      <span className="font-bold tabular-nums">{value}</span>
    </div>
  );
}

/** M2 · Demo video analytics. Every number opens the shares behind it. */
export function DemoAnalyticsView({
  d,
  q,
  scheduled,
  print,
}: {
  d: DemoAnalytics;
  q: AnalyticsQuery;
  scheduled: boolean;
  print: boolean;
}) {
  const k = d.kpis;
  const o = d.options;
  const drill = (patch: Patch) => hrefFor(q, patch);
  const scopeLabel =
    d.scope === "all" ? "Everyone" : d.scope === "team" ? "Your team" : "Your Ambassadors";
  const maxCell = Math.max(1, ...Object.values(d.matrix.cells));
  const mode = d.matrix.mode;
  const drillTitle = d.drill
    ? [
        q.dstatus ? STATUS_LABEL[q.dstatus] : "Shares",
        q.dvideo && d.byVideo.find((v) => v.id === q.dvideo)?.code,
        q.dsender && d.top.find((t) => t.id === q.dsender)?.name,
        q.dweek && `week of ${q.dweek}`,
        q.dlead && "one prospect",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <>
      <AutoPrint enabled={print} />
      <PageHeader
        module="Demo analytics"
        title="Demo video analytics"
        sub={`${d.period.label} · ${scopeLabel}`}
        actions={
          <ReportActions report="demo_analytics" scheduled={scheduled} query={filterQuery(q)} />
        }
      />
      <FilterBar className="mb-3 print:hidden">
        <PeriodControl current={d.period.kind} from={d.period.from} to={d.period.to} />
        {o && o.ambassadors.length > 0 && (
          <UrlSelect
            param="ambassador"
            label="Ambassador"
            options={o.ambassadors.map((a) => ({ value: a.id, label: a.name }))}
          />
        )}
        {o && o.ses.length > 1 && (
          <UrlSelect
            param="se"
            label="SE"
            options={o.ses.map((s) => ({ value: s.id, label: s.name }))}
          />
        )}
        {o && o.products.length > 0 && (
          <UrlSelect
            param="product"
            label="Product"
            options={o.products.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        {o && o.cities.length > 0 && (
          <UrlSelect
            param="city"
            label="City"
            options={o.cities.map((c) => ({ value: c, label: c }))}
          />
        )}
      </FilterBar>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Videos sent"
          value={formatNumber(k.videosSent)}
          sub={`to ${k.prospects} prospects`}
          href={drill({ dstatus: "sent" })}
        />
        <KpiCard
          label="Opened"
          value={show(k.openedPercent)}
          sub={`${k.opened} of ${k.prospects} prospects`}
          href={drill({ dstatus: "opened" })}
        />
        <KpiCard
          label="Avg watch"
          value={show(k.avgWatch)}
          sub="of length, opened links"
          href={drill({ dstatus: "opened" })}
        />
        <KpiCard
          label="Feedback"
          value={k.feedback}
          sub={`${show(k.feedbackOfWatchers)} of watchers`}
          href={drill({ dstatus: "feedback" })}
        />
        <KpiCard
          label="Meetings"
          value={k.meetings}
          sub={`${show(k.meetingPercent)} of prospects`}
          href={drill({ dstatus: "meeting" })}
        />
        <KpiCard
          label="Won"
          value={k.won}
          sub={k.wonValue ? `value ${formatNumber(k.wonValue)}` : "from the lead's stage"}
          href={drill({ dstatus: "won" })}
        />
      </div>

      {d.drill && (
        <Card id="drill" className="mt-3">
          <CardHeader
            title={drillTitle}
            sub={
              d.drill.total > d.drill.limit
                ? `Newest ${d.drill.limit} of ${d.drill.total} shares`
                : `${d.drill.total} shares`
            }
            actions={
              <Link
                href={hrefFor(q, {}, true).replace("#drill", "")}
                scroll={false}
                className={buttonClasses("ghost", "sm")}
              >
                Close
              </Link>
            }
          />
          <CardBody className="p-0">
            {d.drill.rows.length === 0 ? (
              <EmptyState title="No shares match" />
            ) : (
              <Table label="Shares behind the number">
                <thead>
                  <tr>
                    <Th>Sent</Th>
                    <Th>Video</Th>
                    <Th>Prospect</Th>
                    <Th>Sent by</Th>
                    <Th>Opened</Th>
                    <Th align="right">Watch</Th>
                    <Th>Feedback</Th>
                    <Th>Stage</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.drill.rows.map((r) => (
                    <Tr key={r.id}>
                      <Td>{formatDateTime(r.sentAt)}</Td>
                      <Td className="max-w-[16rem] truncate">{r.video}</Td>
                      <Td>
                        <Link href={`/leads/${r.leadId}`} className="font-bold hover:text-brand">
                          {r.prospect}
                        </Link>
                        {r.city && <span className="ml-1 text-muted">· {r.city}</span>}
                      </Td>
                      <Td>{r.sender}</Td>
                      <Td>
                        {r.openedAt ? (
                          formatDateTime(r.openedAt)
                        ) : (
                          <span className="text-muted">Not yet</span>
                        )}
                      </Td>
                      <Td align="right">{r.watchPercent}%</Td>
                      <Td>
                        {r.feedback ? (
                          <Pill
                            tone={
                              r.feedback === "hot" ? "bad" : r.feedback === "warm" ? "warn" : "info"
                            }
                          >
                            {r.feedback}
                          </Pill>
                        ) : (
                          "—"
                        )}
                      </Td>
                      <Td>{r.stage}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      )}

      {k.videosSent === 0 ? (
        <Card className="mt-3">
          <EmptyState
            title="No demo videos sent in this period"
            body="Pick a longer period or clear the filters. Numbers appear as soon as videos are shared."
          />
        </Card>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader title="By video" sub="Prospects and outcomes per demo video" />
              <CardBody className="p-0">
                <Table label="By video">
                  <thead>
                    <tr>
                      <Th>Video</Th>
                      <Th align="right">Sent</Th>
                      <Th align="right">Opened</Th>
                      <Th align="right">Avg watch</Th>
                      <Th align="right">Feedback</Th>
                      <Th align="right">Meetings</Th>
                      <Th align="right">Won</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.byVideo.map((v) => (
                      <Tr key={v.id}>
                        <Td className="max-w-[16rem] truncate">
                          <span className="font-bold">{v.code}</span> · {v.title}
                        </Td>
                        <Td align="right">
                          <Num
                            href={drill({ dvideo: v.id, dstatus: "sent" })}
                            label={`${v.sent} sent, ${v.code}`}
                          >
                            {v.sent}
                          </Num>
                        </Td>
                        <Td align="right">
                          <Num
                            href={drill({ dvideo: v.id, dstatus: "opened" })}
                            label={`${show(v.openedPercent)} opened, ${v.code}`}
                          >
                            {show(v.openedPercent)}
                          </Num>
                        </Td>
                        <Td align="right">{show(v.avgWatch)}</Td>
                        <Td align="right">
                          <Num
                            href={drill({ dvideo: v.id, dstatus: "feedback" })}
                            label={`${v.feedback} feedback, ${v.code}`}
                          >
                            {v.feedback}
                          </Num>
                        </Td>
                        <Td align="right">
                          <Num
                            href={drill({ dvideo: v.id, dstatus: "meeting" })}
                            label={`${v.meetings} meetings, ${v.code}`}
                          >
                            {v.meetings}
                          </Num>
                        </Td>
                        <Td align="right">
                          <Num
                            href={drill({ dvideo: v.id, dstatus: "won" })}
                            label={`${v.won} won, ${v.code}`}
                          >
                            {v.won}
                          </Num>
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Funnel" sub="Prospects first sent a demo in this period" />
              <CardBody>
                <ol className="flex flex-col gap-2.5">
                  {d.funnel.map((s) => (
                    <li key={s.id}>
                      <Link
                        href={drill({ dstatus: s.id === "sent" ? "sent" : s.id })}
                        scroll={false}
                        className="group block"
                      >
                        <span className="mb-1 flex justify-between text-cell">
                          <span className="text-ink-2 group-hover:text-brand">{s.label}</span>
                          <span className="font-bold tabular-nums">
                            {s.value}
                            <span className="ml-1 font-normal text-muted">({show(s.percent)})</span>
                          </span>
                        </span>
                        <span
                          className="block h-2 overflow-hidden rounded-full bg-line-2"
                          aria-hidden
                        >
                          <span
                            className="block h-full rounded-full bg-brand"
                            style={{ width: `${s.percent ?? 0}%` }}
                          />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          </div>

          <Card className="mt-3">
            <CardHeader
              title={MATRIX_LABEL[mode]}
              sub="Cell = times sent · click a cell for the dates, sender, watch % and feedback"
            />
            <div
              role="group"
              aria-label="Matrix view"
              className="flex flex-wrap gap-1 border-b border-line-2 px-3.5 py-2 print:hidden"
            >
              {(Object.keys(MATRIX_LABEL) as MatrixMode[]).map((m) => (
                <Link
                  key={m}
                  href={hrefFor(q, { matrix: m === "video_customer" ? null : m }, false)}
                  scroll={false}
                  aria-current={m === mode ? "true" : undefined}
                  className={cn(
                    "inline-flex h-[27px] items-center rounded-full border px-2.5 text-[11.8px] font-bold",
                    m === mode
                      ? "border-brand bg-brand-50 text-brand"
                      : "border-line bg-card text-ink-2 hover:bg-hover",
                  )}
                >
                  {MATRIX_LABEL[m]}
                </Link>
              ))}
            </div>
            <CardBody className="p-0">
              {d.matrix.rows.length === 0 ? (
                <EmptyState title="Nothing to show" />
              ) : (
                <Table label={MATRIX_LABEL[mode]}>
                  <thead>
                    <tr>
                      <Th>{mode === "ambassador_video" ? "Ambassador" : "Video"}</Th>
                      {d.matrix.cols.map((c) => (
                        <Th key={c.id} align="right" title={c.sub}>
                          <span className="inline-block max-w-[7rem] truncate">{c.label}</span>
                        </Th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.matrix.rows.map((r) => (
                      <Tr key={r.id}>
                        <Td className="max-w-[14rem] truncate font-bold" title={r.sub}>
                          {r.label}
                          {r.sub && <span className="ml-1 font-normal text-muted">{r.sub}</span>}
                        </Td>
                        {d.matrix.cols.map((c) => {
                          const v = d.matrix.cells[`${r.id}:${c.id}`] ?? 0;
                          const patch: Patch =
                            mode === "video_customer"
                              ? { dvideo: r.id, dlead: c.id, dstatus: "sent" }
                              : mode === "ambassador_video"
                                ? { dsender: r.id, dvideo: c.id, dstatus: "sent" }
                                : { dvideo: r.id, dweek: c.id, dstatus: "sent" };
                          return (
                            <Td
                              key={c.id}
                              align="right"
                              style={
                                v
                                  ? {
                                      backgroundColor: `color-mix(in srgb, var(--color-brand) ${Math.round(8 + (v / maxCell) * 30)}%, transparent)`,
                                    }
                                  : undefined
                              }
                            >
                              {v ? (
                                <Num
                                  href={drill(patch)}
                                  label={`${v} sent: ${r.label}, ${c.label}`}
                                >
                                  {v}
                                </Num>
                              ) : (
                                <span className="text-muted">·</span>
                              )}
                            </Td>
                          );
                        })}
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
              {(d.matrix.more.rows > 0 || d.matrix.more.cols > 0) && (
                <p className="border-t border-line-2 px-3.5 py-2 text-[11px] text-muted">
                  Showing the busiest {d.matrix.rows.length} × {d.matrix.cols.length}.
                  {d.matrix.more.rows > 0 && ` ${d.matrix.more.rows} more rows`}
                  {d.matrix.more.cols > 0 && ` ${d.matrix.more.cols} more columns`} — narrow the
                  filters to see them.
                </p>
              )}
            </CardBody>
          </Card>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader
                title="Top Ambassadors"
                sub="Ranked by meetings, then feedback, then won"
              />
              <CardBody className="p-0">
                {d.top.length === 0 ? (
                  <EmptyState title="No Ambassador sends" />
                ) : (
                  <Table label="Top Ambassadors">
                    <thead>
                      <tr>
                        <Th>#</Th>
                        <Th>Ambassador</Th>
                        <Th align="right">Sent</Th>
                        <Th align="right">Feedback</Th>
                        <Th align="right">Meets</Th>
                        <Th align="right">Won</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.top.map((t) => (
                        <Tr key={t.id}>
                          <Td>{t.rank}</Td>
                          <Td className="max-w-[10rem] truncate">
                            <Num
                              href={drill({ dsender: t.id, dstatus: "sent" })}
                              label={`Shares by ${t.name}`}
                            >
                              {t.name}
                            </Num>
                          </Td>
                          <Td align="right">{t.sent}</Td>
                          <Td align="right">{t.feedback}</Td>
                          <Td align="right">{t.meetings}</Td>
                          <Td align="right">{t.won}</Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader
                title="Not opened in 48 h"
                sub={`${d.notOpened.prospects} prospects · ${d.notOpened.nudges} nudges sent`}
                actions={
                  d.notOpened.prospects > 0 ? (
                    <Link
                      href={drill({ dstatus: "unopened48" })}
                      scroll={false}
                      className={buttonClasses("ghost", "sm")}
                    >
                      View all
                    </Link>
                  ) : undefined
                }
              />
              <CardBody className={d.notOpened.list.length ? "p-0" : ""}>
                {d.notOpened.list.length === 0 ? (
                  <p className="text-cell text-muted">Every prospect opened within 48 hours.</p>
                ) : (
                  <ul className="divide-y divide-line-2">
                    {d.notOpened.list.map((x) => (
                      <li
                        key={x.leadId}
                        className="flex items-center justify-between gap-2 px-3.5 py-2 text-cell"
                      >
                        <span className="min-w-0 truncate">
                          <Link href={`/leads/${x.leadId}`} className="font-bold hover:text-brand">
                            {x.name}
                          </Link>
                          <span className="text-muted"> · from {x.sender}</span>
                        </span>
                        <span className="shrink-0 text-muted">
                          {x.videos} video{x.videos === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Nurture" sub="Series runs started in this period" />
              <CardBody>
                <Stat label="Started" value={d.nurture.total} />
                <Stat label="Running" value={d.nurture.running} />
                <Stat label="Paused (replied)" value={d.nurture.paused} />
                <Stat label="Finished" value={d.nurture.ended} />
                <Stat
                  label="Stopped by a rule (DND, not interested, won…)"
                  value={d.nurture.stoppedByRule}
                />
                <Stat label="Stopped by hand" value={d.nurture.stoppedManual} />
                <Stat label="Opted out" value={d.nurture.optedOut} />
                <Stat
                  label="Reply rate"
                  value={
                    d.nurture.replyRate === null
                      ? "— (needs WhatsApp API)"
                      : `${d.nurture.replyRate}%`
                  }
                />
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
