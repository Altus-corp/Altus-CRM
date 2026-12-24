"use client";
// Ambassador dashboard (screen A10): learning, sharing and results on one screen. Cards open My learning,
// Demo videos and My shares already filtered; "Needs you" lists unopened shares to nudge, call requests,
// reminders and new demo videos (learning prompts are gentle — never delay days); the monthly leaderboard
// ranks by leads with feedback and meetings, not by raw sends, and the admin can hide it in LMS rules.
// Everything is computed on the server (app/lib/lms/dashboards.ts) from his own data only.
import { useEffect, useState } from "react";
import { lmsAmbDashboard } from "@/app/crm/lms-actions";
import type { AmbDashboard, NeedItem } from "@/app/lib/lms/dashboard-types";
import { useCrm } from "../context";
import { Icon, Tiles, fdate, useToast } from "../ui";
import { NotReady, PageHead, downloadCsv, goFiltered, shareSummary } from "./parts";

export function AmbDashboardPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsAmbDashboard>> | null>(null);
  useEffect(() => { let live = true; lmsAmbDashboard().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading your dashboard…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Your dashboard could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotReady message={view.message} />;
  return <Dashboard d={view.data} />;
}

const NEED_ICON: Record<NeedItem["kind"], string> = { call: "phone", nudge: "send", new_video: "video", learning: "cap", reminder: "bell" };

function Dashboard({ d }: { d: AmbDashboard }) {
  const ctx = useCrm(); const toast = useToast();
  const go = (page: string, filter: Record<string, string> = {}) => goFiltered(ctx.go, page, filter);
  const l = d.learning; const t = d.tiles;
  const openNeed = (n: NeedItem) => {
    if (n.kind === "nudge") go("my-shares", { tab: "notopened", q: n.ref ?? "" });
    else if (n.kind === "call") go("my-shares", { q: n.ref ?? "" });
    else if (n.kind === "new_video") go("demo-videos");
    else if (n.ref?.startsWith("faq:")) go("my-learning", { faq: n.ref.slice(4) });
    else if (n.ref?.startsWith("play:")) go("my-learning", { play: n.ref.slice(5) });
    else go("my-learning");
  };
  const exportCsv = () => downloadCsv("my-dashboard", ["Section", "Item", "Value", "More"], [
    ["Learning", "Videos watched", `${l.watched} of ${l.total}`, `${l.pct}%`],
    ["Sharing", "Demo videos sent this month", t.sentMonth, `${t.prospectsMonth} prospects`],
    ["Results", "Leads brought", t.leads, `${t.inProgress} in progress`],
    ["Results", "Meetings", t.meetings, ""], ["Results", "Won", t.won, ""],
    ...d.topVideos.map((v) => ["Most opened", `${v.code} ${v.title}`, `${v.opened} of ${v.sent} opened`, v.avgWatch == null ? "" : `avg watch ${v.avgWatch}%`]),
    ...(d.leaderboard ?? []).map((r) => ["Leaderboard", `${r.rank}. ${r.name}${r.me ? " (you)" : ""}`, `${r.leads} leads with feedback`, `${r.meetings} meetings`]),
  ]);
  const share = () => void shareSummary("My Altus dashboard", `Learning ${l.watched}/${l.total} · ${t.sentMonth} demos sent this month · ${t.leads} leads (${t.inProgress} in progress) · ${t.meetings} meetings · ${t.won} won.`, toast);

  return <>
    <PageHead title={`Hello, ${d.firstName}`}
      sub={<>Ambassador since {fdate(d.joinedAt)}{d.rm && <> · Your Sales Executive: <b>{d.rm.name}</b> {d.rm.phone && <a className="lnk" href={`tel:${d.rm.phone}`} title={`Call ${d.rm.name}`}><Icon n="phone" s="s" /></a>}</>}</>}>
      <button className="btn red" onClick={() => go("demo-videos")}><Icon n="send" s="s" />Send a demo</button>
      <button className="btn" onClick={exportCsv}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={share}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <Tiles items={[
      { label: "Learning", value: `${l.watched} / ${l.total}`, sub: `${l.pct}%${l.next || l.current ? ` · next: ${(l.current ?? l.next)!.title}` : l.total && l.watched === l.total ? " · path complete" : ""}`, tone: "white", icon: "cap", onClick: () => go("my-learning") },
      { label: "Demos sent", value: t.sentMonth, sub: `this month · ${t.prospectsMonth} prospect${t.prospectsMonth === 1 ? "" : "s"}`, tone: "white", icon: "send", onClick: () => go("my-shares") },
      { label: "Leads brought", value: t.leads, sub: `${t.inProgress} in progress`, tone: "white", icon: "users", onClick: () => go("my-shares") },
      { label: "Meetings", value: t.meetings, sub: "from your leads", tone: "white", icon: "cal", onClick: () => go("my-shares", { tab: "meeting" }) },
      { label: "Won", value: t.won, sub: "from your leads", tone: t.won ? "mint" : "white", icon: "check", onClick: () => go("my-shares", { tab: "won" }) },
    ]} />

    <div className="lms-grid2">
      <div className="lms-stack">
        <div className="card">
          <div className="card-h"><h3>Continue learning</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => go("my-learning")}>My learning</button></div>
          <div className="lms-dl">
            {l.current && <div className="row">
              <span className="no">{l.current.sr}</span>
              <div className="tx"><b>{l.current.title}</b><span>{l.current.pct}% watched · ideal by {fdate(l.current.idealDate)}</span><span className="lms-mbar wide"><i style={{ width: `${l.current.pct}%` }} /></span></div>
              <button className="btn sm red" onClick={() => go("my-learning", { play: l.current!.id })}><Icon n="play" s="s" />Resume</button>
            </div>}
            {l.next && <div className="row">
              <span className="no">{l.next.sr}</span>
              <div className="tx"><b>{l.next.title}</b><span>Up next</span></div>
              <button className="btn sm" onClick={() => go("my-learning", { play: l.next!.id })}><Icon n="play" s="s" />Start</button>
            </div>}
            {!l.current && !l.next && <div className="empty">{l.total ? (l.watched === l.total ? "You have watched the whole learning path. Well done!" : "Your next video unlocks once the one before it is watched.") : "No learning videos are published yet."}</div>}
          </div>
        </div>

        <div className="card">
          <div className="card-h"><h3>Your most opened videos</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => go("my-shares")}>My shares</button></div>
          <div className="lms-scroll">
            <table className="lt">
              <thead><tr><th>Video</th><th className="r">Sent</th><th className="r">Opened</th><th className="r">Avg watch</th></tr></thead>
              <tbody>
                {d.topVideos.map((v) => <tr key={v.code}><td><b>{v.code}</b> {v.title}</td><td className="r">{v.sent}</td><td className="r">{v.opened}</td><td className="r">{v.avgWatch == null ? "—" : `${v.avgWatch}%`}</td></tr>)}
                {!d.topVideos.length && <tr><td colSpan={4}><div className="empty">Send your first demo video and its opens show here.</div></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="lms-stack">
        <div className="card">
          <div className="card-h"><h3>Needs you</h3>{d.needs.length > 0 && <span className="lms-cnt">{d.needs.length}</span>}</div>
          <div className="lms-needs">
            {d.needs.map((n, i) => <button key={i} className={`need ${n.kind}`} onClick={() => openNeed(n)}>
              <span className="ic-c"><Icon n={NEED_ICON[n.kind]} s="s" /></span>
              <span className="tx"><b>{n.title}</b><span>{n.sub}</span></span>
              <Icon n="chevr" s="s" />
            </button>)}
            {!d.needs.length && <div className="empty">Nothing needs you right now.</div>}
          </div>
        </div>

        {d.leaderboard && <div className="card">
          <div className="card-h"><h3>Leaderboard · this month</h3></div>
          <div className="lms-scroll">
            <table className="lt">
              <thead><tr><th>Rank</th><th>Ambassador</th><th className="r" title="Leads whose prospect gave feedback">Leads with feedback</th><th className="r">Meetings</th></tr></thead>
              <tbody>
                {d.leaderboard.map((r) => <tr key={r.id} className={r.me ? "me" : ""}><td>{r.rank}</td><td>{r.me ? <b>{r.name} (you)</b> : r.name}</td><td className="r">{r.leads}</td><td className="r">{r.meetings}</td></tr>)}
                {!d.leaderboard.length && <tr><td colSpan={4}><div className="empty">No leads with feedback or meetings yet this month.</div></td></tr>}
              </tbody>
            </table>
          </div>
          <div className="foot">Ranked by meetings, then by leads that gave feedback — not by how many links were sent.</div>
        </div>}
      </div>
    </div>
  </>;
}
