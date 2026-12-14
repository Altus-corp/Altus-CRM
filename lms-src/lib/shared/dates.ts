/**
 * Calendar arithmetic in the organisation's time zone (Asia/Kolkata by default).
 *
 * Dates without a time are plain "YYYY-MM-DD" strings (a `DateKey`), which avoids the
 * classic off-by-one bugs of JavaScript Date in UTC. Instants are Date objects.
 * India has no daylight saving, but the helpers go through Intl so another zone works.
 */

export type DateKey = string; // YYYY-MM-DD

export const DEFAULT_TZ = "Asia/Kolkata";

const keyFormatters = new Map<string, Intl.DateTimeFormat>();
function keyFormatter(tz: string): Intl.DateTimeFormat {
  let f = keyFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    keyFormatters.set(tz, f);
  }
  return f;
}

/** The calendar date of `instant` in `tz`. */
export function dateKey(instant: Date, tz = DEFAULT_TZ): DateKey {
  return keyFormatter(tz).format(instant);
}

export function isDateKey(value: string): value is DateKey {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function addDays(key: DateKey, days: number): DateKey {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: DateKey, b: DateKey): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(key: DateKey): number {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

/** Offset of `tz` from UTC at `instant`, in minutes (330 for IST). */
export function tzOffsetMinutes(instant: Date, tz = DEFAULT_TZ): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/** The instant at `hh:mm` local time on `key` in `tz`. */
export function atLocalTime(key: DateKey, hhmm: string, tz = DEFAULT_TZ): Date {
  const [h = "0", m = "0"] = hhmm.split(":");
  const guess = new Date(`${key}T${h.padStart(2, "0")}:${m.padStart(2, "0")}:00Z`);
  const offset = tzOffsetMinutes(guess, tz);
  return new Date(guess.getTime() - offset * 60_000);
}

/** Local "HH:MM" of an instant. */
export function localTime(instant: Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
}

export type WorkingCalendar = {
  /** Weekdays that are working days (0 = Sunday). AMB-34 default: Monday–Saturday. */
  workingDays: readonly number[];
  holidays: ReadonlySet<DateKey>;
  tz: string;
};

export function isWorkingDay(key: DateKey, cal: WorkingCalendar): boolean {
  return cal.workingDays.includes(weekday(key)) && !cal.holidays.has(key);
}

/** First working day strictly after the local date of `from`. */
export function nextWorkingDay(from: Date, cal: WorkingCalendar): DateKey {
  let key = addDays(dateKey(from, cal.tz), 1);
  for (let i = 0; i < 60 && !isWorkingDay(key, cal); i += 1) key = addDays(key, 1);
  return key;
}

/**
 * F6.14: a demo follow-up is due the next working day at 12:00 (setting).
 * R4: a requested call is due within N hours (setting, default 2).
 */
export function followUpDueAt(
  createdAt: Date,
  cal: WorkingCalendar,
  opts: { dueHour: number; callRequested: boolean; callWithinHours: number },
): Date {
  if (opts.callRequested) return new Date(createdAt.getTime() + opts.callWithinHours * 3_600_000);
  const day = nextWorkingDay(createdAt, cal);
  return atLocalTime(day, `${String(opts.dueHour).padStart(2, "0")}:00`, cal.tz);
}
