"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ExternalLink, Plus, Trash2, Video } from "lucide-react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { TextareaField, TextField } from "@lms/components/ui/Field";
import { Pill } from "@lms/components/ui/Pill";
import { useToast } from "@lms/components/ui/Toast";
import { toLocalInput } from "@lms/features/leads/components/LeadActions";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { formatDateTime } from "@lms/lib/shared/format";

export type MeetingView = {
  id: string;
  organizer: string;
  joinUrl: string | null;
  at: string;
  durationMinutes: number | null;
  status: string;
  transcriptStatus: string;
  summary: string | null;
  actionPoints: { title: string; dueAt: string; taskId?: string }[];
  canViewTranscript: boolean;
  canWriteMinutes: boolean;
};

const TRANSCRIPT_LABEL: Record<string, string> = {
  not_requested: "No transcript",
  pending: "Transcript pending",
  saved: "Transcript saved",
  unavailable: "No transcript available",
};

/** R5 meetings card: start a Meet call, then transcript and minutes per call. */
export function MeetingsPanel({
  leadId,
  meetings,
  meet,
  canStart,
}: {
  leadId: string;
  meetings: MeetingView[];
  meet: "not_configured" | "not_connected" | "ready";
  canStart: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const key = useRef(newIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<{
    joinUrl: string;
    whatsappUrl: string;
    emailQueued: boolean;
  } | null>(null);

  async function start() {
    setBusy(true);
    try {
      const r = await api<{ joinUrl: string; whatsappUrl: string; emailQueued: boolean }>(
        `/api/v1/leads/${leadId}/meetings`,
        { idempotencyKey: key.current },
      );
      key.current = newIdempotencyKey();
      setStarted(r);
      window.open(r.joinUrl, "_blank", "noopener");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not start the call.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-2 border-b border-line-2 px-3.5 py-3">
        {meet === "not_configured" ? (
          <p className="text-cell text-muted">
            <Pill tone="neutral">Not configured</Pill>{" "}
            <span className="ml-1">
              Google Meet is not set up yet, so video calls can&apos;t be started from the LMS.
            </span>
          </p>
        ) : meet === "not_connected" ? (
          <p className="text-cell text-muted">
            Connect your Google account to start video calls.{" "}
            <Link href="/profile" className="font-bold text-brand">
              Connect in My profile
            </Link>
          </p>
        ) : canStart ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={start} disabled={busy}>
              <Video aria-hidden size={14} /> {busy ? "Starting…" : "Start video call"}
            </Button>
            <span className="text-[11px] text-muted">
              Creates a Google Meet link and emails the invite. Calls are transcribed.
            </span>
          </div>
        ) : (
          <p className="text-cell text-muted">This prospect can&apos;t be contacted.</p>
        )}
        {started && (
          <div className="flex flex-wrap items-center gap-2 rounded-control bg-ok-bg p-2 text-cell text-ok-ink">
            <a
              href={started.joinUrl}
              target="_blank"
              rel="noopener"
              className="font-bold underline"
            >
              Join the call
            </a>
            <a
              href={started.whatsappUrl}
              target="_blank"
              rel="noopener"
              className={buttonClasses("secondary", "sm")}
            >
              Send link on WhatsApp
            </a>
            <span>{started.emailQueued ? "Invite emailed." : "No email on file."}</span>
          </div>
        )}
      </div>
      {meetings.length === 0 ? (
        <p className="p-3.5 text-cell text-muted">No calls yet.</p>
      ) : (
        <ul className="divide-y divide-line-2">
          {meetings.map((m) => (
            <MeetingRow key={`${m.id}-${m.status}-${m.summary ?? ""}`} m={m} />
          ))}
        </ul>
      )}
    </div>
  );
}

function MeetingRow({ m }: { m: MeetingView }) {
  const toast = useToast();
  const [transcript, setTranscript] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  async function loadTranscript() {
    try {
      const r = await api<{ text: string }>(`/api/v1/meetings/${m.id}/transcript`);
      setTranscript(r.text);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not load the transcript.");
    }
  }

  return (
    <li className="flex flex-col gap-2 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">
            {formatDateTime(m.at)}
            {m.durationMinutes !== null ? ` · ${m.durationMinutes} min` : ""}
          </p>
          <p className="text-[11px] text-muted">
            By {m.organizer} · {TRANSCRIPT_LABEL[m.transcriptStatus] ?? m.transcriptStatus}
          </p>
        </div>
        <Pill tone={m.status === "done" ? "ok" : m.status === "cancelled" ? "neutral" : "info"}>
          {m.status === "done"
            ? "Minutes written"
            : m.status === "cancelled"
              ? "Cancelled"
              : "Open"}
        </Pill>
        {m.joinUrl && m.status === "scheduled" && (
          <a
            href={m.joinUrl}
            target="_blank"
            rel="noopener"
            className={buttonClasses("ghost", "sm")}
            aria-label="Join the call"
          >
            <ExternalLink aria-hidden size={13} /> Join
          </a>
        )}
      </div>
      {m.summary && !editing && (
        <div className="rounded-control bg-page p-2 text-cell">
          <p className="whitespace-pre-wrap">{m.summary}</p>
          {m.actionPoints.length > 0 && (
            <ul className="mt-1.5 list-disc pl-4">
              {m.actionPoints.map((p) => (
                <li key={p.taskId ?? p.title}>
                  {p.taskId ? (
                    <Link href={`/tasks/${p.taskId}`} className="hover:text-brand">
                      {p.title}
                    </Link>
                  ) : (
                    p.title
                  )}{" "}
                  <span className="text-muted">· due {formatDateTime(p.dueAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {m.canViewTranscript && transcript === null && (
          <Button size="sm" variant="ghost" onClick={loadTranscript}>
            View transcript
          </Button>
        )}
        {m.canWriteMinutes && !editing && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            {m.summary ? "Edit minutes" : "Write minutes"}
          </Button>
        )}
      </div>
      {transcript !== null && (
        <pre className="max-h-72 overflow-auto rounded-control border border-line bg-page p-2 text-[11.5px] whitespace-pre-wrap">
          {transcript}
        </pre>
      )}
      {editing && <MinutesForm m={m} onDone={() => setEditing(false)} />}
    </li>
  );
}

function MinutesForm({ m, onDone }: { m: MeetingView; onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [summary, setSummary] = useState(m.summary ?? "");
  const [points, setPoints] = useState(() =>
    m.actionPoints.map((p, i) => ({
      ...p,
      key: p.taskId ?? `p-${i}`,
      dueLocal: toLocalInput(p.dueAt),
    })),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      await api(`/api/v1/meetings/${m.id}/minutes`, {
        method: "PUT",
        body: {
          summary: summary.trim(),
          actionPoints: points.map((p) => ({
            title: p.title.trim(),
            dueAt: p.dueLocal ? new Date(p.dueLocal).toISOString() : "",
            ...(p.taskId ? { taskId: p.taskId } : {}),
          })),
        },
      });
      toast.success("Minutes saved. New action points are now tasks.");
      onDone();
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-control border border-line p-3">
      <p className="text-[11px] text-muted">
        AI summary drafts are not configured. Write the summary yourself.
      </p>
      <TextareaField
        label="Summary"
        required
        rows={4}
        maxLength={10_000}
        value={summary}
        error={errors.summary}
        onChange={(e) => setSummary(e.target.value)}
      />
      <div className="flex flex-col gap-2">
        <p className="text-cell font-bold">Action points</p>
        {points.map((p, i) => (
          <div key={p.key} className="grid gap-2 md:grid-cols-[1fr_auto_auto] md:items-end">
            <TextField
              label={`Action ${i + 1}`}
              value={p.title}
              maxLength={200}
              disabled={Boolean(p.taskId)}
              error={errors[`actionPoints.${i}`]}
              onChange={(e) =>
                setPoints((prev) =>
                  prev.map((x) => (x.key === p.key ? { ...x, title: e.target.value } : x)),
                )
              }
            />
            <TextField
              label="Due"
              type="datetime-local"
              value={p.dueLocal}
              disabled={Boolean(p.taskId)}
              onChange={(e) =>
                setPoints((prev) =>
                  prev.map((x) => (x.key === p.key ? { ...x, dueLocal: e.target.value } : x)),
                )
              }
            />
            {!p.taskId && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove action ${i + 1}`}
                onClick={() => setPoints((prev) => prev.filter((x) => x.key !== p.key))}
              >
                <Trash2 aria-hidden size={13} />
              </Button>
            )}
          </div>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={points.length >= 20}
          onClick={() =>
            setPoints((prev) => [
              ...prev,
              {
                key: `new-${++seq.current}`,
                title: "",
                dueAt: "",
                dueLocal: toLocalInput(new Date(Date.now() + 86_400_000).toISOString()),
              },
            ])
          }
        >
          <Plus aria-hidden size={13} /> Add action point
        </Button>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save minutes"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
