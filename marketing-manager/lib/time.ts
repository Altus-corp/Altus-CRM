
const localTimestamp = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/i;
const istDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});
const dayMs = 86_400_000;

export function dateIsValid(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().startsWith(day);
}

export function asUtc(value: unknown): string | null {
  if (typeof value !== "string" || !localTimestamp.test(value) || !dateIsValid(value.slice(0, 10))) return null;
  const iso = value.replace(" ", "T");
  const input = iso.length === 10 ? `${iso}T00:00:00+05:30`
    : /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : `${iso}+05:30`;
  const date = new Date(input);
  return Number.isFinite(+date) ? date.toISOString() : null;
}

export function atSecond(value: string): string {
  return value.slice(0, 19) + "Z";
}

export function istDay(value: string | Date): string {
  return istDayFormat.format(new Date(value));
}

export function nextDay(day: string): string {
  return new Date(+new Date(`${day}T00:00:00Z`) + dayMs).toISOString().slice(0, 10);
}

export function followUpDue(first: string | null, previous: string | null, afterFirst: number, afterPrevious = 0) {
  if (!first || (afterPrevious > 0 && !previous)) return null;
  const earliest = +new Date(first) + afterFirst * dayMs;
  const next = previous ? +new Date(previous) + afterPrevious * dayMs : earliest;
  return new Date(Math.max(earliest, next)).toISOString();
}

const istDateTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
const istClock = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});
export function formatIst(value?: string | null, timeOnly = false): string {
  if (!value || !Number.isFinite(+new Date(value))) return "—";
  return `${(timeOnly ? istClock : istDateTime).format(new Date(value))} IST`;
}
