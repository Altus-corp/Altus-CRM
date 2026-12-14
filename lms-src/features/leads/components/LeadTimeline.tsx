"use client";

import { useState } from "react";
import { Button } from "@lms/components/ui/Button";
import { Timeline } from "@lms/components/ui/Timeline";
import type { Tone } from "@lms/components/ui/tones";
import { api } from "@lms/lib/client/api";
import { formatDateTime } from "@lms/lib/shared/format";

export type TimelineItem = {
  id: string;
  kind: string;
  summary: string;
  at: string;
  actor: string | null;
  answers: { prompt: string; answer: string }[] | null;
};

const TONE: Record<string, Tone> = {
  created: "new",
  share: "info",
  open: "info",
  watch: "info",
  feedback: "ok",
  task_created: "pend",
  task_closed: "ok",
  call: "ok",
  whatsapp: "ok",
  email: "ok",
  meeting: "new",
  stage_change: "new",
  nurture_send: "neutral",
  nurture_state: "warn",
  dnd: "bad",
  not_interested: "bad",
  consent_withdrawn: "bad",
  stop_request: "warn",
  nudge: "neutral",
  renew_request: "warn",
  note: "neutral",
};

const FILTERS = [
  { value: "", label: "All" },
  { value: "note", label: "Notes" },
  { value: "call", label: "Calls" },
  { value: "feedback", label: "Feedback" },
  { value: "open", label: "Opens" },
  { value: "stage_change", label: "Stage" },
];

/** R3 timeline: newest first, filter by kind, 50 at a time. */
export function LeadTimeline({
  leadId,
  initial,
  more: initialMore,
}: {
  leadId: string;
  initial: TimelineItem[];
  more: boolean;
}) {
  const [kind, setKind] = useState("");
  const [items, setItems] = useState(initial);
  const [more, setMore] = useState(initialMore);
  const [busy, setBusy] = useState(false);

  async function load(nextKind: string, before?: string) {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (nextKind) qs.set("kind", nextKind);
      if (before) qs.set("before", before);
      const r = await api<{ items: TimelineItem[]; more: boolean }>(
        `/api/v1/leads/${leadId}/timeline?${qs}`,
        { method: "GET" },
      );
      setItems((prev) => (before ? [...prev, ...r.items] : r.items));
      setMore(r.more);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div role="group" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={kind === f.value}
            onClick={() => {
              setKind(f.value);
              void load(f.value);
            }}
            className={
              kind === f.value
                ? "h-7 rounded-full border border-brand bg-brand-50 px-2.5 text-cell font-bold text-brand"
                : "h-7 rounded-full border border-line bg-card px-2.5 text-cell text-ink-2 hover:bg-hover"
            }
          >
            {f.label}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <p className="text-cell text-muted">Nothing here yet.</p>
      ) : (
        <Timeline
          label="Lead timeline"
          entries={items.map((i) => ({
            id: i.id,
            tone: TONE[i.kind] ?? "neutral",
            title: i.summary,
            at: `${formatDateTime(i.at)}${i.actor ? ` · ${i.actor}` : ""}`,
            ...(i.answers?.length
              ? {
                  body: (
                    <dl className="mt-1 grid gap-0.5 text-cell">
                      {i.answers.map((a, n) => (
                        <div key={n} className="flex gap-1.5">
                          <dt className="text-muted">{a.prompt}</dt>
                          <dd className="font-bold">{a.answer}</dd>
                        </div>
                      ))}
                    </dl>
                  ),
                }
              : {}),
          }))}
        />
      )}
      {more && (
        <Button
          size="sm"
          className="mt-3"
          loading={busy}
          onClick={() => load(kind, items[items.length - 1]?.id)}
        >
          Show older
        </Button>
      )}
    </div>
  );
}
