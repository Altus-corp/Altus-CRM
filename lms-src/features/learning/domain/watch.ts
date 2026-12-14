/**
 * Watch tracking rule (05 §6), shared by the Ambassador player and the prospect page.
 * Pure: the service loads the row (locked), calls this, and writes the result.
 *
 * Guarantees:
 * - Progress never goes backwards, even with late or reordered heartbeats.
 * - The furthest point can't grow faster than real time × the max counted speed (+2 s).
 * - A modified client can't claim more than that, or skip ahead for credit.
 * It can't prove a human was watching (stated in the README).
 */

export type WatchState = {
  furthestSecond: number;
  lastPosition: number;
  watchPercent: number;
  lastSeq: number;
  lastAcceptedAt: Date | null;
  watchedOn: Date | null;
};

export type Heartbeat = {
  seq: number;
  /** Current playback position reported by the client (seconds). */
  position: number;
  /** Furthest point the client believes it reached (seconds). */
  furthest: number;
};

export type WatchUpdate = {
  accepted: boolean;
  state: WatchState;
  /** True on the heartbeat that first crosses the threshold (emit "watched"). */
  becameWatched: boolean;
};

export type WatchRules = {
  durationSeconds: number;
  maxRate: number;
  thresholdPercent: number;
  /** First heartbeat of a session may claim this much without a previous accepted time. */
  firstBeatAllowanceSeconds?: number;
};

export function computeWatchUpdate(
  old: WatchState,
  beat: Heartbeat,
  now: Date,
  rules: WatchRules,
): WatchUpdate {
  if (!Number.isFinite(beat.seq) || beat.seq <= old.lastSeq) {
    return { accepted: false, state: old, becameWatched: false };
  }
  const duration = Math.max(1, Math.floor(rules.durationSeconds));
  const elapsedSeconds = old.lastAcceptedAt
    ? Math.max(0, (now.getTime() - old.lastAcceptedAt.getTime()) / 1000)
    : (rules.firstBeatAllowanceSeconds ?? 12);
  const budget = Math.ceil(elapsedSeconds * rules.maxRate) + 2;

  const reported = clamp(Math.floor(finiteOr(beat.furthest, 0)), 0, duration);
  const candidate = Math.min(reported, duration, old.furthestSecond + budget);
  const furthest = Math.max(old.furthestSecond, candidate);
  const watchPercent = Math.min(100, Math.floor((furthest / duration) * 100));
  const lastPosition = clamp(Math.floor(finiteOr(beat.position, 0)), 0, furthest);

  const crossed = watchPercent >= rules.thresholdPercent;
  const becameWatched = crossed && old.watchedOn === null;
  return {
    accepted: true,
    becameWatched,
    state: {
      furthestSecond: furthest,
      lastPosition,
      watchPercent,
      lastSeq: beat.seq,
      lastAcceptedAt: now,
      watchedOn: old.watchedOn ?? (crossed ? now : null),
    },
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function finiteOr(n: number, fallback: number): number {
  return Number.isFinite(n) ? n : fallback;
}

/** "mm:ss" (or "h:mm:ss") for lengths and resume points. */
export function formatDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds))
    return "—";
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
