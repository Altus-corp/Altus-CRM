"use client";

import { useEffect, useState } from "react";
import { Pill } from "@lms/components/ui/Pill";
import { Skeleton } from "@lms/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@lms/components/ui/States";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";
import { formatDateTime } from "@lms/lib/shared/format";
import { CHANNEL_LABELS, type ShareChannel } from "../domain/rules";

type Row = {
  linkId: string;
  person: string;
  company: string | null;
  sentAt: string;
  via: string[];
  opened: boolean;
  watchPercent: number;
  feedback: "hot" | "warm" | "cold" | null;
  stage: string;
  ambassador: string | null;
};
type Data = {
  video: { id: string; code: string; title: string };
  people: number;
  rows: Row[];
  showSender: boolean;
};

const FEEDBACK_TONE = { hot: "bad", warm: "warn", cold: "info" } as const;

/** A8 · who received one video: opened, how much they watched, feedback, lead stage. */
export function RecipientsDrawer({ videoId, onClose }: { videoId: string; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(() => {
      api<Data>(
        `/api/v1/demo-videos/${videoId}/recipients${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
        { signal: controller.signal },
      )
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          setError(e instanceof ApiError ? e.message : "Could not load the recipients.");
        });
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [videoId, q]);

  return (
    <Window
      open
      variant="drawer"
      onClose={onClose}
      title={data ? `${data.video.code} · sent to` : "Sent to"}
    >
      {error ? (
        <ErrorState body={error} />
      ) : !data ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="flex flex-col gap-3">
          <div>
            <p className="text-heading font-bold">{data.video.title}</p>
            <p className="text-cell text-ink-2">
              {data.people} {data.people === 1 ? "person" : "people"} · {data.rows.length}{" "}
              {data.rows.length === 1 ? "send" : "sends"}
            </p>
          </div>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name or company"
            aria-label="Search recipients"
            className="h-8 rounded-control border border-line bg-card px-2.5 text-cell outline-none focus:border-brand"
          />
          {data.rows.length === 0 ? (
            <EmptyState title="Not sent to anyone yet" />
          ) : (
            <ul className="divide-y divide-line-2 rounded-card border border-line">
              {data.rows.map((r) => (
                <li key={r.linkId} className="flex flex-col gap-1 px-3 py-2 text-cell">
                  <div className="flex items-start justify-between gap-2">
                    <span>
                      <span className="block font-bold">{r.person}</span>
                      {r.company && <span className="block text-ink-2">{r.company}</span>}
                    </span>
                    <span className="text-right text-[11px] text-muted">
                      {formatDateTime(r.sentAt)}
                      <span className="block">
                        {r.via.map((v) => CHANNEL_LABELS[v as ShareChannel] ?? v).join(", ")}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={r.opened ? "ok" : "neutral"}>
                      {r.opened ? `Opened · ${r.watchPercent}% watched` : "Not opened"}
                    </Pill>
                    {r.feedback && (
                      <Pill tone={FEEDBACK_TONE[r.feedback]}>
                        {r.feedback[0]?.toUpperCase()}
                        {r.feedback.slice(1)}
                      </Pill>
                    )}
                    <Pill tone="info" dot={false}>
                      {r.stage}
                    </Pill>
                    {data.showSender && r.ambassador && (
                      <span className="text-[11px] text-muted">by {r.ambassador}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Window>
  );
}
