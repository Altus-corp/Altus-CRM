"use client";
// LMS overview (screen Z8), the owner's dashboard: learning, demos, follow-up and content health on one
// screen. Each card opens the matching screen (learning tracker, demo analytics, follow-ups). Content
// health flags where learning videos lose people, FAQ questions most often answered wrong, demo videos
// never sent and nurture videos whose emails failed. Trained vs untrained shows whether the learning path
// pays off in leads, meetings and wins. Admin only; computed on the server (app/lib/lms/dashboards.ts).
import { useCallback, useEffect, useState } from "react";
import { lmsOverview } from "@/app/crm/lms-actions";
import { PERIODS, STAGES, type Overview, type Period } from "@/app/lib/lms/dashboard-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, useToast } from "../ui";
import { NotReady, PageHead, downloadCsv, goFiltered, shareSummary } from "./parts";
import { PeriodSwitch } from "./team-learning";

const pctText = (v: number | null) => (v == null ? "—" : `${v}%`);

export function OverviewPage() {
  const [period, setPeriod] = useState<Period>("month");
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsOverview>> | null>(null);
  const load = useCallback((p: Period) => { setPeriod(p); setView(null); lmsOverview(p).then(setView); }, []);
  useEffect(() => { let live = true; lmsOverview("month").then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading the LMS overview…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "The LMS overview could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotReady message={view.message} />;
  return <OverviewBody d={view.data} period={period} onPeriod={load} />;
}

function OverviewBody({ d, period, onPeriod }: { d: Overview; period: Period; onPeriod: (p: Period) => void }) {
  const ctx = useCrm(); const toast = useToast();
  const go = (page: string, filter: Record<string, string> = {}) => goFiltered(ctx.go, page, filter);
  const t = d.tiles; const L = d.learning; const D = d.demos; const F = d.followUp;
  const days = PERIODS.find((p) => p.v === period)!.days;

  const lines: [string, string, string | number][] = [
    ["Overview", "Ambassadors", `${t.ambassadors} (${t.joined} joined)`],
    ["Overview", `Path complete in ${t.pathDays} days`, `${pctText(t.path.pct)} (target ${t.pathTarget}%)`],
    ["Overview", "Avg FAQ", `${pctText(t.avgFaq)} (${t.belowPass} below pass)`],
    ["Overview", "Share to lead", pctText(t.shareToLead)],
    ["Overview", `Follow up ≤ ${t.followUpHours} h`, `${pctText(t.within.pct)} (target ${t.followUpTarget}%)`],
    ["Overview", "Demo to won", `${pctText(t.demoToWon.pct)} (${t.demoToWon.won} of ${t.demoToWon.prospects})`],
    ...STAGES.map((s) => ["Learning", s.l, L.stages[s.v]] as [string, string, number]),
    ["Learning", "Reminders sent", L.reminders], ["Learning", "Watched within 2 days of a reminder", pctText(L.remindersWatched)], ["Learning", "Escalated to managers", L.escalated],
    ["Demos", "Sent", D.sent], ["Demos", "Prospects", D.prospects], ["Demos", "Opened", pctText(D.openedPct)], ["Demos", "Feedback", D.feedback], ["Demos", "Calls requested", D.calls], ["Demos", "Blocked sends (DND / Not interested)", D.blocked],
    ["Follow up", "Open", F.open], ["Follow up", "Overdue", F.overdue], ["Follow up", "Nurture emails sent", F.nurtureSent], ["Follow up", "Nurture emails failed", F.nurtureFailed], ["Follow up", "Stop messages (opt-outs)", F.optOuts], ["Follow up", "Google Meets held", F.meets], ["Follow up", "Meets with transcript or minutes", F.transcripts],
    ...d.health.map((h) => ["Content health", h.item, h.signal] as [string, string, string]),
    ...d.trained.map((r) => ["Trained vs untrained", r.label, `${r.ambassadors} Ambassadors · ${r.leadsEach ?? "—"} leads each · ${pctText(r.meetingRate)} meeting rate · ${r.won} won`] as [string, string, string]),
  ];
  const exportCsv = () => downloadCsv("lms-overview", ["Section", "Item", `Last ${days} days`], lines);
  const share = () => void shareSummary("LMS overview", `LMS overview, last ${days} days: ${t.ambassadors} Ambassadors (${t.joined} new) · path complete ${pctText(t.path.pct)} · avg FAQ ${pctText(t.avgFaq)} · ${D.sent} demos sent, ${pctText(D.openedPct)} opened · follow up ≤ ${t.followUpHours} h ${pctText(t.within.pct)} · demo to won ${pctText(t.demoToWon.pct)}.`, toast);

  return <>
    <PageHead title="LMS overview" sub={`The Ambassador channel at a glance · owner view · last ${days} days`}>
      <PeriodSwitch value={period} onChange={onPeriod} />
      <button className="btn" onClick={exportCsv}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={share}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <Tiles items={[
      { label: "Ambassadors", value: t.ambassadors, sub: `${t.joined} joined in ${days} days`, tone: "white", icon: "users", onClick: () => go("learning-tracker", { view: "amb" }) },
      { label: `Path complete in ${t.pathDays} d`, value: pctText(t.path.pct), sub: `target ${t.pathTarget}%`, tone: t.path.pct != null && t.path.pct < t.pathTarget ? "butter" : "white", icon: "cap", onClick: () => go("team-learning") },
      { label: "Avg FAQ", value: pctText(t.avgFaq), sub: `${t.belowPass} below pass`, tone: "white", icon: "check", onClick: () => go("learning-tracker", { filter: "lowfaq" }) },
      { label: "Share to lead", value: pctText(t.shareToLead), sub: "every send joins or creates a lead", tone: "white", icon: "send", onClick: () => go("demo-analytics") },
      { label: `Follow up ≤ ${t.followUpHours} h`, value: pctText(t.within.pct), sub: `target ${t.followUpTarget}%`, tone: t.within.pct != null && t.within.pct < t.followUpTarget ? "butter" : "white", icon: "flag", onClick: () => go("follow-ups", { tab: "open" }) },
      { label: "Demo to won", value: pctText(t.demoToWon.pct), sub: `${t.demoToWon.won} of ${t.demoToWon.prospects}`, tone: "white", icon: "trophy", onClick: () => go("demo-analytics") },
    ]} />

    <div className="lms-blocks">
      <div className="card">
        <div className="card-h"><h3>Learning</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => go("team-learning")}>Team learning</button></div>
        {STAGES.map((s) => <div key={s.v} className="kv click" onClick={() => go("learning-tracker", s.v === "delayed" ? { filter: "delayed" } : s.v === "not_started" ? { filter: "notstarted" } : { view: "amb" })}><span><Pill tone={s.tone}>{s.l}</Pill></span><b>{L.stages[s.v]}</b></div>)}
        <div className="kv"><span>Reminders sent</span><b>{L.reminders}</b></div>
        <div className="kv"><span>Watched within 2 days of a reminder</span><b>{pctText(L.remindersWatched)}</b></div>
        <div className="kv click" onClick={() => go("team-learning")}><span>Escalated to managers (over {L.escalateDays} days)</span><b>{L.escalated}</b></div>
      </div>
      <div className="card">
        <div className="card-h"><h3>Demos</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => go("demo-analytics")}>Demo analytics</button></div>
        <div className="kv"><span>Sent</span><b>{D.sent}</b></div>
        <div className="kv"><span>Prospects</span><b>{D.prospects}</b></div>
        <div className="kv"><span>Opened</span><b>{pctText(D.openedPct)}</b></div>
        <div className="kv"><span>Feedback</span><b>{D.feedback}</b></div>
        <div className="kv"><span>Calls requested</span><b>{D.calls}</b></div>
        <div className="kv"><span>Blocked sends (DND / Not interested)</span><b>{D.blocked}</b></div>
      </div>
      <div className="card">
        <div className="card-h"><h3>Follow up</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => go("follow-ups")}>Follow-ups</button></div>
        <div className="kv click" onClick={() => go("follow-ups", { tab: "open" })}><span>Follow-ups open</span><b>{F.open}</b></div>
        <div className="kv click" onClick={() => go("follow-ups", { tab: "overdue" })}><span>Overdue</span><b>{F.overdue}</b></div>
        <div className="kv click" onClick={() => go("nurture")}><span>Nurture emails sent</span><b>{F.nurtureSent}</b></div>
        <div className="kv click" onClick={() => go("nurture")}><span>Nurture emails failed</span><b>{F.nurtureFailed}</b></div>
        <div className="kv"><span>Stop messages (opt-outs)</span><b>{F.optOuts}</b></div>
        <div className="kv click" onClick={() => go("meets")}><span>Google Meets held</span><b>{F.meets}</b></div>
        <div className="kv click" onClick={() => go("meets", { tab: "saved" })}><span>With transcript or minutes</span><b>{F.transcripts}</b></div>
      </div>
    </div>

    <div className="lms-grid2">
      <div className="card">
        <div className="card-h"><h3>Content health</h3></div>
        <div className="lms-scroll">
          <table className="lt">
            <thead><tr><th>Item</th><th>Signal</th><th /></tr></thead>
            <tbody>
              {d.health.map((h, i) => <tr key={i}><td><b>{h.item}</b></td><td>{h.signal}</td><td className="r"><button className="btn sm" onClick={() => go(h.page)}>{h.action}</button></td></tr>)}
              {!d.health.length && <tr><td colSpan={3}><div className="empty">Nothing to flag: no drop-offs, weak FAQ questions, unsent demo videos or failed nurture emails.</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><h3>Trained vs untrained Ambassadors</h3></div>
        <div className="lms-scroll">
          <table className="lt">
            <thead><tr><th>Group</th><th className="r">Ambassadors</th><th className="r">Leads each</th><th className="r">Meeting rate</th><th className="r">Won</th></tr></thead>
            <tbody>
              {d.trained.map((r) => <tr key={r.group}><td><b>{r.label}</b></td><td className="r">{r.ambassadors}</td><td className="r">{r.leadsEach ?? "—"}</td><td className="r">{pctText(r.meetingRate)}</td><td className="r">{r.won}</td></tr>)}
            </tbody>
          </table>
        </div>
        <div className="foot">Leads from each group&apos;s demo sends in the last {days} days. Meeting rate: leads at meeting or won.</div>
      </div>
    </div>
  </>;
}
