
import { atSecond } from "@mm/lib/time";

export const accounts = {
  altus: { label: "Altus", email: "manan@altuscorp.in", cap: 230, offer: "Altus OS" },
  unleashed: { label: "Unleashed", email: "mananvasa@unleashed.in", cap: 210, offer: "PSO" },
  ps: { label: "Productivity Shastra", email: "manan@productivityshastra.com", cap: 50, offer: "PSO" },
  bss: { label: "Business Scale-Up Shastra", email: "manan@businessscaleupshastra.com", cap: 50, offer: "BSS" },
} as const;

export type AccountKey = keyof typeof accounts;
export const accountKeys = Object.keys(accounts) as AccountKey[];

export function accountOf(input: string): AccountKey | null {
  const value = input.trim().toLowerCase();
  return accountKeys.find((key) => key === value || accounts[key].email === value) ?? null;
}

export function normalizeEmail(input?: string): string {
  return (input ?? "").trim().toLowerCase();
}
export const emailPattern = /^[^\s@]+@[^\s@]+$/;
export const legacyListPattern = /^[a-zA-Z0-9_-]{1,120}$/;
export const legacyIdPattern = /^[a-zA-Z0-9_-]{1,120}$/;

export function listIdentity(input: string) {
  const list = input.split(/[\\/]/).at(-1)!.replace(/\.csv$/i, "").replace(/^sent_log_/, "");
  const step = list.startsWith("fu1_") ? 2 : list.startsWith("fu2_") ? 3 : 1;
  const plainList = list.replace(/^fu[12]_/, "");
  const account = accountKeys.find((key) => plainList.endsWith("_" + key))
    ?? (/^batch[123]$/.test(plainList) ? "altus" : null)
    ?? (plainList === "batch4" || plainList === "unleashed_sent_log" ? "unleashed" : null);
  if (!account || !legacyListPattern.test(list)) return null;
  const batch = /^mumbai_first_/.test(plainList) ? plainList.replace("_first", "") : plainList;
  return { list, step, account, batch };
}

export function offerOf(tag: string | null | undefined, account: AccountKey): string {
  if (/^(pso-|productivity-shastra-)/.test(tag ?? "")) return "PSO";
  if (/^(altus-os-|mumbai-)/.test(tag ?? "")) return "Altus OS";
  if ((tag ?? "").startsWith("bss-")) return "BSS";
  return accounts[account].offer;
}

export function batchName(batch: string, offer: string, account: AccountKey): string {
  const number = /^batch(\d+)/.exec(batch)?.[1];
  if (number) return `${offer} · Batch ${number}`;
  if (batch.startsWith("mumbai_") || batch === "unleashed_sent_log") return `${offer} · October outreach (${accounts[account].label})`;
  return `${accounts[account].label} · Campaign history`;
}

export const stepName = (step: number) => ["", "First email", "Follow-up 1", "Follow-up 2"][step] || "—";
export const sentKey = (when: string, list: string, id: string) => `sent:${atSecond(when)}:${list}:${id}`;

export const reportText = (input: string) => input
  .replace(/\b(password|token|api[ _-]?key|authorization|secret|credential)\b\s*(?:[:=]|\bis\b)\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1 [hidden]")
  .replace(/\bBearer\s+\S+/gi, "Bearer [hidden]");

export const gateLabel = (input: string) => ({
  worker_already_running: "Worker running",
  cap_reached: "Cap reached",
  no_approved_list: "No approved list",
  outside_window: "Outside send window",
  auth_failure: "Sign-in failed",
  needs_attention: "Needs attention",
  ambiguous_send: "Send needs confirmation",
  send_not_armed: "Sending paused",
  no_due: "No emails due",
}[input] ?? input.replace(/_/g, " "));

export const safeKeys = (values: string[]) => values.filter((value) => /^[a-z0-9_]{1,65}$/.test(value));
