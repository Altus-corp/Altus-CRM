import "server-only";
// Reading and saving the LMS rules (public.lms_settings, one row) and their change log.
import { isMissingTable, lmsDb } from "./db";
import { RULE_DEFS, LMS_FEATURES, LMS_ROLES, sanitizeLmsSettings, type LmsSettings } from "./config";

export type LmsSettingsState = { ready: boolean; settings: LmsSettings; updatedAt: string | null; updatedBy: string | null };

/** The current rules, merged over the defaults. `ready` is false until the foundation migration has run;
 * the defaults are still returned so callers can keep working. */
export async function loadLmsSettings(): Promise<LmsSettingsState> {
  const { data, error } = await lmsDb().from("lms_settings").select("value, updated_at, updated_by").eq("id", 1).maybeSingle();
  if (isMissingTable(error)) return { ready: false, settings: sanitizeLmsSettings({}), updatedAt: null, updatedBy: null };
  if (error) throw new Error("LMS rules could not be read.");
  return { ready: true, settings: sanitizeLmsSettings(data?.value ?? {}), updatedAt: data?.updated_at ?? null, updatedBy: data?.updated_by ?? null };
}

export type LmsSettingsChange = { key: string; old: unknown; next: unknown };

/** Every key whose value differs between two (already sanitized) settings objects, named as the screen
 * names them ("access.demo_send.ambassador", "rules.watchPct"). */
export function diffLmsSettings(before: LmsSettings, after: LmsSettings): LmsSettingsChange[] {
  const out: LmsSettingsChange[] = [];
  for (const f of LMS_FEATURES) for (const r of LMS_ROLES) {
    if (before.access[f.k][r] !== after.access[f.k][r]) out.push({ key: `access.${f.k}.${r}`, old: before.access[f.k][r], next: after.access[f.k][r] });
  }
  for (const d of RULE_DEFS) if (before.rules[d.k] !== after.rules[d.k]) out.push({ key: `rules.${d.k}`, old: before.rules[d.k], next: after.rules[d.k] });
  return out;
}

/** Saves the rules and writes one log row per changed value. Returns how many values changed. */
export async function saveLmsSettings(userId: string, next: unknown): Promise<number> {
  const db = lmsDb();
  const current = await loadLmsSettings();
  if (!current.ready) throw new Error("Run supabase/migrations/20261223_lms_foundation.sql first.");
  const clean = sanitizeLmsSettings(next);
  const changes = diffLmsSettings(current.settings, clean);
  if (!changes.length) return 0;
  const now = new Date().toISOString();
  const { error } = await db.from("lms_settings").upsert({ id: 1, value: clean, updated_by: userId, updated_at: now });
  if (error) throw new Error("LMS rules could not be saved.");
  const { error: logError } = await db.from("lms_settings_log").insert(changes.map((c) => ({ setting_key: c.key, old_value: c.old ?? null, new_value: c.next ?? null, changed_by: userId, changed_at: now })));
  if (logError) throw new Error("The rules were saved, but the change log could not be written.");
  return changes.length;
}

export type LmsSettingsLogRow = { id: string; key: string; old: unknown; next: unknown; by: string | null; at: string };
export async function loadLmsSettingsLog(limit = 200): Promise<LmsSettingsLogRow[]> {
  const { data, error } = await lmsDb().from("lms_settings_log").select("id, setting_key, old_value, new_value, changed_by, changed_at").order("changed_at", { ascending: false }).limit(limit);
  if (isMissingTable(error)) return [];
  if (error) throw new Error("The rules history could not be read.");
  return (data ?? []).map((r) => ({ id: String(r.id), key: String(r.setting_key), old: r.old_value, next: r.new_value, by: r.changed_by ? String(r.changed_by) : null, at: String(r.changed_at) }));
}
