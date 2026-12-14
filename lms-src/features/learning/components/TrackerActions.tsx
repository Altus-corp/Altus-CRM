"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, Pencil, XCircle } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { TextField, TextareaField } from "@lms/components/ui/Field";
import { Skeleton } from "@lms/components/ui/Skeleton";
import { ErrorState } from "@lms/components/ui/States";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

/** R6 ✎: change one assignment's target date (logged; the ideal date never changes). */
export function TargetDateEdit({
  assignmentId,
  value,
  label,
  overridden,
  canEdit,
}: {
  assignmentId: string;
  value: string;
  label: string;
  overridden: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(value);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  if (!canEdit) return <span className={cn(overridden && "font-bold")}>{label}</span>;

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/v1/tracker/assignments/${assignmentId}/target-date`, {
        method: "PATCH",
        body: { targetDate: date },
      });
      toast.success("Target date changed");
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? (e.field("targetDate") ?? e.message) : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDate(value);
          setOpen(true);
        }}
        className={cn("inline-flex items-center gap-1 hover:text-brand", overridden && "font-bold")}
        aria-label={`Change target date, now ${label}`}
      >
        {label}
        <Pencil aria-hidden size={11} className="text-muted" />
      </button>
      <Window
        open={open}
        onClose={() => setOpen(false)}
        title="Change target date"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={save}>
              Save
            </Button>
          </>
        }
      >
        <p className="mb-3 text-cell text-ink-2">
          Delay is counted from the target date. The ideal date stays as it is, and the change is
          logged.
        </p>
        <TextField
          label="Target date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          error={error}
        />
      </Window>
    </>
  );
}

type Attempts = {
  ambassadorName: string;
  videoTitle: string;
  passPercent: number;
  bestAttemptId: string | null;
  grants: { created_at: string; reason: string | null; full_name: string }[];
  attempts: {
    id: string;
    attemptNo: number;
    submittedAt: string | null;
    score: number | null;
    passed: boolean | null;
    questions: { prompt: string; isCorrect: boolean; given: string[]; correct: string[] }[];
  }[];
};

/** R7: an Ambassador's FAQ attempts for one video, with "one more attempt" and coaching. */
export function FaqDrawer({ assignmentId, label }: { assignmentId: string; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Attempts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"grant" | "coach" | null>(null);

  async function load() {
    setError(null);
    try {
      setData(await api<Attempts>(`/api/v1/tracker/assignments/${assignmentId}/faq-attempts`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load the attempts.");
    }
  }

  async function act(kind: "grant" | "coach") {
    setBusy(kind);
    try {
      if (kind === "grant") {
        await api(`/api/v1/tracker/assignments/${assignmentId}/faq-grants`, {
          body: reason.trim() ? { reason: reason.trim() } : {},
        });
        toast.success("One more attempt allowed. The Ambassador has been told.");
        setReason("");
      } else {
        await api(`/api/v1/tracker/assignments/${assignmentId}/coaching-task`, { body: {} });
        toast.success("Coaching task added to your tasks.");
      }
      await load();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <button
        type="button"
        className="font-bold text-ink hover:text-brand"
        onClick={() => {
          setOpen(true);
          void load();
        }}
      >
        {label}
      </button>
      <Window open={open} onClose={() => setOpen(false)} variant="drawer" title="FAQ attempts">
        {error ? (
          <ErrorState body={error} />
        ) : !data ? (
          <Skeleton className="h-48" />
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-heading font-bold">{data.ambassadorName}</p>
              <p className="text-cell text-ink-2">
                {data.videoTitle} · pass mark {data.passPercent}%
              </p>
            </div>
            {data.attempts.length === 0 && (
              <p className="text-cell text-muted">No attempts submitted yet.</p>
            )}
            {data.attempts.map((a) => (
              <section key={a.id} className="rounded-card border border-line">
                <header className="flex items-center justify-between border-b border-line-2 px-3 py-2 text-cell">
                  <span className="font-bold">
                    Attempt {a.attemptNo}
                    {a.id === data.bestAttemptId && (
                      <span className="ml-1.5 text-[11px] font-normal text-muted">best</span>
                    )}
                  </span>
                  <span className={cn("font-bold", a.passed ? "text-ok-ink" : "text-bad-ink")}>
                    {a.score === null
                      ? "not submitted"
                      : `${a.score}% · ${a.passed ? "passed" : "below pass"}`}
                  </span>
                </header>
                <ul className="divide-y divide-line-2">
                  {a.questions.map((q, i) => (
                    <li key={i} className="flex gap-2 px-3 py-2 text-cell">
                      {q.isCorrect ? (
                        <CheckCircle2
                          aria-label="Correct"
                          size={15}
                          className="mt-0.5 shrink-0 text-ok-dot"
                        />
                      ) : (
                        <XCircle
                          aria-label="Wrong"
                          size={15}
                          className="mt-0.5 shrink-0 text-bad-dot"
                        />
                      )}
                      <span>
                        <span className="block">{q.prompt}</span>
                        <span className="block text-[11px] text-muted">
                          Answered: {q.given.length ? q.given.join(", ") : "—"}
                          {!q.isCorrect && ` · Right: ${q.correct.join(", ")}`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {data.grants.length > 0 && (
              <p className="text-[11px] text-muted">
                Extra attempts allowed:{" "}
                {data.grants
                  .map((g) => `${g.full_name}${g.reason ? ` (${g.reason})` : ""}`)
                  .join("; ")}
              </p>
            )}
            <div className="flex flex-col gap-2 border-t border-line-2 pt-3">
              <TextareaField
                label="Reason for one more attempt (optional)"
                value={reason}
                maxLength={300}
                rows={2}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={busy === "grant"} onClick={() => act("grant")}>
                  Allow one more attempt
                </Button>
                <Button loading={busy === "coach"} onClick={() => act("coach")}>
                  Create coaching task
                </Button>
              </div>
            </div>
          </div>
        )}
      </Window>
    </>
  );
}
