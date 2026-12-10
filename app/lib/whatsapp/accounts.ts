import "server-only";
// Account CRUD. Credentials go in encrypted and never come back out: toAccount() is the ONLY shape the
// rest of the app (and the browser) ever sees, and it has no token field at all.
import { WA } from "./config";
import { decryptToken, encryptToken, tokenLast4 } from "./crypto";
import { isMissingTable, waDb } from "./db";
import { WaError, type WaAccountRow } from "./guard";
import { explainGraphError, listWabaNumbers, verifyPhoneNumber } from "./meta-client";
import type { WaAccount, WaAccountStatus } from "./types";

export const toAccount = (r: WaAccountRow): WaAccount => ({
  id: r.id, name: r.name, wabaId: r.waba_id, phoneNumberId: r.phone_number_id,
  displayPhoneNumber: r.display_phone_number, verifiedName: r.verified_name, qualityRating: r.quality_rating,
  tokenLast4: r.token_last4, metaAppId: r.meta_app_id, description: r.description,
  isActive: r.is_active, isDefault: r.is_default, status: r.status as WaAccountStatus,
  statusMessage: r.status_message, lastVerifiedAt: r.last_verified_at, createdAt: r.created_at,
});

export async function listAccounts(): Promise<WaAccount[] | null> {
  const { data, error } = await waDb().from(WA.accounts).select("*").order("is_default", { ascending: false }).order("created_at", { ascending: true });
  if (isMissingTable(error)) return null;
  if (error) throw new WaError("WhatsApp accounts could not be read.", 500);
  return (data as WaAccountRow[]).map(toAccount);
}

/** Decrypted credentials for one account — server-internal only (send, media, template sync). */
export async function accountCredentials(row: WaAccountRow) {
  return { phoneNumberId: row.phone_number_id, wabaId: row.waba_id, token: decryptToken(row.access_token_encrypted) };
}

export type AccountInput = {
  name: string; wabaId: string; phoneNumberId: string; displayPhoneNumber: string;
  accessToken: string; metaAppId: string; description: string; isDefault: boolean;
};

/** Checks the credentials against Meta before anything is stored, so a mistyped id or an expired token
 * is reported at the form instead of silently failing on the first campaign. */
export async function probeCredentials(input: { wabaId: string; phoneNumberId: string; accessToken: string }) {
  const number = await verifyPhoneNumber(input.phoneNumberId, input.accessToken);
  let belongsToWaba = true;
  // Reading the WABA needs whatsapp_business_management; sending needs only
  // whatsapp_business_messaging. A token can therefore send perfectly well and still be unable to
  // touch templates. That failure is NOT fatal here — the account is still usable for replies — but
  // swallowing it silently made templates look broken later, so it is reported on the account.
  let wabaWarning = "";
  try {
    const numbers = await listWabaNumbers(input.wabaId, input.accessToken);
    if (numbers.length) belongsToWaba = numbers.some((n) => n.id === input.phoneNumberId);
  } catch (e) {
    belongsToWaba = true;
    wabaWarning = explainGraphError(e, "read this WhatsApp Business Account");
  }
  if (!belongsToWaba) throw new Error("That Phone Number ID does not belong to the WhatsApp Business Account ID entered.");
  return {
    displayPhoneNumber: number.display_phone_number ?? "",
    verifiedName: number.verified_name ?? "",
    qualityRating: number.quality_rating ?? "",
    wabaWarning,
  };
}

export async function createAccount(input: AccountInput, userId: string) {
  const db = waDb();
  const probe = await probeCredentials(input);
  const row = {
    name: input.name,
    waba_id: input.wabaId,
    phone_number_id: input.phoneNumberId,
    display_phone_number: probe.displayPhoneNumber || input.displayPhoneNumber,
    verified_name: probe.verifiedName,
    quality_rating: probe.qualityRating,
    access_token_encrypted: encryptToken(input.accessToken),
    token_last4: tokenLast4(input.accessToken),
    meta_app_id: input.metaAppId,
    description: input.description,
    is_active: true,
    status: "connected",
    // Connected for sending. If the WABA could not be read, say so here rather than letting the user
    // discover it when a template submission fails with a bare Meta error code.
    status_message: probe.wabaWarning,
    last_verified_at: new Date().toISOString(),
    created_by: userId,
  };
  if (input.isDefault) await db.from(WA.accounts).update({ is_default: false }).eq("is_default", true);
  const { data, error } = await db.from(WA.accounts).insert({ ...row, is_default: input.isDefault }).select("*").single();
  if (isMissingTable(error)) throw new WaError("WhatsApp Marketing tables are not installed yet.", 503);
  if (error) {
    if (error.code === "23505") throw new WaError("That Phone Number ID is already connected to this CRM.", 409);
    throw new WaError("The account could not be saved.", 500);
  }
  return toAccount(data as WaAccountRow);
}

/** Editable details only — the token is replaced only when a new one is actually supplied, so saving
 * the form without retyping it keeps the stored credential untouched.
 *
 * `row` is the account as it stood before this edit. When the WABA ID or the access token is being
 * changed, the NEW pair is checked against Meta before anything is written — createAccount already
 * does this on connect, but a bad paste into either field here previously saved silently (a garbled
 * token, a WABA that does not hold this number) with no error, and nothing caught it until a later
 * send or template attempt failed with a bare Meta error code. A failed probe here changes nothing
 * in the database; the caller sees the same explained message testAccount already produces. */
export async function updateAccount(row: WaAccountRow, patch: Partial<AccountInput> & { isActive?: boolean }) {
  const db = waDb();
  const update: Record<string, unknown> = { };
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.metaAppId !== undefined) update.meta_app_id = patch.metaAppId;
  if (patch.wabaId !== undefined) update.waba_id = patch.wabaId;
  if (patch.isActive !== undefined) { update.is_active = patch.isActive; update.status = patch.isActive ? "connected" : "disconnected"; update.disconnected_at = patch.isActive ? null : new Date().toISOString(); }
  if (patch.accessToken) { update.access_token_encrypted = encryptToken(patch.accessToken); update.token_last4 = tokenLast4(patch.accessToken); }

  if (patch.wabaId !== undefined || patch.accessToken) {
    const wabaId = patch.wabaId !== undefined ? patch.wabaId : row.waba_id;
    const accessToken = patch.accessToken ? patch.accessToken.trim() : (await accountCredentials(row)).token;
    const probe = await probeCredentials({ wabaId, phoneNumberId: row.phone_number_id, accessToken });
    update.status = "connected";
    update.status_message = probe.wabaWarning;
    update.last_verified_at = new Date().toISOString();
    if (probe.displayPhoneNumber) update.display_phone_number = probe.displayPhoneNumber;
    update.verified_name = probe.verifiedName;
    update.quality_rating = probe.qualityRating;
  }

  if (patch.isDefault) await db.from(WA.accounts).update({ is_default: false }).eq("is_default", true);
  if (patch.isDefault !== undefined) update.is_default = patch.isDefault;
  const { data, error } = await db.from(WA.accounts).update(update).eq("id", row.id).select("*").single();
  if (error) throw new WaError("The account could not be updated.", 500);
  return toAccount(data as WaAccountRow);
}

/** Re-checks a stored account against Meta and records the outcome on the row. */
export async function testAccount(row: WaAccountRow) {
  const db = waDb();
  try {
    const creds = await accountCredentials(row);
    const probe = await probeCredentials({ wabaId: creds.wabaId, phoneNumberId: creds.phoneNumberId, accessToken: creds.token });
    await db.from(WA.accounts).update({
      status: "connected", status_message: "", last_verified_at: new Date().toISOString(),
      display_phone_number: probe.displayPhoneNumber || row.display_phone_number,
      verified_name: probe.verifiedName, quality_rating: probe.qualityRating,
    }).eq("id", row.id);
    return { ok: true, message: `Connected${probe.displayPhoneNumber ? ` · ${probe.displayPhoneNumber}` : ""}` };
  } catch (e) {
    const message = e instanceof Error ? e.message : "The connection test failed.";
    await db.from(WA.accounts).update({ status: "error", status_message: message }).eq("id", row.id);
    return { ok: false, message };
  }
}
