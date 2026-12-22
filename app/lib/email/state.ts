import "server-only";
// Module bootstrap for Email Marketing: everything the screens render from. Runs only while the module is open.
import { listAccounts } from "./accounts";
import { listCampaigns } from "./campaigns";
import { EM, SYSTEM_PRODUCT_CODES } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import { appBaseUrl, getSendingMode } from "./sending";
import { listTemplates } from "./templates";
import { EMPTY_STATE, type EmailProduct, type EmailState } from "./types";
import { assignableUsers } from "./users";

export async function loadEmailState(user: EmailUser): Promise<EmailState> {
  const db = emDb();
  const base = { canManageAccounts: user.canManageAccounts, userEmail: user.email, me: { userId: user.userId, rank: user.rank, isAdmin: user.isAdmin } };
  const probe = await db.from(EM.settings).select("key, value").eq("key", "sending").maybeSingle();
  if (isMissingTable(probe.error)) return { ...EMPTY_STATE, ...base, notice: "Email Marketing tables are not installed yet. Run supabase/migrations/20261222_add_email_marketing_module.sql in Supabase." };
  let templates;
  try { templates = await listTemplates(user); }
  catch (e) { if (e instanceof EmailError && e.status === 503) return { ...EMPTY_STATE, ...base, notice: e.message }; throw e; }
  const [accounts, campaigns, products, lower] = await Promise.all([
    listAccounts(),
    listCampaigns(user),
    db.from("lead_products").select("id, code, name").eq("is_active", true).order("code")
      .then((r) => ((r.data ?? []) as EmailProduct[]).filter((p) => !(SYSTEM_PRODUCT_CODES as readonly string[]).includes(p.code.toUpperCase()))),
    assignableUsers(user),
  ]);
  const sendingMode = await getSendingMode();
  return {
    installed: true, notice: "", ...base,
    sendingEnabled: sendingMode === "live", sendingMode, appUrlSet: !!appBaseUrl(),
    // Marketing executives never see mailbox login details (they cannot manage them).
    accounts: user.canManageAccounts ? accounts : accounts.map((a) => ({ ...a, username: "", secretLast4: "", smtpHost: "", imapHost: "", statusMessage: "", inboxError: null })),
    templates, products, campaigns, assignableUsers: lower,
  };
}
