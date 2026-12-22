import "server-only";
// Module bootstrap for Email Marketing: everything the screens render from. Runs only while the module is open.
import { listAccounts } from "./accounts";
import { EM } from "./config";
import { emDb, isMissingTable } from "./db";
import type { EmailUser } from "./guard";
import { listTemplates } from "./templates";
import { EMPTY_STATE, type EmailProduct, type EmailState } from "./types";

export async function loadEmailState(user: EmailUser): Promise<EmailState> {
  const db = emDb();
  const probe = await db.from(EM.settings).select("key, value").eq("key", "sending").maybeSingle();
  if (isMissingTable(probe.error)) return { ...EMPTY_STATE, canManageAccounts: user.canManageAccounts, userEmail: user.email, notice: "Email Marketing tables are not installed yet. Run supabase/migrations/20261222_add_email_marketing_module.sql in Supabase." };
  const [accounts, templates, products] = await Promise.all([
    listAccounts(),
    listTemplates(),
    db.from("lead_products").select("id, code, name").eq("is_active", true).order("code").then((r) => (r.data ?? []) as EmailProduct[]),
  ]);
  const sending = (probe.data?.value ?? {}) as { allow_send?: boolean };
  return {
    installed: true, notice: "", canManageAccounts: user.canManageAccounts, userEmail: user.email,
    sendingEnabled: sending.allow_send === true,
    // Marketing executives never see mailbox details (they cannot manage them); campaigns only need names later.
    accounts: user.canManageAccounts ? accounts : accounts.map((a) => ({ ...a, username: "", secretLast4: "", smtpHost: "", imapHost: "", statusMessage: "" })),
    templates, products,
  };
}
