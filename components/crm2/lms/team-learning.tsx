"use client";
// Team learning and follow-up (screen M1), for the Sales Manager and Admin: run the Ambassador channel by
// exception — who is late on learning, who is slow to follow up. Escalations: demo follow-ups not started
// within the escalation hours, learning delayed past the "Escalate delayed learning" rule, and open FAQ
// coaching alerts; Call opens the phone dialer. Drill down: Sales Executive → his Ambassadors → that
// Ambassador's rows in the learning tracker. Scope (team / everyone) is applied on the server.
import { useCallback, useEffect, useState } from "react";
import { lmsTeamLearning } from "@/app/crm/lms-actions";
import { PERIODS, STAGES, ageText, type Escalation, type LearnStage, type Period, type TeamAmbassador, type TeamLearning } from "@/app/lib/lms/dashboard-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, useToast } from "../ui";
import { NotReady, PageHead, downloadCsv, goFiltered, shareSummary } from "./parts";

const pctText = (v: number | null) => (v == null ? "—" : `${v}%`);

export function PeriodSwitch({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return <div className="seg">{PERIODS.map((p) => <button key={p.v} className={value === p.v ? "on" : ""} onClick={() => onChange(p.v)} title={`Last ${p.days} days`}>{p.l}</button>)}</div>;
}

export function TeamLearningPage() {
  const [period, setPeriod] = useState<Period>("month");
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsTeamLearning>> | null>(null);
  const load = useCallback((p: Period) => { setPeriod(p); setView(null); lmsTeamLearning(p).then(setView); }, []);
  useEffect(() => { let live = true; lmsTeamLearning("month").then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading team learning…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Team learning could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotReady message={view.message} />;
  return <Team d={view.data} period={period} onPeriod={load} />;
}

function Team({ d, period, onPeriod }: { d: TeamLearning; period: Period; onPeriod: (p: Period) => void }) {
  const ctx = useCrm(); const toast = useToast();
  const go = (page: string, filter: Record<string, string> = {}) => goFiltered(ctx.go, page, filter);
  const [openSe, setOpenSe] = useState<string | null>(null);
  const [stage, setStage] = useState<LearnStage | null>(null);
  const t = d.tiles;
  const days = PERIODS.find((p) => p.v === period)!.days;
  const unlinked = d.ambassadors.filter((a) => !a.rmId || !d.ses.some((s) => s.id === a.rmId));

  const exportCsv = () => downloadCsv("team-learning", ["Sales Executive", "Ambassadors", "On time", "Avg FAQ", "Reminders", "Demo leads", `Follow up ≤ ${t.followUpHours} h`, "Demo to meeting", "Meetings", "Google Meets", "Won"],
    d.ses.map((s) => [s.name, s.ambassadors, s.onTime, s.avgFaq ?? "", s.reminders, s.demoLeads, s.within ?? "", s.meetingPct ?? "", s.meetings, s.gmeets, s.won]));
  const share = () => void shareSummary("Team learning", `Team learning (last ${days} days): path complete in ${t.pathDays} days ${pctText(t.path.pct)} (target ${t.pathTarget}%) · ${t.delayed} Ambassadors delayed · avg FAQ ${pctText(t.avgFaq)} · follow up within ${t.followUpHours} h ${pctText(t.within.pct)} (target ${t.followUpTarget}%) · ${t.escalations} escalations open.`, toast);

  return <>
    <PageHead title="Team learning and demo follow up"
      sub={`${d.scope === "full" ? "Everyone" : "Your team"} · ${d.seCount} Sales Executive${d.seCount === 1 ? "" : "s"} · ${d.ambassadorCount} Ambassador${d.ambassadorCount === 1 ? "" : "s"} · last ${days} days`}>
      <PeriodSwitch value={period} onChange={onPeriod} />
      <button className="btn" onClick={exportCsv} disabled={!d.ses.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={share}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <Tiles items={[
      { label: `Path complete in ${t.pathDays} days`, value: pctText(t.path.pct), sub: `target ${t.pathTarget}% · ${t.path.done} of ${t.path.eligible}`, tone: t.path.pct != null && t.path.pct < t.pathTarget ? "butter" : "white", icon: "cap", onClick: () => go("learning-tracker", { view: "amb" }) },
      { label: "Ambassadors delayed", value: t.delayed, sub: `${t.escalatedLearning} over ${t.escalateDays} days · escalated`, tone: t.escalatedLearning ? "rose" : "white", icon: "clock", onClick: () => go("learning-tracker", { filter: "delayed" }) },
      { label: "Avg FAQ score", value: pctText(t.avgFaq), sub: `pass ${t.faqPass}%`, tone: t.avgFaq != null && t.avgFaq < t.faqPass ? "butter" : "white", icon: "check", onClick: () => go("learning-tracker", { filter: "lowfaq" }) },
      { label: `Demo follow up in ${t.followUpHours} h`, value: pctText(t.within.pct), sub: `target ${t.followUpTarget}% · ${t.within.of} due`, tone: t.within.pct != null && t.within.pct < t.followUpTarget ? "butter" : "white", icon: "flag", onClick: () => go("follow-ups", { tab: "open" }) },
      { label: "Escalations open", value: t.escalations, sub: t.oldestHours != null ? `oldest ${ageText(t.oldestHours)}` : "none", tone: t.escalations ? "rose" : "white", icon: "bell" },
    ]} />

    <div className="card">
      <div className="card-h"><h3>Sales Executive comparison</h3><span style={{ flex: 1 }} /><span className="mut" style={{ fontSize: 12 }}>Click a row to see his Ambassadors</span></div>
      <div className="lms-scroll">
        <table className="lt">
          <thead><tr><th>Sales Executive</th><th className="r">Ambassadors</th><th className="r">On time</th><th className="r">Avg FAQ</th><th className="r">Reminders</th><th className="r">Demo leads</th><th className="r">Follow up ≤ {t.followUpHours} h</th><th className="r">Demo to meeting</th><th className="r">Meetings</th><th className="r" title="Google Meets he hosted that have ended">Google Meets</th><th className="r">Won</th><th /></tr></thead>
          <tbody>
            {d.ses.map((s) => <SeRows key={s.id} s={s} open={openSe === s.id} onToggle={() => setOpenSe(openSe === s.id ? null : s.id)}
              ambassadors={d.ambassadors.filter((a) => a.rmId === s.id)} onAmb={(a) => go("learning-tracker", { amb: a.id })} />)}
            {!d.ses.length && <tr><td colSpan={12}><div className="empty">No Sales Executives with Ambassadors or demo leads yet.</div></td></tr>}
          </tbody>
        </table>
      </div>
      {unlinked.length > 0 && <div className="foot">{unlinked.length} Ambassador{unlinked.length === 1 ? " has" : "s have"} no Sales Executive linked (Ambassadors → relationship manager).</div>}
    </div>

    <div className="lms-grid2">
      <div className="card">
        <div className="card-h"><h3>Escalations</h3>{d.escalations.length > 0 && <span className="lms-cnt">{d.escalations.length}</span>}</div>
        <div className="lms-scroll">
          <table className="lt">
            <thead><tr><th>Item</th><th>Owner</th><th className="r">Age</th><th /></tr></thead>
            <tbody>
              {d.escalations.slice(0, 50).map((e, i) => <tr key={i}>
                <td><EscPill e={e} /> {e.title}</td>
                <td>{e.ownerName ?? <span className="mut">No Sales Executive</span>}</td>
                <td className="r">{ageText(e.ageHours)}</td>
                <td className="r"><EscAction e={e} onView={() => go("learning-tracker", { amb: e.ambassadorId ?? "", filter: "lowfaq" })} /></td>
              </tr>)}
              {!d.escalations.length && <tr><td colSpan={4}><div className="empty">No escalations. Everyone is on time.</div></td></tr>}
            </tbody>
          </table>
        </div>
        {d.escalations.length > 50 && <div className="foot">Showing the 50 oldest of {d.escalations.length}.</div>}
      </div>

      <div className="card">
        <div className="card-h"><h3>Ambassadors by learning stage</h3></div>
        <div className="lms-stages">
          {STAGES.map((s) => <button key={s.v} onClick={() => setStage(s.v)}><b>{d.stages[s.v]}</b><span>{s.l}</span></button>)}
        </div>
        <div className="foot">Delayed: a video still to watch is past its target date. Complete: every published video watched.</div>
      </div>
    </div>

    {stage && <StageWin stage={stage} list={d.ambassadors.filter((a) => a.stage === stage)} onClose={() => setStage(null)} onAmb={(a) => go("learning-tracker", { amb: a.id })} />}
  </>;
}

function SeRows({ s, open, onToggle, ambassadors, onAmb }: { s: TeamLearning["ses"][number]; open: boolean; onToggle: () => void; ambassadors: TeamAmbassador[]; onAmb: (a: TeamAmbassador) => void }) {
  return <>
    <tr className="click" onClick={onToggle}>
      <td><Icon n={open ? "chevd" : "chevr"} s="s" /> <b>{s.name}</b></td>
      <td className="r">{s.ambassadors}</td><td className="r">{s.onTime}</td><td className="r">{pctText(s.avgFaq)}</td><td className="r">{s.reminders}</td>
      <td className="r">{s.demoLeads}</td><td className="r">{pctText(s.within)}</td><td className="r">{pctText(s.meetingPct)}</td><td className="r">{s.meetings}</td><td className="r">{s.gmeets}</td><td className="r">{s.won}</td>
      <td className="r" onClick={(e) => e.stopPropagation()}>{s.phone && <a className="lnk" href={`tel:${s.phone}`} title={`Call ${s.name}`}><Icon n="phone" s="s" /></a>}</td>
    </tr>
    {open && ambassadors.map((a) => <tr key={a.id} className="sub click" onClick={() => onAmb(a)} title="Open his rows in the learning tracker">
      <td style={{ paddingLeft: 28 }}>{a.name}</td>
      <td className="r" colSpan={2}><span className="lms-mbar" title={`${a.watched} of ${a.total} videos`}><i style={{ width: `${a.progress}%` }} /></span> {a.watched}/{a.total}</td>
      <td className="r">{pctText(a.faqAvg)}</td>
      <td colSpan={8}><StagePill stage={a.stage} />{a.maxDelay > 0 && <span className={`lms-delay d${a.maxDelay <= 3 ? 1 : 2}`} style={{ marginLeft: 6 }}>{a.maxDelay} d late</span>}</td>
    </tr>)}
    {open && !ambassadors.length && <tr className="sub"><td colSpan={12} style={{ paddingLeft: 28 }}><span className="mut">No Ambassadors linked to him.</span></td></tr>}
  </>;
}

export function StagePill({ stage }: { stage: LearnStage }) {
  const s = STAGES.find((x) => x.v === stage)!;
  return <Pill tone={s.tone}>{s.l}</Pill>;
}

function EscPill({ e }: { e: Escalation }) {
  return e.kind === "followup" ? <Pill tone="rose">Follow up</Pill> : e.kind === "learning" ? <Pill tone="butter">Learning</Pill> : <Pill tone="lav">FAQ</Pill>;
}

/** Call opens the phone dialer on the owner's number; a FAQ item opens his answers in the tracker. */
function EscAction({ e, onView }: { e: Escalation; onView: () => void }) {
  if (e.kind === "faq") return <button className="btn sm" onClick={onView}>View</button>;
  if (!e.ownerPhone) return <span className="mut" title="No mobile number on his profile">No number</span>;
  return <a className="btn sm" href={`tel:${e.ownerPhone}`}><Icon n="phone" s="s" />{e.kind === "followup" ? "Call RM" : "Call"}</a>;
}

function StageWin({ stage, list, onClose, onAmb }: { stage: LearnStage; list: TeamAmbassador[]; onClose: () => void; onAmb: (a: TeamAmbassador) => void }) {
  return <Win title={`${STAGES.find((s) => s.v === stage)!.l} · ${list.length} Ambassador${list.length === 1 ? "" : "s"}`} onClose={onClose} small>
    <div className="lms-scroll" style={{ maxHeight: "60vh" }}>
      <table className="lt">
        <thead><tr><th>Ambassador</th><th>Progress</th><th className="r">FAQ</th><th className="r">Late</th></tr></thead>
        <tbody>
          {list.map((a) => <tr key={a.id} className="click" onClick={() => onAmb(a)} title="Open in the learning tracker">
            <td><b>{a.name}</b></td>
            <td><span className="lms-mbar"><i style={{ width: `${a.progress}%` }} /></span> {a.watched}/{a.total}</td>
            <td className="r">{pctText(a.faqAvg)}</td><td className="r">{a.maxDelay ? `${a.maxDelay} d` : "—"}</td>
          </tr>)}
          {!list.length && <tr><td colSpan={4}><div className="empty">Nobody here.</div></td></tr>}
        </tbody>
      </table>
    </div>
  </Win>;
}
