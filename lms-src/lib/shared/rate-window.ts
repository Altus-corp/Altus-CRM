/** Pure helpers for the fixed-window rate limiter (05 §9). */

export function windowStart(now: Date, windowSeconds: number): Date {
  const size = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / size) * size);
}

export function rateDecision(
  count: number,
  limit: number,
  now: Date,
  windowSeconds: number,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const start = windowStart(now, windowSeconds);
  const resetsAt = start.getTime() + windowSeconds * 1000;
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((resetsAt - now.getTime()) / 1000)),
  };
}
