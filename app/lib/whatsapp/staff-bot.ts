import "server-only";
// The WhatsApp staff bot: lets a recognized employee manage their leads by texting the SAME business
// number customers message. A message only ever reaches this file for a phone that is already mid-bot-
// conversation, or that just said the wake phrase — every other inbound message is untouched and flows
// through webhook.ts exactly as it always has (handleInbound calls this first and only diverts the
// message away from Chats when this returns true).
//
// Identity is proved by a PIN, never by the phone number alone (app/lib/tpin.ts explains why — a number
// can change hands, and a session must still be tied to an actual employee). Finding "whose PIN was that"
// means checking it against every employee who has one set, which is why the brute-force lockout below is
// keyed to the WHATSAPP NUMBER mid-login, not to a profile — until a PIN matches, there is no profile yet
// to blame a wrong guess on.
//
// Every lead mutation below (note, resolution) goes through the SAME server actions
// app/dashboard/leads/actions.ts exposes to the browser (createLeadNote, updateLeadResolutionInline),
// via their existing `presetUser` parameter — a mechanism already used by the mobile app to act as an
// authenticated employee without a live browser session. That means the bot can never bypass
// getEditableLead's authorization (role, direct assignee, sales-manager team, ambassador channel
// partner), and if those business rules ever change, the bot changes with them automatically instead of
// silently drifting out of sync with a second, reimplemented copy of the same logic.
import { createLeadNote, createManualLead, updateLeadResolutionInline } from "@/app/dashboard/leads/actions";
import type { requireUser } from "@/app/lib/auth";
import { indiaToday } from "@/app/lib/lead-event-schedule";
import { ROLE_LABELS, type AppRole } from "@/app/lib/roles";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { isValidTpin, verifyTpin } from "@/app/lib/tpin";
import { scanVisitingCardImages, type ScannedCardFields } from "@/app/lib/visiting-card";
import { accountCredentials } from "./accounts";
import { WA } from "./config";
import { waDb } from "./db";
import type { WaAccountRow } from "./guard";
import { sendText } from "./meta-client";
import { readInboundMedia } from "./send";

/** An inbound photo, as handed over by webhook.ts — just enough to download it from Meta on demand. */
export type InboundMedia = { mediaId: string; mimeType: string };

const WAKE_PHRASE = "hey bot";
const MAX_PIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const SESSION_IDLE_MINUTES = 15;
const LEAD_LIST_LIMIT = 15;
const RESOLUTION_LIST_LIMIT = 20;
const SEARCH_CANDIDATE_LIMIT = 30;
const ACTOR_SOURCE = "whatsapp_bot";

type BotSessionRow = {
  id: string; whatsapp_account_id: string; phone: string; state: string;
  profile_id: string | null; context: Record<string, unknown>;
  failed_pin_attempts: number; locked_until: string | null; last_activity_at: string;
};

type LeadOption = { leadId: string; assignmentId: string; productId: string; label: string };
type ResolutionOption = { id: string; name: string };
type ProductOption = { id: string; code: string; name: string };
type PresetUser = Awaited<ReturnType<typeof requireUser>>;

const db = () => waDb();

async function getSession(accountId: string, phone: string): Promise<BotSessionRow | null> {
  const { data } = await db().from(WA.botSessions).select("*").eq("whatsapp_account_id", accountId).eq("phone", phone).maybeSingle();
  return (data as BotSessionRow | null) ?? null;
}

async function saveSession(accountId: string, phone: string, patch: Partial<BotSessionRow>) {
  await db().from(WA.botSessions).upsert(
    { whatsapp_account_id: accountId, phone, last_activity_at: new Date().toISOString(), ...patch },
    { onConflict: "whatsapp_account_id,phone" },
  );
}

async function endSession(accountId: string, phone: string) {
  await saveSession(accountId, phone, { state: "idle", profile_id: null, context: {}, failed_pin_attempts: 0, locked_until: null });
}

async function setState(accountId: string, phone: string, state: string, context: Record<string, unknown>) {
  await saveSession(accountId, phone, { state, context });
}

async function reply(account: WaAccountRow, to: string, body: string) {
  const creds = await accountCredentials(account);
  try { await sendText(creds.phoneNumberId, creds.token, to, body); } catch { /* best-effort — a failed reply must not fail the webhook */ }
}

function firstName(profile: { first_name?: string | null; full_name?: string | null } | null) {
  return profile?.first_name?.trim() || profile?.full_name?.trim().split(/\s+/)[0] || "there";
}

async function getProfile(profileId: string) {
  const { data } = await db().from("profiles").select("id,first_name,full_name").eq("id", profileId).maybeSingle();
  return data as { id: string; first_name: string | null; full_name: string | null } | null;
}

async function getRoles(profileId: string): Promise<AppRole[]> {
  const { data } = await db().from("user_roles").select("role").eq("user_id", profileId);
  return (data ?? []).map((r) => r.role as AppRole);
}

function roleLabel(roles: AppRole[]): string {
  if (!roles.length) return "a CRM user";
  return roles.map((r) => ROLE_LABELS[r] ?? r).join(" / ");
}

/** The real auth shape every lead action expects (app/lib/auth.ts's requireUser()), built directly from
 * the PIN-matched profile instead of a browser session — the same bypass the mobile app already uses. */
function buildPresetUser(profileId: string, roles: AppRole[], displayName: string): PresetUser {
  return { userId: profileId, email: "", displayName, roles };
}

/** Everyone this profile is allowed to see leads for: themselves, plus — for a sales manager — their
 * team, plus — for an admin — everyone (null means "no restriction"). Listing uses this to decide what
 * to SHOW; every actual mutation still goes through getEditableLead inside the real server actions for
 * the authoritative check, so a wrong guess here can narrow what's visible but never widen what can be
 * changed. */
async function visibleAssigneeIds(profileId: string, roles: AppRole[]): Promise<string[] | null> {
  if (roles.includes("admin")) return null;
  if (roles.includes("sales_manager")) return [profileId, ...(await getSalesManagerTeamMemberIds(profileId))];
  return [profileId];
}

type AssignmentRow = {
  id: string; lead_id: string; product_id: string; focused_on: string | null; next_follow_up_at: string | null;
  lead: { lead_number?: string; first_name?: string; last_name?: string; phone?: string } | { lead_number?: string; first_name?: string; last_name?: string; phone?: string }[] | null;
  product: { code?: string } | { code?: string }[] | null;
  stage: { name?: string } | { name?: string }[] | null;
};
const one = <T,>(v: T | T[] | null) => (Array.isArray(v) ? v[0] ?? null : v);

function optionLabel(row: AssignmentRow): string {
  const lead = one(row.lead), product = one(row.product), stage = one(row.stage);
  const name = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || lead?.lead_number || "Lead";
  return `${name}${lead?.phone ? ` · ${lead.phone}` : ""} — ${product?.code ?? "—"} — ${stage?.name ?? "—"}${row.focused_on === indiaToday() ? " ⭐" : ""}`;
}

/** "Focused leads" (today's) or "Lead Master" (every open lead, any day) — the same two views and the
 * exact same focused_on === today distinction the Leads screen itself uses (app/dashboard/leads/page.tsx,
 * components/leads/sales-leads-workspace.tsx). */
async function listLeads(profileId: string, roles: AppRole[], onlyToday: boolean): Promise<LeadOption[]> {
  const ids = await visibleAssigneeIds(profileId, roles);
  let q = db().from("lead_product_assignments")
    .select("id, lead_id, product_id, focused_on, next_follow_up_at, lead:leads(lead_number,first_name,last_name,phone), product:lead_products(code), stage:lead_stages(name)")
    .eq("is_active", true).eq("is_closed", false);
  if (ids) q = q.in("assigned_to", ids);
  if (onlyToday) q = q.eq("focused_on", indiaToday());
  const { data } = await q.order("next_follow_up_at", { ascending: true, nullsFirst: false }).limit(LEAD_LIST_LIMIT);
  return ((data as AssignmentRow[]) ?? []).map((r) => ({ leadId: r.lead_id, assignmentId: r.id, productId: r.product_id, label: optionLabel(r) }));
}

/** By phone (any substring of digits), lead number, or name — scoped to the same visibility as the lists
 * above, so a search can never surface a lead this person couldn't already see in Lead Master.
 *
 * lead_number is a bigint column (20261028_add_system_lead_number.sql) — Postgres has no ilike
 * operator for bigint, and asking PostgREST to run one fails the WHOLE .or() filter, silently
 * returning zero rows for every search, name included. So a lead-number match is a separate exact
 * eq() query, never part of the ilike filter. Likewise, first_name/last_name are separate columns, so
 * a full name like "Kunal Kothari" is matched word by word against either column, not as one string
 * against each — a single whole-string compare would never match a first+last name pair. */
async function searchLeads(profileId: string, roles: AppRole[], term: string): Promise<LeadOption[]> {
  const digits = term.replace(/\D/g, "");
  const words = term.trim().replace(/[%,()]/g, "").split(/\s+/).filter((w) => w.length >= 2);
  if (!words.length && digits.length < 5 && !/^\d+$/.test(term.trim())) return [];

  const leadIds = new Set<string>();
  if (/^\d+$/.test(term.trim())) {
    const { data } = await db().from("leads").select("id").eq("lead_number", Number(term.trim())).limit(1);
    (data ?? []).forEach((l) => leadIds.add(l.id as string));
  }
  const orParts: string[] = [];
  if (digits.length >= 5) orParts.push(`phone.ilike.%${digits}%`);
  for (const w of words) orParts.push(`first_name.ilike.%${w}%`, `last_name.ilike.%${w}%`);
  if (orParts.length) {
    const { data } = await db().from("leads").select("id").or(orParts.join(",")).limit(SEARCH_CANDIDATE_LIMIT);
    (data ?? []).forEach((l) => leadIds.add(l.id as string));
  }
  if (!leadIds.size) return [];
  const ids = await visibleAssigneeIds(profileId, roles);
  let q = db().from("lead_product_assignments")
    .select("id, lead_id, product_id, focused_on, next_follow_up_at, lead:leads(lead_number,first_name,last_name,phone), product:lead_products(code), stage:lead_stages(name)")
    .eq("is_active", true).eq("is_closed", false).in("lead_id", [...leadIds]);
  if (ids) q = q.in("assigned_to", ids);
  const { data } = await q.limit(LEAD_LIST_LIMIT);
  return ((data as AssignmentRow[]) ?? []).map((r) => ({ leadId: r.lead_id, assignmentId: r.id, productId: r.product_id, label: optionLabel(r) }));
}

function leadOptionsText(options: LeadOption[], heading: string): string {
  if (!options.length) return "No leads matched. Reply \"menu\" to go back, or try another search.";
  const lines = options.map((o, i) => `${i + 1}) ${o.label}`);
  return `${heading}\n${lines.join("\n")}\n\nReply with a number to open one, or "menu" to go back.`;
}

async function leadDetailText(option: LeadOption): Promise<string> {
  const { data } = await db().from("lead_product_assignments")
    .select("next_follow_up_at, lead:leads(lead_number,first_name,last_name,phone,email), product:lead_products(code), stage:lead_stages(name), resolution:lead_resolutions(name)")
    .eq("id", option.assignmentId).maybeSingle();
  const lead = one(data?.lead ?? null), product = one(data?.product ?? null), stage = one(data?.stage ?? null), resolution = one(data?.resolution ?? null);
  const name = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || lead?.lead_number || "Lead";
  const followUp = data?.next_follow_up_at ? new Date(data.next_follow_up_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
  return [
    `*${name}* (${lead?.lead_number ?? "—"})`,
    lead?.phone ? `Phone: ${lead.phone}` : null,
    `Product: ${product?.code ?? "—"}`,
    `Stage: ${stage?.name ?? "—"}`,
    `Latest resolution: ${resolution?.name ?? "—"}`,
    `Next follow-up: ${followUp}`,
    "",
    "1) Add a note",
    "2) Change resolution",
    "Reply \"menu\" to go back.",
  ].filter(Boolean).join("\n");
}

/** Mirrors updateLeadResolutionInline's own "fails open" rule for a product with no mappings configured
 * yet (components/crm2/LeadWindow.tsx's availableResolutions does the same) — never show an empty list
 * when the real picker would have shown every resolution. */
async function resolutionOptionsFor(productId: string): Promise<ResolutionOption[]> {
  const { data: mapped } = await db().from("lead_product_resolutions")
    .select("resolution:lead_resolutions(id,name)").eq("product_id", productId).eq("is_active", true);
  const mappedOptions = (mapped ?? []).map((m) => one(m.resolution)).filter((r): r is ResolutionOption => Boolean(r?.id));
  if (mappedOptions.length) return mappedOptions.sort((a, b) => a.name.localeCompare(b.name)).slice(0, RESOLUTION_LIST_LIMIT);
  const { data: all } = await db().from("lead_resolutions").select("id,name").eq("is_active", true).order("name").limit(RESOLUTION_LIST_LIMIT);
  return (all as ResolutionOption[] | null) ?? [];
}

/** Products a new lead can be created against — AMBASSADOR is excluded because createManualLead
 * itself refuses it (that product has its own, more involved creation flow). */
async function activeLeadProducts(): Promise<ProductOption[]> {
  const { data } = await db().from("lead_products").select("id,code,name").eq("is_active", true).neq("code", "AMBASSADOR").order("code");
  return (data as ProductOption[] | null) ?? [];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Downloads a photo the staff member just sent (Meta only gives a media id, never the bytes directly)
 * and turns it into the data URL app/lib/visiting-card.ts's OCR expects — same shape the browser's own
 * card scan already builds client-side from a <canvas>. */
async function downloadMediaAsDataUrl(account: WaAccountRow, media: InboundMedia): Promise<string> {
  const file = await readInboundMedia(account, media.mediaId);
  const base64 = Buffer.from(file.body).toString("base64");
  return `data:${file.mime || media.mimeType || "image/jpeg"};base64,${base64}`;
}

function cardConfirmText(f: ScannedCardFields): string {
  return [
    "Here's what I read off the card:",
    `Name: ${[f.firstName, f.lastName].filter(Boolean).join(" ") || "—"}`,
    `Phone: ${f.phone || "—"}`,
    `Email: ${f.email || "—"}`,
    `Company: ${f.company || "—"}`,
    "",
    "Reply \"yes\" if this is correct. Otherwise, copy the lines above, fix whichever are wrong, and send them back in the same Name/Phone/Email/Company format — you only need to include the lines you're changing.",
  ].join("\n");
}

/** Reads any "Label: value" lines out of a free-form reply and merges them onto the existing (OCR-read)
 * fields — so correcting just the phone number, say, doesn't require retyping the name too. Returns
 * null when the message matched no recognizable field at all, so the caller can ask again rather than
 * silently discard a correction that wasn't understood. */
function parseCorrectedCardFields(text: string, existing: ScannedCardFields): ScannedCardFields | null {
  const next = { ...existing };
  let matchedAny = false;
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^(name|phone|email|company)\s*[:\-]\s*(.*)$/i);
    if (!m) continue;
    const value = m[2].trim();
    matchedAny = true;
    if (m[1].toLowerCase() === "name") { const [f, ...rest] = value.split(/\s+/).filter(Boolean); next.firstName = f ?? ""; next.lastName = rest.join(" "); }
    else if (m[1].toLowerCase() === "phone") next.phone = value;
    else if (m[1].toLowerCase() === "email") next.email = value.toLowerCase();
    else next.company = value;
  }
  return matchedAny ? next : null;
}

/** Drives the real updateLeadResolutionInline by calling it and reacting to its own thrown error
 * messages, rather than re-deriving its business rules here (follow-up/conversion-amount/cancellation-
 * note requirements, streak-release logic) — so this can never drift out of sync with the real rules. */
async function attemptResolution(
  presetUser: PresetUser,
  leadOption: { leadId: string; assignmentId: string }, resolution: ResolutionOption,
  extra: { followUpAt?: string; followUpNote?: string; conversionAmount?: string },
): Promise<{ ok: true } | { ok: false; pendingField?: "followUpAt" | "followUpNote" | "conversionAmount"; message: string }> {
  const form = new FormData();
  form.set("leadId", leadOption.leadId);
  form.set("assignmentId", leadOption.assignmentId);
  form.set("resolutionId", resolution.id);
  if (extra.followUpAt) form.set("followUpAt", extra.followUpAt);
  if (extra.followUpNote) form.set("followUpNote", extra.followUpNote);
  if (extra.conversionAmount) form.set("conversionAmount", extra.conversionAmount);
  try {
    await updateLeadResolutionInline(form, presetUser, ACTOR_SOURCE);
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "That couldn't be saved.";
    if (message.includes("Choose a follow-up date")) return { ok: false, pendingField: "followUpAt", message };
    if (message.includes("Add a follow-up note")) return { ok: false, pendingField: "followUpNote", message };
    if (message.includes("explaining why this was cancelled")) return { ok: false, pendingField: "followUpNote", message };
    if (message.includes("Enter the conversion amount")) return { ok: false, pendingField: "conversionAmount", message };
    return { ok: false, message };
  }
}

/** Accepts "20-12-2026 15:00" (the format staff are asked for) and falls back to whatever the JS Date
 * parser can make of anything else, so a slightly different format still has a chance of working. */
function parseFollowUp(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ ,T]+(\d{1,2}):(\d{2})\s*$/);
  if (m) {
    const [, d, mo, y, h, mi] = m;
    const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const fallback = new Date(text.trim());
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

const MENU_TEXT = [
  "What would you like to do?",
  "1) Focused leads (today)",
  "2) Lead Master (all my leads)",
  "3) Search a lead",
  "4) Add a new lead",
  "",
  "Reply with a number, or \"logout\" to end this session.",
].join("\n");

async function sendMenu(account: WaAccountRow, phone: string, profile: { first_name?: string | null; full_name?: string | null }, roles: AppRole[]) {
  const label = roleLabel(roles);
  await reply(account, phone, `Hi ${firstName(profile)}, you're ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}.\n\n${MENU_TEXT}`);
}

/** Entry point from webhook.ts. Returns true when this message belonged to the bot (and must NOT also
 * be stored as a customer chat message); false means "not bot territory, handle normally". */
export async function handleStaffBotMessage(account: WaAccountRow, phone: string, rawBody: string, media?: InboundMedia): Promise<boolean> {
  const body = rawBody.trim();
  const lower = body.toLowerCase();
  let session = await getSession(account.id, phone);

  // A stale session (left mid-menu, phone put away) must not let a return visit skip straight back in —
  // require the wake phrase again, same as a logged-out session would.
  if (session && session.state !== "idle" && Date.now() - new Date(session.last_activity_at).getTime() > SESSION_IDLE_MINUTES * 60_000) {
    await endSession(account.id, phone);
    session = null;
  }

  const isWake = lower === WAKE_PHRASE || lower.startsWith(`${WAKE_PHRASE} `) || lower.startsWith(`${WAKE_PHRASE},`);
  if (!session && !isWake) return false; // an ordinary customer message — untouched

  if (isWake && (!session || session.state === "idle")) {
    await saveSession(account.id, phone, { state: "awaiting_pin", profile_id: null, context: {}, failed_pin_attempts: 0, locked_until: null });
    await reply(account, phone, "Hi — enter your TPIN to continue.");
    return true;
  }
  if (!session) return false; // unreachable given the checks above, but keeps TypeScript honest

  if (lower === "logout" || lower === "bye" || lower === "exit") {
    await endSession(account.id, phone);
    await reply(account, phone, "Signed out. Say \"Hey Bot\" any time to start again.");
    return true;
  }

  // --- PIN entry --------------------------------------------------------------------------------
  if (session.state === "awaiting_pin") {
    if (session.locked_until && new Date(session.locked_until) > new Date()) {
      await reply(account, phone, "Too many incorrect PINs. Try again later.");
      return true;
    }
    const pin = body.replace(/\D/g, "");
    if (!isValidTpin(pin)) { await reply(account, phone, "Enter your TPIN (4-6 digits)."); return true; }

    const { data: candidates } = await db().from("profiles").select("id,first_name,full_name,tpin_hash").not("tpin_hash", "is", null);
    const match = (candidates ?? []).find((c) => verifyTpin(pin, c.tpin_hash as string));
    if (!match) {
      const attempts = session.failed_pin_attempts + 1;
      const locked = attempts >= MAX_PIN_ATTEMPTS;
      await saveSession(account.id, phone, {
        failed_pin_attempts: locked ? 0 : attempts,
        locked_until: locked ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000).toISOString() : null,
      });
      await reply(account, phone, locked
        ? `Too many incorrect PINs. Try again in ${LOCKOUT_MINUTES} minutes.`
        : "Incorrect PIN. Try again.");
      return true;
    }
    const roles = await getRoles(match.id);
    await saveSession(account.id, phone, { state: "menu", profile_id: match.id, failed_pin_attempts: 0, locked_until: null, context: {} });
    await sendMenu(account, phone, match, roles);
    return true;
  }

  const profileId = session.profile_id ?? "";
  if (!profileId) { await endSession(account.id, phone); return true; } // defensive: every state below needs an identified profile

  // --- Main menu ----------------------------------------------------------------------------------
  if (session.state === "menu") {
    if (lower === "menu" || lower === "hi" || lower === WAKE_PHRASE) {
      await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId));
      return true;
    }
    if (lower === "1" || lower.includes("focused")) {
      const roles = await getRoles(profileId);
      const options = await listLeads(profileId, roles, true);
      await setState(account.id, phone, "lead_list", { leadOptions: options });
      await reply(account, phone, leadOptionsText(options, "Your focused leads today:"));
      return true;
    }
    if (lower === "2" || lower.includes("lead master") || lower.includes("master")) {
      const roles = await getRoles(profileId);
      const options = await listLeads(profileId, roles, false);
      await setState(account.id, phone, "lead_list", { leadOptions: options });
      await reply(account, phone, leadOptionsText(options, "Lead Master — all your open leads:"));
      return true;
    }
    if (lower === "3" || lower.includes("search")) {
      await setState(account.id, phone, "awaiting_search", {});
      await reply(account, phone, "Type a phone number, lead number, or name to search for.");
      return true;
    }
    if (lower === "4" || lower.includes("add") || lower.includes("new lead")) {
      await setState(account.id, phone, "new_lead_method", {});
      await reply(account, phone, "How would you like to add this lead?\n1) Type details manually\n2) Scan a visiting card\n\nReply with a number, or \"cancel\".");
      return true;
    }
    await reply(account, phone, `Sorry, I didn't understand that.\n\n${MENU_TEXT}`);
    return true;
  }

  // --- Search ---------------------------------------------------------------------------------------
  if (session.state === "awaiting_search") {
    if (lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    const roles = await getRoles(profileId);
    const options = await searchLeads(profileId, roles, body);
    if (!options.length) { await reply(account, phone, "No leads matched. Try another search, or reply \"menu\" to go back."); return true; }
    await setState(account.id, phone, "lead_list", { leadOptions: options });
    await reply(account, phone, leadOptionsText(options, `Results for "${body}":`));
    return true;
  }

  // --- Picking a lead from a list --------------------------------------------------------------------
  if (session.state === "lead_list") {
    if (lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    const options = (session.context.leadOptions as LeadOption[] | undefined) ?? [];
    const idx = Number(lower);
    const chosen = Number.isInteger(idx) ? options[idx - 1] : undefined;
    if (!chosen) { await reply(account, phone, `Reply with a number from the list (1-${options.length}), or "menu".`); return true; }
    await setState(account.id, phone, "lead", { lead: chosen });
    await reply(account, phone, await leadDetailText(chosen));
    return true;
  }

  // --- Viewing one lead -------------------------------------------------------------------------------
  if (session.state === "lead") {
    const chosen = session.context.lead as LeadOption | undefined;
    if (!chosen) { await endSession(account.id, phone); return true; }
    if (lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (lower === "1" || lower.includes("note")) {
      await setState(account.id, phone, "awaiting_note", { lead: chosen });
      await reply(account, phone, "Type the note to add. Reply \"cancel\" to go back.");
      return true;
    }
    if (lower === "2" || lower.includes("resolution") || lower.includes("resolve")) {
      const options = await resolutionOptionsFor(chosen.productId);
      if (!options.length) { await reply(account, phone, "No call resolutions are set up yet. Ask an admin to add some."); return true; }
      await setState(account.id, phone, "awaiting_resolution_choice", { lead: chosen, resolutionOptions: options });
      await reply(account, phone, `Choose a resolution:\n${options.map((o, i) => `${i + 1}) ${o.name}`).join("\n")}\n\nReply with a number, or "cancel".`);
      return true;
    }
    await reply(account, phone, "Sorry, I didn't understand that.\n\n" + (await leadDetailText(chosen)));
    return true;
  }

  // --- Adding a note ----------------------------------------------------------------------------------
  if (session.state === "awaiting_note") {
    const chosen = session.context.lead as LeadOption | undefined;
    if (!chosen) { await endSession(account.id, phone); return true; }
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "lead", { lead: chosen }); await reply(account, phone, await leadDetailText(chosen)); return true; }
    if (!body || body.length > 2000) { await reply(account, phone, "Write a note of up to 2,000 characters, or \"cancel\"."); return true; }
    const roles = await getRoles(profileId);
    const profile = await getProfile(profileId);
    const presetUser = buildPresetUser(profileId, roles, firstName(profile));
    const form = new FormData();
    form.set("leadId", chosen.leadId);
    form.set("assignmentId", chosen.assignmentId);
    form.set("note", body);
    try {
      await createLeadNote(form, presetUser, ACTOR_SOURCE);
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `✅ Note added.\n\n${await leadDetailText(chosen)}`);
    } catch (e) {
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `Couldn't save that note: ${e instanceof Error ? e.message : "please try again."}\n\n${await leadDetailText(chosen)}`);
    }
    return true;
  }

  // --- Picking a resolution ---------------------------------------------------------------------------
  if (session.state === "awaiting_resolution_choice") {
    const chosen = session.context.lead as LeadOption | undefined;
    const options = (session.context.resolutionOptions as ResolutionOption[] | undefined) ?? [];
    if (!chosen) { await endSession(account.id, phone); return true; }
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "lead", { lead: chosen }); await reply(account, phone, await leadDetailText(chosen)); return true; }
    const idx = Number(lower);
    const resolution = Number.isInteger(idx) ? options[idx - 1] : undefined;
    if (!resolution) { await reply(account, phone, `Reply with a number from the list (1-${options.length}), or "cancel".`); return true; }
    const roles = await getRoles(profileId);
    const profile = await getProfile(profileId);
    const presetUser = buildPresetUser(profileId, roles, firstName(profile));
    const result = await attemptResolution(presetUser, chosen, resolution, {});
    if (result.ok) {
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `✅ Resolution set to ${resolution.name}.\n\n${await leadDetailText(chosen)}`);
      return true;
    }
    if (!result.pendingField) {
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `Couldn't save that: ${result.message}\n\n${await leadDetailText(chosen)}`);
      return true;
    }
    const prompts: Record<string, string> = {
      followUpAt: "When should the follow-up be? Reply like 20-12-2026 15:00.",
      followUpNote: "Add a short note for this. (Required by that resolution.)",
      conversionAmount: "Enter the conversion amount (numbers only).",
    };
    await setState(account.id, phone, "resolution_extra", { lead: chosen, resolution, pendingField: result.pendingField, extra: {} });
    await reply(account, phone, prompts[result.pendingField]);
    return true;
  }

  // --- Filling in whatever the resolution still needs --------------------------------------------------
  if (session.state === "resolution_extra") {
    const chosen = session.context.lead as LeadOption | undefined;
    const resolution = session.context.resolution as ResolutionOption | undefined;
    const pendingField = session.context.pendingField as "followUpAt" | "followUpNote" | "conversionAmount" | undefined;
    const extra = { ...(session.context.extra as Record<string, string> | undefined) };
    if (!chosen || !resolution || !pendingField) { await endSession(account.id, phone); return true; }
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "lead", { lead: chosen }); await reply(account, phone, await leadDetailText(chosen)); return true; }

    if (pendingField === "followUpAt") {
      const iso = parseFollowUp(body);
      if (!iso) { await reply(account, phone, "Couldn't read that date. Reply like 20-12-2026 15:00, or \"cancel\"."); return true; }
      extra.followUpAt = iso;
    } else if (pendingField === "followUpNote") {
      if (!body) { await reply(account, phone, "That can't be empty. Add a short note, or \"cancel\"."); return true; }
      extra.followUpNote = body.slice(0, 2000);
    } else {
      const amount = body.replace(/[^\d.]/g, "");
      if (!amount || Number.isNaN(Number(amount)) || Number(amount) <= 0) { await reply(account, phone, "Enter a valid amount (numbers only), or \"cancel\"."); return true; }
      extra.conversionAmount = amount;
    }

    const roles = await getRoles(profileId);
    const profile = await getProfile(profileId);
    const presetUser = buildPresetUser(profileId, roles, firstName(profile));
    const result = await attemptResolution(presetUser, chosen, resolution, extra);
    if (result.ok) {
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `✅ Resolution set to ${resolution.name}.\n\n${await leadDetailText(chosen)}`);
      return true;
    }
    if (!result.pendingField) {
      await setState(account.id, phone, "lead", { lead: chosen });
      await reply(account, phone, `Couldn't save that: ${result.message}\n\n${await leadDetailText(chosen)}`);
      return true;
    }
    const prompts: Record<string, string> = {
      followUpAt: "When should the follow-up be? Reply like 20-12-2026 15:00.",
      followUpNote: "Add a short note for this. (Required by that resolution.)",
      conversionAmount: "Enter the conversion amount (numbers only).",
    };
    await setState(account.id, phone, "resolution_extra", { lead: chosen, resolution, pendingField: result.pendingField, extra });
    await reply(account, phone, prompts[result.pendingField]);
    return true;
  }

  // --- Adding a new lead: manual, or scanned off a visiting card ---------------------------------------
  if (session.state === "new_lead_method") {
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (lower === "1" || lower.includes("manual")) {
      await setState(account.id, phone, "new_lead_name", {});
      await reply(account, phone, "What's the lead's name? (e.g. Priya Shah). Reply \"cancel\" to go back.");
      return true;
    }
    if (lower === "2" || lower.includes("card") || lower.includes("scan")) {
      await setState(account.id, phone, "new_lead_card_front", {});
      await reply(account, phone, "Send a photo of the FRONT of the visiting card. Reply \"cancel\" to go back.");
      return true;
    }
    await reply(account, phone, "Reply 1 for manual entry, 2 to scan a visiting card, or \"cancel\".");
    return true;
  }

  // --- Visiting card: front photo -> back photo (optional) -> OCR -> confirm/correct -------------------
  if (session.state === "new_lead_card_front") {
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (!media || !media.mimeType.startsWith("image/")) { await reply(account, phone, "Send a photo of the front of the card, or \"cancel\"."); return true; }
    let dataUrl: string;
    try { dataUrl = await downloadMediaAsDataUrl(account, media); }
    catch { await reply(account, phone, "Couldn't download that photo. Try sending it again, or \"cancel\"."); return true; }
    await setState(account.id, phone, "new_lead_card_back", { cardFront: dataUrl });
    await reply(account, phone, "Got it. Now send a photo of the BACK of the card, or reply \"skip\" if there isn't one.");
    return true;
  }

  if (session.state === "new_lead_card_back") {
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    const cardFront = session.context.cardFront as string | undefined;
    if (!cardFront) { await endSession(account.id, phone); return true; }
    const images = [cardFront];
    if (lower !== "skip" && lower !== "none" && lower !== "no") {
      if (!media || !media.mimeType.startsWith("image/")) { await reply(account, phone, "Send a photo of the back of the card, or reply \"skip\" if there isn't one."); return true; }
      let backDataUrl: string;
      try { backDataUrl = await downloadMediaAsDataUrl(account, media); }
      catch { await reply(account, phone, "Couldn't download that photo. Try sending it again, or \"skip\"."); return true; }
      images.push(backDataUrl);
    }
    await reply(account, phone, "Reading the card…");
    const result = await scanVisitingCardImages(images);
    if (!result.ok) {
      await setState(account.id, phone, "new_lead_method", {});
      await reply(account, phone, `❌ ${result.message}\n\nHow would you like to add this lead?\n1) Type details manually\n2) Scan a visiting card\n\nReply with a number, or "cancel".`);
      return true;
    }
    await setState(account.id, phone, "new_lead_card_confirm", { cardFields: result.fields });
    await reply(account, phone, cardConfirmText(result.fields));
    return true;
  }

  if (session.state === "new_lead_card_confirm") {
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    const existing = (session.context.cardFields as ScannedCardFields | undefined) ?? { firstName: "", lastName: "", email: "", phone: "", company: "" };
    let fields = existing;
    if (!["yes", "y", "correct", "ok", "okay"].includes(lower)) {
      const corrected = parseCorrectedCardFields(body, existing);
      if (!corrected) {
        await reply(account, phone, "I couldn't read that. Reply \"yes\" to accept as-is, or send corrected lines like:\nName: Priya Shah\nPhone: 98765 43210\nEmail: priya@example.com\nCompany: Acme Pvt Ltd");
        return true;
      }
      fields = corrected;
    }
    if (!fields.firstName) { await reply(account, phone, "A name is required. Send a corrected \"Name: ...\" line, or \"cancel\"."); return true; }
    const products = await activeLeadProducts();
    if (!products.length) { await setState(account.id, phone, "menu", {}); await reply(account, phone, "No active products are set up yet. Ask an admin to add one first.\n\n" + MENU_TEXT); return true; }
    await setState(account.id, phone, "new_lead_product", {
      newLead: { firstName: fields.firstName, lastName: fields.lastName, phone: fields.phone, email: fields.email, company: fields.company },
      products,
    });
    await reply(account, phone, `Which product?\n${products.map((p, i) => `${i + 1}) ${p.code} — ${p.name}`).join("\n")}\n\nReply with a number, or "cancel".`);
    return true;
  }

  // --- Adding a new lead: name -> phone -> email -> product -------------------------------------------
  if (session.state === "new_lead_name") {
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    const [firstName_, ...rest] = body.split(/\s+/);
    if (!firstName_ || firstName_.length > 120 || rest.join(" ").length > 120) { await reply(account, phone, "Enter a name (first and, optionally, last), or \"cancel\"."); return true; }
    await setState(account.id, phone, "new_lead_phone", { newLead: { firstName: firstName_, lastName: rest.join(" ") } });
    await reply(account, phone, "Phone number? Reply \"skip\" if there isn't one, or \"cancel\".");
    return true;
  }

  if (session.state === "new_lead_phone") {
    const newLead = (session.context.newLead as { firstName: string; lastName: string } | undefined) ?? { firstName: "", lastName: "" };
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (lower !== "skip" && body.length > 30) { await reply(account, phone, "That phone number looks too long. Try again, \"skip\", or \"cancel\"."); return true; }
    await setState(account.id, phone, "new_lead_email", { newLead: { ...newLead, phone: lower === "skip" ? "" : body } });
    await reply(account, phone, "Email address? Reply \"skip\" if there isn't one, or \"cancel\".");
    return true;
  }

  if (session.state === "new_lead_email") {
    const newLead = (session.context.newLead as { firstName: string; lastName: string; phone: string } | undefined) ?? { firstName: "", lastName: "", phone: "" };
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (lower !== "skip" && !EMAIL_RE.test(body)) { await reply(account, phone, "Enter a valid email, \"skip\", or \"cancel\"."); return true; }
    const products = await activeLeadProducts();
    if (!products.length) { await setState(account.id, phone, "menu", {}); await reply(account, phone, "No active products are set up yet. Ask an admin to add one first.\n\n" + MENU_TEXT); return true; }
    await setState(account.id, phone, "new_lead_product", { newLead: { ...newLead, email: lower === "skip" ? "" : body.toLowerCase() }, products });
    await reply(account, phone, `Which product?\n${products.map((p, i) => `${i + 1}) ${p.code} — ${p.name}`).join("\n")}\n\nReply with a number, or "cancel".`);
    return true;
  }

  if (session.state === "new_lead_product") {
    const newLead = session.context.newLead as { firstName: string; lastName: string; phone: string; email: string; company?: string } | undefined;
    const products = (session.context.products as ProductOption[] | undefined) ?? [];
    if (lower === "cancel" || lower === "menu") { await setState(account.id, phone, "menu", {}); await sendMenu(account, phone, (await getProfile(profileId)) ?? {}, await getRoles(profileId)); return true; }
    if (!newLead) { await endSession(account.id, phone); return true; }
    const idx = Number(lower);
    const product = Number.isInteger(idx) ? products[idx - 1] : undefined;
    if (!product) { await reply(account, phone, `Reply with a number from the list (1-${products.length}), or "cancel".`); return true; }
    const roles = await getRoles(profileId);
    const profile = await getProfile(profileId);
    const presetUser = buildPresetUser(profileId, roles, firstName(profile));
    const form = new FormData();
    form.set("firstName", newLead.firstName);
    if (newLead.lastName) form.set("lastName", newLead.lastName);
    if (newLead.phone) form.set("phone", newLead.phone);
    if (newLead.email) form.set("email", newLead.email);
    if (newLead.company) form.set("companyName", newLead.company);
    form.set("productId", product.id);
    const result = await createManualLead(form, presetUser);
    await setState(account.id, phone, "menu", {});
    await reply(account, phone, `${result.ok ? "✅" : "❌"} ${result.message}\n\n${MENU_TEXT}`);
    return true;
  }

  // An unknown state should never persist a confused session — fail back to idle rather than loop.
  await endSession(account.id, phone);
  return true;
}
