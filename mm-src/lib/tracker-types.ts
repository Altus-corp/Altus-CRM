
import type { DailyReport, ReportEntry } from "@mm/lib/feed-schema";
import type { AccountKey } from "@mm/lib/legacy";

export interface SenderCard {
  key: AccountKey;
  cap: number;
  sent: number;
  remaining: number;
  lastSend: string | null;
  mode: string;
  gates: string[];
  window: string;
  restarts: number | null;
  needsAttention: boolean | null;
  lastAction: string | null;
  health: "OK" | "WARN" | "FAIL" | null;
  warnings: string[];
  bounceRate: number | null;
  optOuts: number | null;
  replies: number | null;
  contactsLeft: number | null;
  dueNow: number | null;
  daysLeft: number | null;
}

export interface DailyStat {
  day: string; account: AccountKey; cap: number; sent: number; bounced: number; replied: number;
}
export interface SendLogRow {
  day: string; account: AccountKey; sent: number; bounced: number;
}
export interface AlertRow {
  id: string; kind: string; severity: "info" | "warn" | "critical"; account: AccountKey | null;
  message: string; at: string; detail: { count?: number; rate?: number; email?: string; reason?: string; suppressedOn?: string };
}
export interface WatchdogLog {
  id: string; at: string; account: AccountKey; action: string; reason: string;
  dryRun: boolean; restarts: number | null;
}
export interface Preview {
  day: string; at: string; accounts: {
    key: AccountKey; cap: number; due: number; planned: number;
    lists: { name: string; step: number; loaded: number; due: number; planned: number; skipped: number }[];
  }[];
}
export interface TrackerData {
  capturedAt: string;
  day: string;
  source: "snapshot" | "feed" | "empty";
  senders: SenderCard[];
  daily: DailyStat[];
  sendlog: SendLogRow[];
  reportDays: string[];
  savedDays: string[];
  report: { kind: "saved" | "rebuilt"; at: string | null; data: DailyReport | null; day: string } | null;
  alerts: AlertRow[];
  watchdog: WatchdogLog[];
  preview: Preview | null;
  suppression: { total: number; missing: number; additions: ReportEntry[]; optOuts: ReportEntry[] };
  allTimeSent: number;
  tracking: { available: boolean; unmatched: number };
}
export interface BatchRow {
  key: string; name: string; step: number; account: AccountKey; offer: string; loaded: number; sent: number;
  remaining: number; dueNow: number; nextDue: string | null; lastDue: string | null;
  replied: number; bounced: number; suppressed: number; opens: number | null; clicks: number | null;
}
export interface EmailRow {
  id: string; account: AccountKey; email: string; batch: string; campaign: string; step: number; subject: string | null;
  status: string; at: string; messageId: string | null; error: string | null;
}
export interface SuppressionListRow {
  email: string; category: string; reason: string | null; at: string; remarks: string; missing: boolean;
}
export interface PageResult<T> { rows: T[]; total: number; page: number; pageSize: number }
