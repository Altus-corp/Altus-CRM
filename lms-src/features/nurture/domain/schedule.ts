import { addDays, atLocalTime, dateKey, weekday, type DateKey } from "@lms/lib/shared/dates";

/**
 * F9.02: when a nurture message may go out. Inside the series' send window (default
 * 10:00–19:00 local), never on a Sunday or a holiday when the series says so.
 */
export type SendRules = {
  tz: string;
  windowStart: string; // "HH:MM"
  windowEnd: string;
  skipSundays: boolean;
  skipHolidays: boolean;
  holidays: ReadonlySet<DateKey>;
};

function dayAllowed(key: DateKey, r: SendRules): boolean {
  if (r.skipSundays && weekday(key) === 0) return false;
  if (r.skipHolidays && r.holidays.has(key)) return false;
  return true;
}

/** True when a message may be sent at `at`. */
export function canSendAt(at: Date, r: SendRules): boolean {
  const key = dateKey(at, r.tz);
  if (!dayAllowed(key, r)) return false;
  return (
    at.getTime() >= atLocalTime(key, r.windowStart, r.tz).getTime() &&
    at.getTime() < atLocalTime(key, r.windowEnd, r.tz).getTime()
  );
}

/** The first moment at or after `from` when a message may be sent. */
export function nextAllowed(from: Date, r: SendRules): Date {
  let key = dateKey(from, r.tz);
  for (let i = 0; i < 120; i += 1, key = addDays(key, 1)) {
    if (!dayAllowed(key, r)) continue;
    const start = atLocalTime(key, r.windowStart, r.tz);
    const end = atLocalTime(key, r.windowEnd, r.tz);
    if (from.getTime() < start.getTime()) return start;
    if (from.getTime() < end.getTime()) return from;
  }
  return from; // misconfigured calendar: don't stall the series forever
}

/** When step N is due: `dayOffset` days after the run started, moved into the window. */
export function stepDueAt(startedAt: Date, dayOffset: number, r: SendRules): Date {
  return nextAllowed(new Date(startedAt.getTime() + dayOffset * 86_400_000), r);
}
