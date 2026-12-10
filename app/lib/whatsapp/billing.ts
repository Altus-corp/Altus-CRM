import "server-only";
// Messaging spend.
//
// Honest accounting note, because this is easy to get wrong: Meta's status webhook tells us the *pricing
// category* of a conversation (marketing / utility / authentication / service) and whether it was
// billable — it does NOT tell us an amount. So every figure this module shows is OUR arithmetic over the
// rate card the user enters, which is why whatsapp_billing_transactions.is_estimated defaults to true and
// the Billing screen labels it. A row is only is_estimated = false if it came from a real Meta invoice.
import { WA } from "./config";
import { waDb } from "./db";

export type WaRate = { id: string; accountId: string | null; countryCode: string; category: string; currency: string; amount: number; effectiveFrom: string };

const today = () => new Date().toISOString().slice(0, 10);
export const normalizeCategory = (c: string) => (c || "").toLowerCase().replace(/[^a-z]/g, "") || "service";

/** The rate card rows that apply to this account: its own rows first, then the global ones
 * (whatsapp_account_id IS NULL) as the fallback. */
export async function rateCard(accountId: string): Promise<WaRate[]> {
  const { data } = await waDb().from(WA.rateCard).select("*")
    .or(`whatsapp_account_id.eq.${accountId},whatsapp_account_id.is.null`)
    .order("effective_from", { ascending: false }).limit(200);
  return (data ?? []).map((r) => ({
    id: String(r.id), accountId: (r.whatsapp_account_id as string) ?? null, countryCode: String(r.country_code || "IN"),
    category: normalizeCategory(String(r.category)), currency: String(r.currency || "INR"),
    amount: Number(r.amount ?? 0), effectiveFrom: String(r.effective_from),
  }));
}

/** Price for one message. Account-specific beats global; within a scope the newest rate that has already
 * taken effect wins. No matching rate → 0, so spend reads as 0 rather than as a made-up number. */
export function priceFrom(rates: WaRate[], category: string, countryCode = "IN") {
  const want = normalizeCategory(category);
  const day = today();
  const usable = rates.filter((r) => r.category === want && r.countryCode === countryCode && r.effectiveFrom <= day);
  const pick = usable.sort((a, b) =>
    (a.accountId ? 0 : 1) - (b.accountId ? 0 : 1) || b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return pick ? { amount: pick.amount, currency: pick.currency } : { amount: 0, currency: "INR" };
}

export async function priceFor(accountId: string, category: string, countryCode = "IN") {
  return priceFrom(await rateCard(accountId), category, countryCode);
}

/** One ledger row per billed message. Called from the status webhook (where Meta has told us the
 * category) and from the send path's estimate. Safe to call twice for the same message: the second call
 * replaces the first rather than double-counting. */
export async function recordSpend(input: {
  accountId: string; messageId: string | null; conversationId?: string | null; campaignId?: string | null;
  category: string; amount: number; currency?: string; isEstimated?: boolean; day?: string;
}) {
  const db = waDb();
  const row = {
    whatsapp_account_id: input.accountId, message_id: input.messageId, conversation_id: input.conversationId ?? null,
    campaign_id: input.campaignId ?? null, category: normalizeCategory(input.category),
    currency: input.currency ?? "INR", amount: input.amount,
    is_estimated: input.isEstimated ?? true, billed_on: input.day ?? today(),
  };
  if (input.messageId) {
    const { data } = await db.from(WA.billing).select("id").eq("message_id", input.messageId).limit(1);
    if (data?.length) { await db.from(WA.billing).update(row).eq("id", data[0].id); return; }
  }
  await db.from(WA.billing).insert(row);
}

export async function saveRate(input: { accountId: string | null; countryCode: string; category: string; currency: string; amount: number; effectiveFrom: string }) {
  await waDb().from(WA.rateCard).insert({
    whatsapp_account_id: input.accountId, country_code: input.countryCode.toUpperCase().slice(0, 2),
    category: normalizeCategory(input.category), currency: input.currency.toUpperCase().slice(0, 3),
    amount: input.amount, effective_from: input.effectiveFrom || today(),
  });
}

export const deleteRate = async (id: string, accountId: string) =>
  waDb().from(WA.rateCard).delete().eq("id", id).eq("whatsapp_account_id", accountId);
