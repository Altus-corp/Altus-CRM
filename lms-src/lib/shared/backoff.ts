/**
 * Retry schedule for jobs and outbound messages (05 §7): 1, 5, 15, then 60 minutes.
 * `attemptsMade` is the number of attempts already made, including the one that failed.
 */
const STEPS_MINUTES = [1, 5, 15, 60] as const;

export function retryDelayMs(attemptsMade: number): number {
  const index = Math.min(Math.max(attemptsMade, 1), STEPS_MINUTES.length) - 1;
  return (STEPS_MINUTES[index] ?? 60) * 60_000;
}

export type RetryDecision = { kind: "retry"; at: Date } | { kind: "give_up" };

export function nextRetry(attemptsMade: number, maxAttempts: number, now: Date): RetryDecision {
  if (attemptsMade >= maxAttempts) return { kind: "give_up" };
  return { kind: "retry", at: new Date(now.getTime() + retryDelayMs(attemptsMade)) };
}
