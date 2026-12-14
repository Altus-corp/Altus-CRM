"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProgressBar } from "@lms/components/ui/ProgressBar";
import { enqueueBeat, flushBeats } from "@lms/lib/client/heartbeat-queue";
import { formatDuration } from "../domain/watch";

type Props = {
  videoId: string;
  src: string;
  durationSeconds: number;
  startAt: number;
  furthest: number;
  watchPercent: number;
  threshold: number;
  maxRate: number;
  watermark: string;
  watched: boolean;
};

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
const HEARTBEAT_MS = 10_000;
const HIDDEN_PAUSE_MS = 60_000;

/**
 * A3 player (05 §6 client side). The server decides progress; this component only
 * reports honestly and enforces the no-skip rule in the UI.
 */
export function VideoPlayer(props: Props) {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const furthest = useRef(props.furthest);
  const [furthestShown, setFurthestShown] = useState(props.furthest);
  const seq = useRef(0);
  const session = useRef<string>("");
  const [percent, setPercent] = useState(props.watchPercent);
  const [watched, setWatched] = useState(props.watched);
  const [rate, setRate] = useState(1);
  const [status, setStatus] = useState<"idle" | "saving" | "offline">("idle");
  const [mark, setMark] = useState(0);
  const [time, setTime] = useState(props.startAt);
  const url = `/api/v1/me/learning/${props.videoId}/heartbeat`;

  const beat = useCallback(
    async (useBeacon = false) => {
      const el = video.current;
      if (!el || !session.current) return;
      seq.current += 1;
      const body = JSON.stringify({
        sessionId: session.current,
        seq: seq.current,
        position: el.currentTime,
        furthest: furthest.current,
        rate: el.playbackRate,
      });
      if (useBeacon && navigator.sendBeacon) {
        if (!navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })))
          enqueueBeat({ url, body });
        return;
      }
      try {
        setStatus("saving");
        const res = await fetch(url, {
          method: "POST",
          body,
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as {
          watchPercent: number;
          watched: boolean;
          completed: boolean;
        };
        setPercent(data.watchPercent);
        setStatus("idle");
        if (data.watched && !watched) {
          setWatched(true);
          router.refresh();
        }
      } catch {
        enqueueBeat({ url, body });
        setStatus("offline");
      }
    },
    [router, url, watched],
  );

  useEffect(() => {
    session.current = crypto.randomUUID();
    void flushBeats();
    const online = () => {
      void flushBeats().then(() => setStatus("idle"));
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);

  // Heartbeat every 10 s while playing.
  useEffect(() => {
    const id = setInterval(() => {
      if (video.current && !video.current.paused) void beat();
    }, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [beat]);

  // Pause after 60 s with the tab hidden; send a beat when leaving.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        void beat(true);
        timer = setTimeout(() => video.current?.pause(), HIDDEN_PAUSE_MS);
      } else {
        clearTimeout(timer);
      }
    };
    const onHide = () => void beat(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
    };
  }, [beat]);

  // The watermark moves every 2 minutes.
  useEffect(() => {
    const id = setInterval(() => setMark((m) => (m + 1) % 4), 120_000);
    return () => clearInterval(id);
  }, []);

  const positions = ["top-3 left-3", "top-3 right-3", "bottom-14 right-3", "bottom-14 left-3"];
  const allowedRates = RATES.filter((r) => r <= props.maxRate);

  return (
    <div>
      <div
        className="relative overflow-hidden rounded-card bg-ink"
        onContextMenu={(e) => e.preventDefault()}
      >
        <video
          ref={video}
          src={props.src}
          controls
          playsInline
          preload="metadata"
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          className="aspect-video w-full bg-black"
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (props.startAt > 0 && props.startAt < (el.duration || props.durationSeconds) - 2)
              el.currentTime = props.startAt;
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setTime(t);
            if (t <= furthest.current + 2.5 && t > furthest.current) {
              furthest.current = t;
              setFurthestShown(t);
            }
          }}
          onSeeking={(e) => {
            const el = e.currentTarget;
            if (el.currentTime > furthest.current + 1) el.currentTime = furthest.current;
          }}
          onRateChange={(e) => {
            const el = e.currentTarget;
            if (el.playbackRate > props.maxRate) el.playbackRate = props.maxRate;
          }}
          onPause={() => void beat()}
          onEnded={() => void beat()}
        />
        <span
          aria-hidden
          className={`pointer-events-none absolute ${positions[mark]} rounded bg-black/35 px-2 py-0.5 text-[11px] font-bold text-white/70 select-none`}
        >
          {props.watermark}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-cell text-ink-2">
        <span className="tabular-nums">
          {formatDuration(time)} / {formatDuration(props.durationSeconds)} · furthest point{" "}
          {formatDuration(furthestShown)} · you cannot skip ahead
        </span>
        <label className="ml-auto flex items-center gap-1.5">
          <span className="text-muted">Speed</span>
          <select
            value={rate}
            onChange={(e) => {
              const r = Number(e.target.value);
              setRate(r);
              if (video.current) video.current.playbackRate = r;
            }}
            className="h-7 rounded-control border border-line bg-card px-1.5 font-bold"
          >
            {allowedRates.map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-2">
        <ProgressBar value={percent} label="Watched" tone={watched ? "ok" : "brand"} />
        <p className="mt-1 text-[11px] text-muted" aria-live="polite">
          {watched ? "Watched. " : `${props.threshold}% needed to finish. `}
          {status === "offline"
            ? "Progress not saved, retrying when you're back online."
            : status === "saving"
              ? "Saving progress…"
              : "Progress is saved automatically."}
        </p>
      </div>
    </div>
  );
}
