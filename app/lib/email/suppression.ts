import "server-only";
// Do-not-email list (email_suppression). Filled automatically by the inbox reader (bounces, opt-out replies) and the
// unsubscribe link; people can add an address by hand. Every entry carries a remark. Anyone in the module can view
// and add; only an admin or marketing manager can remove an address (that lets it be emailed again).
import { EM } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import { userNames } from "./users";

export type SuppressionCategory = "hard_bounce" | "soft_bounce_final" | "opt_out" | "not_interested" | "complaint" | "manual";
export const SUPPRESSION_CATEGORIES: SuppressionCategory[] = ["hard_bounce", "soft_bounce_final", "opt_out", "not_interested", "complaint", "manual"];
export type SuppressionEntry = { email: string; category: SuppressionCategory; remarks: string; addedAt: string; addedBy: string; leadName: string | null };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 20000;

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error)) throw new EmailError("Email Marketing tables are not installed yet. Run the Phase 1 migration in Supabase.", 503);
  throw new EmailError(`${what} failed.`, 500);
}

/** Who/what added it, in words. */
async function addedByLabels(values: string[]) {
  const ids = values.filter((v) => v.startsWith("user:")).map((v) => v.slice(5));
  const names = await userNames(ids);
  return (v: string) => v.startsWith("user:") ? names.get(v.slice(5)) ?? "CRM user"
    : v === "auto_sync" ? "Inbox check" : v === "unsubscribe_link" ? "Unsubscribe link" : v === "import" ? "Import" : v || "—";
}

export async function listSuppression(): Promise<SuppressionEntry[]> {
  const db = emDb();
  const rows: { email: string; category: SuppressionCategory; remarks: string; added_at: string; added_by: string | null; lead: { first_name: string; last_name: string | null } | null }[] = [];
  for (let from = 0; from < MAX; from += 1000) {
    const { data, error } = await db.from(EM.suppression).select("email, category, remarks, added_at, added_by, lead:leads(first_name, last_name)").order("added_at", { ascending: false }).range(from, from + 999);
    if (error) fail(error, "Reading the do-not-email list");
    rows.push(...((data ?? []) as unknown as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const label = await addedByLabels(rows.map((r) => r.added_by ?? ""));
  return rows.map((r) => ({
    email: r.email, category: r.category, remarks: r.remarks, addedAt: r.added_at, addedBy: label(r.added_by ?? ""),
    leadName: r.lead ? [r.lead.first_name, r.lead.last_name].filter(Boolean).join(" ") : null,
  }));
}

export async function addSuppression(user: EmailUser, input: { email?: string; category?: string; remarks?: string }) {
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) throw new EmailError("Enter a valid email address.");
  const category = (["manual", "not_interested", "opt_out", "complaint"] as string[]).includes(String(input.category)) ? input.category as SuppressionCategory : "manual";
  const remarks = String(input.remarks ?? "").trim();
  if (!remarks) throw new EmailError("Add a remark — why should this address not be emailed?");
  const db = emDb();
  const { data: lead } = await db.from("leads").select("id").ilike("email", email.replace(/[%_\\]/g, "\\$&")).limit(1).maybeSingle();
  const { data, error } = await db.from(EM.suppression).upsert({ email, category, remarks: remarks.slice(0, 1000), lead_id: (lead as { id: string } | null)?.id ?? null, added_by: `user:${user.userId}` }, { onConflict: "email", ignoreDuplicates: true }).select("email");
  if (error) fail(error, "Adding the address");
  if (!data?.length) throw new EmailError("That address is already on the do-not-email list.", 409);
  // Stop it right away in every campaign still emailing it.
  await db.from(EM.enrollments).update({ status: "suppressed", stopped_reason: "added to the do-not-email list", next_run_at: null }).eq("email", email).eq("status", "active");
}

export async function removeSuppression(user: EmailUser, emailRaw: string) {
  if (!user.canManageAccounts) throw new EmailError("Only an admin or marketing manager can remove an address from the do-not-email list.", 403);
  const email = String(emailRaw ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) throw new EmailError("Enter a valid email address.");
  const { data, error } = await emDb().from(EM.suppression).delete().eq("email", email).select("email");
  if (error) fail(error, "Removing the address");
  if (!data?.length) throw new EmailError("That address is not on the list.", 404);
}
