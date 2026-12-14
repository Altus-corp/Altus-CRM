import "server-only";
import { cache } from "react";
import { mergeSettings, type Settings } from "@lms/config/settings-defaults";
import type { WorkingCalendar } from "@lms/lib/shared/dates";
import { withSystem, type Tx } from "./db";

/** Current settings (defaults merged with Admin changes). Cached per request. */
export const getSettings = cache(async (): Promise<Settings> =>
  withSystem((tx) => readSettings(tx)),
);

export async function readSettings(tx: Tx): Promise<Settings> {
  const rows = await tx.selectFrom("settings").select(["key", "value"]).execute();
  return mergeSettings(rows);
}

export async function readCalendar(tx: Tx, settings: Settings): Promise<WorkingCalendar> {
  const holidays = await tx.selectFrom("holidays").select("date").execute();
  return {
    workingDays: settings["org.working_days"],
    holidays: new Set(holidays.map((h) => toKey(h.date))),
    tz: settings["org.timezone"],
  };
}

function toKey(value: Date | string): string {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}
