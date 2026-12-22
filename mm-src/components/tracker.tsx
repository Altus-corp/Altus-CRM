
"use client";
import { mmHref } from "@mm/lib/base";

import { useEffect, useState } from "react";
import { formatIst } from "@mm/lib/time";
import type { TrackerData } from "@mm/lib/tracker-types";
import { Alerts, Overview } from "@mm/components/overview";
import { Batches, EmailLog, Reports, Suppression } from "@mm/components/tables";
import { Badge, dayText, Empty, Icon, Source, type IconName } from "@mm/components/ui";
import { useJson } from "@mm/components/use-json";

const pages = [
  { id: "overview", label: "Overview", title: "Home", icon: "dashboard", description: "Monitor sending activity and delivery health across your accounts." },
  { id: "campaigns", label: "Kartik batches", title: "Kartik batches", icon: "layers", description: "Every batch the Kartik sender has run, with follow-up due dates." },
  { id: "email", label: "Email log", title: "Email log", icon: "mail", description: "Search message outcomes and export filtered records." },
  { id: "reports", label: "Daily reports", title: "Daily reports", icon: "calendar", description: "Review saved reports and compare daily activity across accounts." },
  { id: "suppression", label: "Do-not-send", title: "Do-not-send", icon: "ban", description: "Review excluded addresses and the reason each was added." },
  { id: "alerts", label: "Alerts", title: "Alerts", icon: "bell", description: "Review delivery issues, sending stalls and watchdog activity." },
] as const satisfies readonly { id: string; label: string; title: string; icon: IconName; description: string }[];

type Page = (typeof pages)[number]["id"];

export function Tracker({ page, extra, bare }: { page: Page; extra?: import("react").ReactNode; bare?: boolean }) {
  const [reportDay, setReportDay] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) setRefresh((v) => v + 1); }, 10000); return () => clearInterval(t); }, []);
  useEffect(() => { const d = new URLSearchParams(window.location.search).get("day"); if (d) setReportDay(d); }, []);
  const result = useJson<TrackerData>("/api/tracker" + (page === "reports" && reportDay ? "?day=" + reportDay : ""), refresh);
  const view = pages.find((entry) => entry.id === page)!;
  const data = result.data ?? result.previous;
  const openReport = (day: string) => { window.location.href = mmHref("/reports?day=" + day); };
  return <>
    <div className={bare ? "page-heading rd-subheading" : "page-heading"}>
      {bare ? <div><h2 className="rd-section-title">Kartik sender · today</h2><p>Live sending health, caps and alerts from the Kartik campaign sender.</p></div> : <div><h1>{view.title}</h1><p>{view.description}</p></div>}
      <div className="row">
        {data && data.source !== "empty" && <div className="capture">
          <span className="capture-state"><i className={data.source === "feed" ? "live-dot" : "snapshot-dot"} />
            {data.source === "feed" ? "Feed updates" : "Kartik data"}
            <Source>Re-imported read-only from the Kartik campaign folder on a schedule. The time shown is the latest source capture.</Source>
          </span>
          <span>{dayText(data.day, true)} · Last updated {formatIst(data.capturedAt, true)}</span>
        </div>}
        <button type="button" className="icon-button" title="Refresh" aria-label="Refresh" onClick={() => setRefresh((value) => value + 1)}><Icon name="refresh" size={17} /></button>
      </div>
    </div>
    {extra}
    {result.error && <div className="inline-error" role="status"><Icon name="warning" size={17} />{result.error}
      <button type="button" className="link-button" onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>}
    {data?.source === "empty" && <section className="panel"><Empty>No campaign data imported yet. Run a re-import from Settings.</Empty></section>}
    {!data && result.loading && <div className="loading" role="status"><span />Loading campaign activity…</div>}
    {data && data.source !== "empty" && page === "overview" && <Overview data={data} openReport={openReport} openAlerts={() => { window.location.href = mmHref("/alerts"); }} />}
    {data && data.source !== "empty" && page === "reports" && <Reports data={data} day={reportDay || data.day} selectDay={setReportDay} pending={result.loading} />}
    {data && data.source !== "empty" && page === "alerts" && <Alerts data={data} />}
    {page === "campaigns" && <Batches refresh={refresh} tracking={data?.tracking.available ?? false} unmatched={data?.tracking.unmatched ?? 0} />}
    {page === "email" && <EmailLog refresh={refresh} />}
    {page === "suppression" && <Suppression refresh={refresh} summary={data?.suppression} />}
  </>;
}
