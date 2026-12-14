/**
 * Display formatting shared by server and client (01 §2.2). Asia/Kolkata and en-IN by
 * default: dates as 06-Nov-2026 in tables, 06 Nov in compact cells, numbers as 1,24,000.
 */

export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function partsIn(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return { day: get("day"), month: MONTHS[Number(get("month")) - 1] ?? "", year: get("year") };
}

/** 06-Nov-2026 */
export function formatDate(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const { day, month, year } = partsIn(date, timeZone);
  return `${day}-${month}-${year}`;
}

/** 06 Nov */
export function formatShortDate(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const { day, month } = partsIn(date, timeZone);
  return `${day} ${month}`;
}

/** 1,24,000 */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-IN").format(value);
}

/** Whole-number percentage, floored; "—" when the denominator is 0 (08 conventions). */
export function formatPercent(numerator: number, denominator: number): string {
  if (denominator === 0) return "—";
  return `${Math.floor((numerator / denominator) * 100)}%`;
}

/** Two-letter initials for avatars. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

/** "2026-11-06" (a calendar date) → 06-Nov-2026, without time-zone shifts. */
export function formatDateKey(key: string | null | undefined): string {
  if (!key) return "—";
  const [y, m, d] = key.split("-");
  return `${d}-${MONTHS[Number(m) - 1] ?? ""}-${y}`;
}

/** "2026-11-06" → 06 Nov */
export function formatShortDateKey(key: string | null | undefined): string {
  if (!key) return "—";
  const [, m, d] = key.split("-");
  return `${d} ${MONTHS[Number(m) - 1] ?? ""}`;
}

/** 06-Nov-2026 14:05 in IST */
export function formatDateTime(date: Date | string, timeZone = DEFAULT_TIME_ZONE): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return `${formatDate(d, timeZone)} ${time}`;
}

/** "3 h ago", "2 d ago" for ages (R1 oldest follow-up, notifications). */
export function formatAge(date: Date | string, now = new Date()): string {
  const ms = now.getTime() - (typeof date === "string" ? new Date(date) : date).getTime();
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}
