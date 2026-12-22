import "server-only";
// The master send switch (email_settings 'sending'). Three positions:
//   off  — the engine does nothing at all (default; the Phase 1 migration seeds allow_send=false);
//   test — the engine runs every campaign step for real (enrolments, waits, conditions, records) but no email
//          leaves the building: messages are stored with is_dry_run=true and provider 'mock';
//   live — real emails through the mailbox's SMTP.
// allow_send is kept in step with mode so anything that only reads allow_send stays correct.
import { EM } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";

export type SendingMode = "off" | "test" | "live";
export const SENDING_MODES: SendingMode[] = ["off", "test", "live"];

export async function getSendingMode(): Promise<SendingMode> {
  const { data, error } = await emDb().from(EM.settings).select("value").eq("key", "sending").maybeSingle();
  if (error) { if (isMissingTable(error)) return "off"; throw new EmailError("Could not read the send switch.", 500); }
  const v = (data?.value ?? {}) as { allow_send?: boolean; mode?: string };
  if (v.mode === "test" || v.mode === "live" || v.mode === "off") return v.mode === "live" && v.allow_send !== true ? "off" : v.mode;
  return v.allow_send === true ? "live" : "off";
}

export async function setSendingMode(user: EmailUser, mode: SendingMode): Promise<SendingMode> {
  if (!user.canManageAccounts) throw new EmailError("Only an admin or marketing manager can change the send switch.", 403);
  if (!SENDING_MODES.includes(mode)) throw new EmailError("Choose Off, Test or Live.");
  const { error } = await emDb().from(EM.settings).upsert({ key: "sending", value: { allow_send: mode === "live", mode }, updated_by: user.userId }, { onConflict: "key" });
  if (error) throw new EmailError("Could not change the send switch.", 500);
  return mode;
}

/** Public base URL of this CRM (APP_URL), used for unsubscribe links. Null when it is not set. */
export function appBaseUrl(): string | null {
  const u = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(u) ? u : null;
}
export const unsubscribeUrl = (token: string) => { const b = appBaseUrl(); return b ? `${b}/api/email/unsubscribe/${encodeURIComponent(token)}` : null; };
