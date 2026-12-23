"use client";
// The prospect's demo watch page (LMS C1, prospect mobile MC). No login. Logs the open once, saves how far
// he has watched every 10 seconds, shows the feedback form at the moments the admin chose (end of the
// video, a button after half, or before it starts), and offers "Stop messages" and, for an expired
// link, "Ask for a new link". The server checks everything again (app/lib/lms/watch.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { demoFeedback, demoOpen, demoProgress, demoRelink, demoStop } from "@/app/demo/actions";
import type { FbAnswers, PublicForm } from "@/app/lib/lms/feedback-types";
import type { WatchData } from "@/app/lib/lms/watch-types";
import { FeedbackFormView } from "./feedback-form";
import "./watch.css";

const opened = new Set<string>(); // one open per page load, even when React mounts twice in development
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase() || "A";
const callTime = (iso: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function Shell({ children, sender }: { children: React.ReactNode; sender?: { name: string; ambassador: boolean } }) {
  return <div className="dw">
    <header className="dw-top"><span className="dw-logo"><b>A</b>ALTUS</span>
      {sender && <span className="dw-by"><span className="av">{initials(sender.name)}</span><span>Shared by <b>{sender.name}</b>{sender.ambassador ? ", Altus Ambassador" : ", Altus"}</span></span>}
    </header>
    <main className="dw-main">{children}</main>
    <footer className="dw-foot">Altus Corp</footer>
  </div>;
}

export function WatchPage({ data }: { data: WatchData | null }) {
  if (!data) return <Shell><div className="dw-card dw-center"><h2>This link is not valid</h2><p className="dw-mut">Please check the link, or ask the person who sent it for a new one.</p></div></Shell>;
  const sender = { name: data.senderName, ambassador: data.senderIsAmbassador };
  if (data.expired) return <Shell sender={sender}><Expired data={data} /></Shell>;
  return <Shell sender={sender}><Watch data={data} /></Shell>;
}

function Expired({ data }: { data: WatchData }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">(data.relinkRequested ? "done" : "idle");
  const ask = async () => { setState("busy"); const r = await demoRelink(data.token); setState(r.ok ? "done" : "error"); };
  return <div className="dw-card dw-center">
    <h2>This link has expired</h2>
    <p className="dw-mut">{data.code} · {data.title}</p>
    {state === "done" ? <p className="dw-ok">Done — {data.senderName.split(" ")[0]} has been told and will send you a new link.</p>
      : <><button className="dw-btn red" disabled={state === "busy"} onClick={() => void ask()}>{state === "busy" ? "Sending…" : "Ask for a new link"}</button>
        {state === "error" && <p className="dw-err">That did not work. Please try again.</p>}</>}
  </div>;
}

function Watch({ data }: { data: WatchData }) {
  const vid = useRef<HTMLVideoElement>(null);
  const furthest = useRef(data.resumeSec);
  const lastSent = useRef(0);
  const [half, setHalf] = useState(false);
  const [ended, setEnded] = useState(false);
  const [formOpen, setFormOpen] = useState(!!data.form?.showBefore && !data.feedbackDone);
  const [done, setDone] = useState<{ ownerFirst: string | null; callBy: string | null; offerStop: boolean } | null>(null);
  const [fbDone] = useState(data.feedbackDone);
  const [stopAsk, setStopAsk] = useState(false);
  const [stopped, setStopped] = useState(data.optedOut);
  const [stopErr, setStopErr] = useState<string | null>(null);
  const idx = data.siblings.findIndex((x) => x.current);
  const next = data.siblings.slice(idx + 1).concat(data.siblings.slice(0, Math.max(0, idx))).find((x) => !x.current) ?? null;
  // Without a form the page still offers "Request a call".
  const form: PublicForm = data.form ?? { questions: [], showOnEnd: true, showAfterHalf: false, showBefore: false, hasCall: true, callLabel: "Request a call" };

  useEffect(() => { if (!opened.has(data.token)) { opened.add(data.token); void demoOpen(data.token); } }, [data.token]);

  const save = useCallback((force = false) => {
    const v = vid.current; if (!v) return;
    const now = Date.now();
    if (!force && now - lastSent.current < 9000) return;
    lastSent.current = now;
    const dur = Number.isFinite(v.duration) ? v.duration : data.durationSec ?? 0;
    if (furthest.current > 0) void demoProgress(data.token, furthest.current, dur);
  }, [data.token, data.durationSec]);

  useEffect(() => {
    const t = setInterval(() => { const v = vid.current; if (v && !v.paused) save(); }, 10_000);
    const hide = () => { if (document.visibilityState === "hidden") save(true); };
    document.addEventListener("visibilitychange", hide);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", hide); save(true); };
  }, [save]);

  const onTime = () => {
    const v = vid.current; if (!v) return;
    if (v.currentTime > furthest.current) furthest.current = v.currentTime;
    const dur = Number.isFinite(v.duration) ? v.duration : data.durationSec ?? 0;
    if (!half && dur && furthest.current >= dur / 2) setHalf(true);
  };
  const onEnded = () => {
    const v = vid.current; if (v) furthest.current = Math.max(furthest.current, Number.isFinite(v.duration) ? v.duration : furthest.current);
    save(true); setEnded(true);
    if (form.showOnEnd && !fbDone) setFormOpen(true);
  };
  const submit = async (answers: FbAnswers, call: boolean) => {
    const r = await demoFeedback(data.token, answers, call);
    if (!r.ok) return r.message ?? "Your feedback could not be saved.";
    setDone({ ownerFirst: r.ownerFirst ?? null, callBy: r.callBy ?? null, offerStop: !!r.offerStop }); setFormOpen(false);
    return null;
  };
  const stop = async () => { const r = await demoStop(data.token); if (r.ok) { setStopped(true); setStopAsk(false); } else setStopErr(r.message ?? "That did not work."); };

  const first = data.prospectName.split(" ")[0];
  const showButton = !fbDone && !done && !formOpen && ((form.showAfterHalf && half) || (ended && !!data.form) || (!data.form && ended));

  return <>
    <h1 className="dw-title">{data.title}</h1>
    <p className="dw-mut">For {data.prospectName}{data.siblings.length > 1 ? ` · ${idx + 1} of ${data.siblings.length} videos shared with you` : ""}</p>
    {data.siblings.length > 1 && <nav className="dw-tabs">{data.siblings.map((x) => x.current ? <span key={x.token} className="on">{x.title}</span> : <a key={x.token} href={`/demo/${x.token}`}>{x.title}</a>)}</nav>}

    {formOpen && form.showBefore && !ended && !done && <div className="dw-card"><FeedbackFormView form={form} onSubmit={submit} /><button className="dw-link" onClick={() => setFormOpen(false)}>Skip for now, watch first</button></div>}

    <div className="dw-player">
      {data.videoUrl ? <video ref={vid} src={data.videoUrl} poster={data.thumbnailUrl ?? undefined} controls playsInline preload="metadata" controlsList="nodownload" disablePictureInPicture
        onContextMenu={(e) => e.preventDefault()} onTimeUpdate={onTime} onPause={() => save(true)} onEnded={onEnded}
        onLoadedMetadata={() => { const v = vid.current; if (v && data.resumeSec > 0 && data.resumeSec < v.duration) v.currentTime = data.resumeSec; }} />
        : <div className="dw-novid">This video is being updated. Please check again a little later.</div>}
    </div>
    {data.description && <p className="dw-desc">{data.description}</p>}

    {done ? <div className="dw-card dw-center">
      <div className="dw-tick">✓</div>
      <h2>Thank you, {first}</h2>
      <p className="dw-mut">{done.callBy ? `${done.ownerFirst ?? "Someone"} from Altus will call you by ${callTime(done.callBy)}.` : `Your feedback has reached ${data.senderName.split(" ")[0]} and the Altus team.`}</p>
      {next && <a className="dw-btn red" href={`/demo/${next.token}`}>Watch the next video</a>}
      {done.offerStop && !stopped && <button className="dw-link" onClick={() => setStopAsk(true)}>Don&apos;t want more messages? Stop messages</button>}
    </div>
      : fbDone ? <div className="dw-card dw-center"><p className="dw-mut">Thanks — we already have your feedback on this video.</p>{next && <a className="dw-btn red" href={`/demo/${next.token}`}>Watch the next video</a>}</div>
      : formOpen && !(form.showBefore && !ended) ? <div className="dw-card"><FeedbackFormView form={form} onSubmit={submit} /></div>
      : showButton ? <div className="dw-row">{data.form ? <button className="dw-btn red" onClick={() => setFormOpen(true)}>Give feedback</button> : <button className="dw-btn red" onClick={() => setFormOpen(true)}>Request a call</button>}
        {next && <a className="dw-btn" href={`/demo/${next.token}`}>Next: {next.title}</a>}</div>
      : next ? <div className="dw-row"><a className="dw-btn" href={`/demo/${next.token}`}>Next: {next.title}</a></div> : null}

    <div className="dw-stop">
      {stopped ? <p className="dw-mut">You will not get any more videos or messages about this.</p>
        : stopAsk ? <div className="dw-card dw-center"><h3>Stop messages from Altus?</h3><p className="dw-mut">You will not get any more videos or messages about this.</p>
          <div className="dw-row" style={{ justifyContent: "center" }}><button className="dw-btn red" onClick={() => void stop()}>Yes, stop</button><button className="dw-btn" onClick={() => setStopAsk(false)}>Keep them</button></div>
          {stopErr && <p className="dw-err">{stopErr}</p>}</div>
        : <button className="dw-link" onClick={() => setStopAsk(true)}>Stop messages from Altus</button>}
    </div>
  </>;
}
