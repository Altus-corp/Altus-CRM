"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquareText, PhoneCall, PlayCircle } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";
import type { WatchView } from "../services/watch";

type OkView = Extract<WatchView, { state: "ok" }>;
type ExpiredView = Extract<WatchView, { state: "expired" }>;
type Question = NonNullable<OkView["form"]>["questions"][number];
type AnswerValue = string | string[] | number | boolean;

const HEARTBEAT_MS = 10_000;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** C1 / MC2–4: the video, progress, the feedback form and "Stop messages". */
export function ProspectWatch({ view }: { view: OkView }) {
  const video = useRef<HTMLVideoElement>(null);
  const seq = useRef(view.seqBase);
  const furthest = useRef(view.progress.furthestSecond);
  const [percent, setPercent] = useState(view.progress.watchPercent);
  const [formOpen, setFormOpen] = useState(
    Boolean(view.form?.showBeforeStart) && !view.feedbackGiven,
  );
  const [thanks, setThanks] = useState<string | null>(
    view.feedbackGiven ? "Thank you for your feedback." : null,
  );
  const [resumeAt, setResumeAt] = useState(
    view.progress.furthestSecond > 5 &&
      view.progress.furthestSecond < view.video.durationSeconds - 5
      ? view.progress.furthestSecond
      : null,
  );

  const send = useCallback(
    (keepalive = false) => {
      const el = video.current;
      if (!el) return;
      seq.current += 1;
      const body = JSON.stringify({
        seq: seq.current,
        position: Math.floor(el.currentTime),
        furthest: Math.floor(furthest.current),
      });
      void fetch(`/api/v1/public/links/${view.token}/heartbeat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive,
        credentials: "omit",
      })
        .then((r) => (r.ok ? (r.json() as Promise<{ watchPercent: number }>) : null))
        .then((r) => {
          if (r) setPercent((p) => Math.max(p, r.watchPercent));
        })
        .catch(() => undefined);
    },
    [view.token],
  );

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const onTime = () => {
      // Only continuous playback moves the furthest point; the server caps it anyway.
      if (el.currentTime <= furthest.current + 3) {
        furthest.current = Math.max(furthest.current, el.currentTime);
      }
      const local = Math.floor((furthest.current / view.video.durationSeconds) * 100);
      setPercent((p) => Math.max(p, Math.min(100, local)));
    };
    const onPlay = () => {
      clearInterval(timer);
      timer = setInterval(() => send(), HEARTBEAT_MS);
    };
    const onPause = () => {
      clearInterval(timer);
      send();
    };
    const onEnded = () => {
      clearInterval(timer);
      furthest.current = view.video.durationSeconds;
      send();
      if (view.form?.showOnEnd) setFormOpen(true);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden" && !el.paused) send(true);
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(timer);
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [send, view.form?.showOnEnd, view.video.durationSeconds]);

  const canAskForFeedback =
    view.form && !thanks && (view.form.showAfterHalf ? percent >= 50 : percent >= 95);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-ink-2">
        For <b className="text-ink">{view.prospect}</b>
        {view.position.total > 1 && (
          <>
            {" "}
            · video {view.position.index} of {view.position.total} shared with you
          </>
        )}
      </p>
      <div className="overflow-hidden rounded-card bg-ink shadow-card">
        <video
          ref={video}
          src={view.video.url}
          poster={view.video.poster ?? undefined}
          controls
          playsInline
          preload="none"
          controlsList="nodownload"
          disablePictureInPicture
          className="aspect-video w-full"
        />
      </div>
      {resumeAt !== null && (
        <button
          type="button"
          onClick={() => {
            if (video.current) {
              video.current.currentTime = resumeAt;
              void video.current.play().catch(() => undefined);
            }
            setResumeAt(null);
          }}
          className="self-start rounded-full border border-line bg-card px-3 py-1 text-cell font-bold hover:border-brand"
        >
          Continue from {mmss(resumeAt)}
        </button>
      )}
      <section className="rounded-card border border-line bg-card p-4 shadow-card">
        <h1 className="text-title font-bold">
          <span className="text-brand">{view.video.code}</span> {view.video.title}
        </h1>
        {view.video.description && (
          <p className="mt-1 text-body text-ink-2">{view.video.description}</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-cell text-muted">
            Watched {percent}% · {mmss(view.video.durationSeconds)}
          </span>
          {canAskForFeedback && !formOpen && (
            <Button variant="primary" onClick={() => setFormOpen(true)}>
              <MessageSquareText aria-hidden size={14} /> Tell us what you think
            </Button>
          )}
        </div>
      </section>

      {thanks && (
        <section
          role="status"
          className="flex items-start gap-2 rounded-card border border-ok-line bg-ok-bg p-4 text-body text-ok-ink"
        >
          <CheckCircle2 aria-hidden size={18} className="mt-0.5 shrink-0" />
          {thanks}
        </section>
      )}

      {formOpen && view.form && !thanks && (
        <FeedbackForm
          token={view.token}
          questions={view.form.questions}
          onDone={(r) =>
            setThanks(
              r.requestedCall
                ? `Thank you! ${r.owner} from Altus will call you within ${r.callWithinHours} hours.`
                : `Thank you! ${r.owner} from Altus will be in touch.`,
            )
          }
        />
      )}

      {view.others.length > 1 && (
        <section className="rounded-card border border-line bg-card p-4 shadow-card">
          <h2 className="mb-2 text-heading font-bold">Videos shared with you</h2>
          <ul className="flex flex-col gap-1.5">
            {view.others.map((o) => (
              <li key={o.token}>
                <a
                  href={`/w/${o.token}`}
                  aria-current={o.current || undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-control border px-3 py-2 text-cell",
                    o.current ? "border-brand bg-brand-50" : "border-line hover:bg-hover",
                  )}
                >
                  <PlayCircle aria-hidden size={16} className="shrink-0 text-brand" />
                  <span className="min-w-0 flex-1 truncate">
                    <b>{o.code}</b> {o.title}
                  </span>
                  <span className="text-[11px] text-ink-2">
                    {o.current ? "Playing" : o.watchPercent > 0 ? `${o.watchPercent}%` : "New"}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <StopMessages token={view.token} stopped={view.stopped} />
    </div>
  );
}

function FeedbackForm({
  token,
  questions,
  onDone,
}: {
  token: string;
  questions: Question[];
  onDone: (r: { owner: string; requestedCall: boolean; callWithinHours: number }) => void;
}) {
  const [key] = useState(newIdempotencyKey);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const set = (id: string, v: AnswerValue) => setAnswers((a) => ({ ...a, [id]: v }));

  /** `extra` lets "Request a call" send at once, with whatever else is filled in. */
  async function submit(extra?: Record<string, AnswerValue>) {
    const all = extra ? { ...answers, ...extra } : answers;
    if (extra) setAnswers(all);
    const missing: Record<string, string> = {};
    for (const q of questions) {
      const a = all[q.id];
      if (
        q.required &&
        q.type !== "button" &&
        (a === undefined || a === "" || (Array.isArray(a) && !a.length))
      )
        missing[q.id] = "Please answer this question.";
    }
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    setFailed(null);
    try {
      const r = await api<{ owner: string; requestedCall: boolean; callWithinHours: number }>(
        `/api/v1/public/links/${token}/feedback`,
        { body: { answers: all }, idempotencyKey: key },
      );
      onDone(r);
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(e.fields)) if (v[0]) next[k] = v[0];
        setErrors(next);
      } else {
        setFailed(
          e instanceof ApiError ? e.message : "Couldn't send. Check your connection and try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const chip = (on: boolean) =>
    cn(
      "min-h-9 rounded-full border px-3 py-1.5 text-cell font-bold",
      on ? "border-brand bg-brand-50 text-brand" : "border-line bg-card text-ink-2 hover:bg-hover",
    );

  return (
    <section
      aria-labelledby="fb-title"
      className="rounded-card border border-line bg-card p-4 shadow-card"
    >
      <h2 id="fb-title" className="text-heading font-bold">
        Tell us what you think
      </h2>
      <p className="mb-3 text-cell text-muted">It takes under a minute.</p>
      <div className="flex flex-col gap-4">
        {questions.map((q) => {
          const a = answers[q.id];
          const err = errors[q.id];
          const labelId = `q-${q.id}`;
          if (q.type === "button") {
            return (
              <div key={q.id}>
                <button
                  type="button"
                  aria-pressed={a === true}
                  disabled={busy}
                  onClick={() => void submit({ [q.id]: true })}
                  className={cn(
                    "inline-flex min-h-10 items-center gap-2 rounded-control border px-4 font-bold",
                    a === true
                      ? "border-brand bg-brand text-white"
                      : "border-brand text-brand hover:bg-brand-50",
                  )}
                >
                  <PhoneCall aria-hidden size={15} />
                  {q.options[0] ?? q.prompt}
                </button>
              </div>
            );
          }
          return (
            <div key={q.id} role="group" aria-labelledby={labelId}>
              <p id={labelId} className="mb-1.5 text-body font-bold">
                {q.prompt}
                {q.required && <span className="text-brand"> *</span>}
              </p>
              {q.type === "rating" && (
                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: 11 }, (_, n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={a === n}
                      aria-label={`${n} out of 10`}
                      onClick={() => set(q.id, n)}
                      className={cn(chip(a === n), "w-10 px-0")}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}
              {q.type === "single" && (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((o) => (
                    <button
                      key={o}
                      type="button"
                      aria-pressed={a === o}
                      onClick={() => set(q.id, o)}
                      className={chip(a === o)}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              )}
              {q.type === "multiple" && (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((o) => {
                    const list = Array.isArray(a) ? a : [];
                    const on = list.includes(o);
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set(q.id, on ? list.filter((x) => x !== o) : [...list, o])}
                        className={chip(on)}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
              )}
              {q.type === "dropdown" && (
                <select
                  aria-labelledby={labelId}
                  value={typeof a === "string" ? a : ""}
                  onChange={(e) => set(q.id, e.target.value)}
                  className="h-10 w-full max-w-xs rounded-control border border-line bg-card px-2.5 text-body"
                >
                  <option value="">Choose…</option>
                  {q.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              )}
              {q.type === "text" && (
                <textarea
                  aria-labelledby={labelId}
                  rows={3}
                  maxLength={1000}
                  value={typeof a === "string" ? a : ""}
                  onChange={(e) => set(q.id, e.target.value)}
                  className="w-full rounded-control border border-line bg-card px-2.5 py-2 text-body outline-none focus:border-brand"
                />
              )}
              {err && <p className="mt-1 text-[12px] font-bold text-bad-ink">{err}</p>}
            </div>
          );
        })}
        {failed && (
          <p role="alert" className="text-cell font-bold text-bad-ink">
            {failed}
          </p>
        )}
        <Button
          variant="primary"
          loading={busy}
          onClick={() => void submit()}
          className="self-start"
        >
          Send feedback
        </Button>
      </div>
    </section>
  );
}

function StopMessages({ token, stopped: initial }: { token: string; stopped: boolean }) {
  const [stopped, setStopped] = useState(initial);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (stopped) {
    return (
      <p role="status" className="text-center text-[12px] text-muted">
        You won&apos;t get more messages from Altus. You can still watch these videos.
      </p>
    );
  }
  return (
    <div className="text-center text-[12px] text-muted">
      {confirm ? (
        <span className="inline-flex flex-wrap items-center justify-center gap-2">
          Stop all messages from Altus?
          <Button
            size="sm"
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/api/v1/public/links/${token}/stop`, { body: {} });
                setStopped(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            Yes, stop
          </Button>
          <Button size="sm" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirm(true)} className="underline">
          Stop messages
        </button>
      )}
    </div>
  );
}

/** C1 rule 7: an expired link, with "Ask for a new link". */
export function ExpiredLink({ view }: { view: ExpiredView }) {
  const [asked, setAsked] = useState(view.renewRequested);
  const [busy, setBusy] = useState(false);
  return (
    <section className="mx-auto mt-6 max-w-md rounded-card border border-line bg-card p-5 text-center shadow-card">
      <p className="text-title font-bold">This link has expired</p>
      <p className="mt-1 text-body text-ink-2">
        Hi {view.prospect}, links stay open for a limited time.
        {view.ambassador ? ` We can ask ${view.ambassador} to send you a new one.` : ""}
      </p>
      {asked ? (
        <p role="status" className="mt-3 text-body font-bold text-ok-ink">
          Done. Someone from Altus will send you a new link.
        </p>
      ) : (
        <Button
          variant="primary"
          className="mt-3"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/api/v1/public/links/${view.token}/renew-request`, { body: {} });
              setAsked(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          Ask for a new link
        </Button>
      )}
    </section>
  );
}
