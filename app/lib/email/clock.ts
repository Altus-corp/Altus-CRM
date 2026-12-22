// Time-zone arithmetic for send windows and daily caps. Every mailbox has its own window and time zone
// (email_accounts.send_window_start / _end / timezone, default 11:30–19:30 Asia/Kolkata).
const fmt = new Map<string, Intl.DateTimeFormat>();
function parts(d: Date, tz: string) {
  let f = fmt.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }); }
    catch { f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }); }
    fmt.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Local calendar date (YYYY-MM-DD) and clock (HH:MM) of `d` in `tz`. */
export function localNow(d: Date, tz: string) {
  const p = parts(d, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, hhmm: `${pad(p.h)}:${pad(p.mi)}` };
}

/** Milliseconds `tz` is ahead of UTC at instant `d` (IST = +5:30). */
function offsetMs(d: Date, tz: string) {
  const p = parts(d, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(d.getTime() / 1000) * 1000;
}

/** The UTC instant at which the local day containing `d` began in `tz`. */
export function localDayStart(d: Date, tz: string) {
  return new Date(Date.parse(localNow(d, tz).date + "T00:00:00Z") - offsetMs(d, tz));
}

export type Window = { start: string; end: string; tz: string };
const hm = (t: string) => (t || "").slice(0, 5);

export function inWindow(w: Window, d = new Date()) {
  const n = localNow(d, w.tz).hhmm;
  return n >= hm(w.start) && n < hm(w.end);
}

/** First moment at or after `from` that falls inside the window (searched in 5-minute steps, up to 8 days). */
export function nextWindowOpen(w: Window, from = new Date()) {
  if (inWindow(w, from)) return from;
  const step = 5 * 60000;
  const t0 = Math.ceil(from.getTime() / step) * step;
  for (let i = 0; i < 8 * 24 * 12; i++) { const d = new Date(t0 + i * step); if (inWindow(w, d)) return d; }
  return new Date(from.getTime() + 86400000);
}
