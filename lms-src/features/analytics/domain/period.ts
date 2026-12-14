import {
  addDays,
  atLocalTime,
  daysBetween,
  isDateKey,
  weekday,
  type DateKey,
} from "@lms/lib/shared/dates";

/**
 * Dashboard periods (08 conventions): a range of whole days in the organisation's time zone,
 * inclusive. Week starts on Monday; month and quarter are calendar ones. SQL uses the
 * half-open instant range [start, end).
 */
export const PERIOD_KINDS = ["week", "month", "quarter", "custom"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export type Period = {
  kind: PeriodKind;
  from: DateKey;
  to: DateKey;
  label: string;
};

const MAX_CUSTOM_DAYS = 366;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number): DateKey => `${y}-${pad(m)}-${pad(d)}`;
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function short(key: DateKey): string {
  const [, m, d] = key.split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]}`;
}

/** Monday of the week containing `key` (weekday: 0 = Sunday). */
export function weekStart(key: DateKey): DateKey {
  return addDays(key, -((weekday(key) + 6) % 7));
}

export function resolvePeriod(
  input: { period?: string | undefined; from?: string | undefined; to?: string | undefined },
  today: DateKey,
): Period {
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (input.period === "custom" && input.from && input.to) {
    const { from, to } = input;
    if (isDateKey(from) && isDateKey(to) && from <= to && daysBetween(from, to) < MAX_CUSTOM_DAYS) {
      return { kind: "custom", from, to, label: `${short(from)} – ${short(to)} ${to.slice(0, 4)}` };
    }
  }
  if (input.period === "week") {
    const from = weekStart(today);
    return { kind: "week", from, to: addDays(from, 6), label: `Week of ${short(from)}` };
  }
  if (input.period === "quarter") {
    const q = Math.floor((m - 1) / 3);
    const first = q * 3 + 1;
    return {
      kind: "quarter",
      from: ymd(y, first, 1),
      to: ymd(y, first + 2, lastDayOfMonth(y, first + 2)),
      label: `Q${q + 1} ${y}`,
    };
  }
  return {
    kind: "month",
    from: ymd(y, m, 1),
    to: ymd(y, m, lastDayOfMonth(y, m)),
    label: `${MONTHS[m - 1]} ${y}`,
  };
}

/** The full Monday–Sunday week before the one containing `today` (weekly reports). */
export function previousWeek(today: DateKey): Period {
  const from = addDays(weekStart(today), -7);
  return { kind: "custom", from, to: addDays(from, 6), label: `Week of ${short(from)}` };
}

/** The half-open instant range [start, end) for SQL. */
export function periodBounds(p: Pick<Period, "from" | "to">, tz: string) {
  return {
    start: atLocalTime(p.from, "00:00", tz),
    end: atLocalTime(addDays(p.to, 1), "00:00", tz),
  };
}

/** Percent floored to a whole number; null ("—") when the denominator is 0 (08 conventions). */
export const pct = (num: number, den: number): number | null =>
  den > 0 ? Math.floor((num / den) * 100) : null;

export type LeaderRow = {
  id: string;
  name: string;
  meetings: number;
  feedback: number;
  won: number;
};

/**
 * Leaderboard order (08 §5, AMB-29): meetings, then leads with feedback, then won; ties by
 * name so the order is stable. Raw sends never rank anyone.
 */
export function rankLeaders<T extends LeaderRow>(rows: T[]): (T & { rank: number })[] {
  return [...rows]
    .sort(
      (a, b) =>
        b.meetings - a.meetings ||
        b.feedback - a.feedback ||
        b.won - a.won ||
        a.name.localeCompare(b.name),
    )
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Week columns (Monday dates) covering a period, for the video × week matrix. */
export function weeksIn(p: Pick<Period, "from" | "to">): DateKey[] {
  const out: DateKey[] = [];
  for (let w = weekStart(p.from); w <= p.to; w = addDays(w, 7)) out.push(w);
  return out;
}
