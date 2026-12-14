"use client";

import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { ErrorState } from "@lms/components/ui/States";
import { Skeleton } from "@lms/components/ui/Skeleton";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

type Question = {
  id: string;
  type: "single" | "multiple" | "true_false";
  prompt: string;
  options: { id: string; label: string }[];
};
type Attempt = {
  attemptId: string;
  attemptNo: number;
  attemptsAllowed: number;
  passPercent: number;
  watchPercent: number;
  videoTitle: string;
  questions: Question[];
};
type Result = {
  passed: boolean;
  completed: boolean;
  attemptsLeft: number;
  score: number | null;
  questions: {
    questionId: string;
    prompt: string;
    isCorrect: boolean;
    selected: string[];
    correctOptionIds: string[] | null;
    explanation: string | null;
  }[];
  nextVideo: { id: string; title: string } | null;
};

export function FaqForm({ videoId }: { videoId: string }) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());

  const [loadCount, setLoadCount] = useState(0);

  useEffect(() => {
    let live = true;
    api<Attempt>(`/api/v1/me/learning/${videoId}/faq-attempts`, { body: {} }).then(
      (next) => {
        if (!live) return;
        key.current = newIdempotencyKey();
        setAttempt(next);
      },
      (e: unknown) => {
        if (!live) return;
        setAttempt(null);
        setError(
          e instanceof ApiError ? e : new ApiError(0, "ERROR", "Could not load the questions."),
        );
      },
    );
    return () => {
      live = false;
    };
  }, [videoId, loadCount]);

  function start() {
    setError(null);
    setResult(null);
    setAnswers({});
    setLoadCount((n) => n + 1);
  }

  async function submit() {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    try {
      setResult(
        await api<Result>(
          `/api/v1/me/learning/${videoId}/faq-attempts/${attempt.attemptId}/submit`,
          {
            body: { answers },
            idempotencyKey: key.current,
          },
        ),
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }

  if (error && !attempt) {
    return (
      <ErrorState
        title={
          error.code === "FAQ_LOCKED"
            ? "Questions are locked"
            : error.code === "NO_ATTEMPTS_LEFT"
              ? "No attempts left"
              : "Couldn't load the questions"
        }
        body={error.message}
        action={
          <Link href={`/learning/${videoId}`} className={buttonClasses("secondary")}>
            Back to the video
          </Link>
        }
      />
    );
  }
  if (!attempt) return <Skeleton className="h-64" />;

  if (result) {
    const opt = (q: Question | undefined, id: string) =>
      q?.options.find((o) => o.id === id)?.label ?? "";
    return (
      <div className="flex flex-col gap-3">
        <div
          role="status"
          className={cn(
            "rounded-card border p-4",
            result.passed
              ? "border-ok-line bg-ok-bg text-ok-ink"
              : "border-warn-line bg-warn-bg text-warn-ink",
          )}
        >
          <p className="text-heading font-bold">
            {result.passed
              ? "Well done, you passed."
              : result.attemptsLeft > 0
                ? "Let's try once more."
                : "That was your last attempt."}
            {result.score !== null && <span className="ml-1">Score: {result.score}%</span>}
          </p>
          <p className="mt-1 text-cell">
            {result.completed
              ? result.nextVideo
                ? `This video is complete. “${result.nextVideo.title}” is now in Up next.`
                : "This video is complete. You've finished every video in your path."
              : result.attemptsLeft > 0
                ? `Rewatch the parts you missed, then try again. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? "" : "s"} left.`
                : "Your Sales Executive has been told and will help you with this video."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {result.nextVideo && (
              <Link href={`/learning/${result.nextVideo.id}`} className={buttonClasses("primary")}>
                Next video
              </Link>
            )}
            {!result.passed && result.attemptsLeft > 0 && (
              <>
                <Link href={`/learning/${videoId}`} className={buttonClasses("secondary")}>
                  Rewatch the video
                </Link>
                <Button onClick={start}>Try again</Button>
              </>
            )}
            <Link href="/learning" className={buttonClasses("ghost")}>
              My learning
            </Link>
          </div>
        </div>
        <ol className="flex flex-col gap-2">
          {result.questions.map((r, i) => {
            const q = attempt.questions.find((x) => x.id === r.questionId);
            return (
              <li key={r.questionId} className="rounded-card border border-line bg-card p-3">
                <p className="flex items-start gap-2 text-body font-bold">
                  {r.isCorrect ? (
                    <CheckCircle2 aria-hidden size={16} className="mt-0.5 shrink-0 text-ok-ink" />
                  ) : (
                    <XCircle aria-hidden size={16} className="mt-0.5 shrink-0 text-bad-ink" />
                  )}
                  <span>
                    {i + 1}. {r.prompt}{" "}
                    <span className="sr-only">{r.isCorrect ? "(right)" : "(wrong)"}</span>
                  </span>
                </p>
                <p className="mt-1 ml-6 text-cell text-ink-2">
                  Your answer: {r.selected.map((id) => opt(q, id)).join(", ") || "—"}
                </p>
                {r.correctOptionIds && !r.isCorrect && (
                  <p className="mt-0.5 ml-6 text-cell text-ok-ink">
                    Right answer: {r.correctOptionIds.map((id) => opt(q, id)).join(", ")}
                  </p>
                )}
                {r.explanation && <p className="mt-1 ml-6 text-cell text-muted">{r.explanation}</p>}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  const unanswered = attempt.questions.filter((q) => !answers[q.id]?.length);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-3"
    >
      <p className="text-cell text-ink-2">
        You watched {attempt.watchPercent}% of “{attempt.videoTitle}”. Attempt {attempt.attemptNo}{" "}
        of {attempt.attemptsAllowed}.
      </p>
      {attempt.questions.map((q, i) => (
        <fieldset key={q.id} className="rounded-card border border-line bg-card p-3">
          <legend className="sr-only">Question {i + 1}</legend>
          <p className="text-body font-bold">
            {i + 1}. {q.prompt}
          </p>
          <p className="mb-2 text-[11px] text-muted">
            {q.type === "multiple" ? "Pick all that apply." : "Pick one."}
          </p>
          <div className="flex flex-col gap-1.5">
            {q.options.map((o) => {
              const checked = answers[q.id]?.includes(o.id) ?? false;
              return (
                <label
                  key={o.id}
                  className={cn(
                    "flex min-h-9 cursor-pointer items-center gap-2 rounded-control border px-2.5 py-1.5 text-body",
                    checked ? "border-brand bg-brand-50" : "border-line hover:bg-hover",
                  )}
                >
                  <input
                    type={q.type === "multiple" ? "checkbox" : "radio"}
                    name={q.id}
                    checked={checked}
                    onChange={(e) =>
                      setAnswers((a) => ({
                        ...a,
                        [q.id]:
                          q.type === "multiple"
                            ? e.target.checked
                              ? [...(a[q.id] ?? []), o.id]
                              : (a[q.id] ?? []).filter((x) => x !== o.id)
                            : [o.id],
                      }))
                    }
                    className="accent-brand"
                  />
                  {o.label}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {error && (
        <p role="alert" className="text-cell text-bad-ink">
          {error.message}
        </p>
      )}
      <div className="rounded-card border border-line bg-page p-3 text-cell text-ink-2">
        <b className="text-ink">After you submit:</b> you&apos;ll see which answers were right, with
        a short explanation. Pass mark {attempt.passPercent}%.
      </div>
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        disabled={unanswered.length > 0}
        className="self-start"
      >
        {unanswered.length > 0 ? `Answer ${unanswered.length} more` : "Submit answers"}
      </Button>
    </form>
  );
}
