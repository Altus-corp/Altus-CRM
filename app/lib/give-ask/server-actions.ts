"use server";
// Server actions for Give & Ask backed by Supabase (`bni-contacts`, `bni_gives`, `bni_asks`, `bni_crm_leads`); document binaries live on the cPanel CDN, not Supabase.
import { revalidateTag, updateTag } from "next/cache";
import { requireUser } from "@/app/lib/auth";
import type { MobileUser } from "@/app/lib/auth-token";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import type { BulkRecord } from "./bulk";
import { EMPTY_DB, GIVE_ASK_CACHE_TAG, fetchDbFromSupabase, getCachedDb } from "./db-server";
import {
  BNI_ASKS_TABLE,
  BNI_CONTACTS_TABLE,
  BNI_GIVES_TABLE,
  BNI_LEADS_TABLE,
  getSupabaseServerClient,
  isSupabaseConfigured,
} from "./supabase";
import type { BulkKind, Db, Draft, IntroducerInput } from "./types";
import { EMAIL_RE, digits, fullName, now } from "./utils";

export type ServerResult = { db: Db; configured: boolean; unchanged?: boolean; error?: string; id?: string; sent?: boolean; n?: number; leads?: number };

const EMPTY = EMPTY_DB;
const CACHE_TAG = GIVE_ASK_CACHE_TAG;

function invalidateDbCache() {
  try {
    updateTag(CACHE_TAG);
  } catch {
    // updateTag only works in a Server Action; a mobile API route (Route Handler) refreshes the same cache
    // through revalidateTag so the web sees the change too. Still ignored outside any request.
    try { revalidateTag(CACHE_TAG, { expire: 0 }); } catch { /* ignore outside request context */ }
  }
}

// presetUser: the signed-in user of the mobile app (app/api/mobile/marketing/give-ask). The web passes nothing
// and keeps requireUser(), exactly as before.
async function safeResult(fn: () => Promise<Omit<ServerResult, "configured">>, presetUser?: MobileUser): Promise<ServerResult> {
  await (verifiedMobileUser(presetUser) ?? requireUser());
  if (!isSupabaseConfigured()) {
    return { db: EMPTY, configured: false, unchanged: true, error: "Supabase is not configured." };
  }
  try {
    const res = await fn();
    return { ...res, configured: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Supabase operation failed.";
    return { db: EMPTY, configured: true, unchanged: true, error: message };
  }
}

export async function loadGiveAskStateAction(presetUser?: MobileUser): Promise<ServerResult> {
  await (verifiedMobileUser(presetUser) ?? requireUser()); // presetUser: mobile only
  if (!isSupabaseConfigured()) {
    return { db: EMPTY, configured: false };
  }
  try {
    return { db: await getCachedDb(), configured: true };
  } catch (e) {
    return { db: EMPTY, configured: true, error: e instanceof Error ? e.message : "Could not load Supabase data." };
  }
}

export async function saveIntroducerAction(id: string | null, input: IntroducerInput, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const fn = input.fn.trim();
    const ln = input.ln.trim();
    const cell = input.cell.trim();
    const email = input.email.trim();

    const errs: string[] = [];
    if (!fn) errs.push("first name");
    if (!ln) errs.push("last name");
    const cellDigits = digits(cell);
    if (cellDigits.length !== 10) errs.push("a 10-digit cell no.");
    if (errs.length) return { db: EMPTY, unchanged: true, error: "Enter " + errs.join(", ") + "." };
    if (email && !EMAIL_RE.test(email)) return { db: EMPTY, unchanged: true, error: "Email looks invalid (or leave it blank)." };

    const sb = getSupabaseServerClient();
    const { data: dup } = await sb
      .from(BNI_CONTACTS_TABLE)
      .select("id, first_name, last_name")
      .eq("cell_digits", cellDigits)
      .maybeSingle();

    if (dup && dup.id !== id) {
      return {
        db: EMPTY,
        unchanged: true,
        error: `Cell no. already belongs to ${fullName({ fn: dup.first_name, ln: dup.last_name })}.`,
      };
    }

    let savedId = id;
    if (!savedId) {
      const { data: inserted, error } = await sb
        .from(BNI_CONTACTS_TABLE)
        .insert({ first_name: fn, last_name: ln, cell_number: cell, email, documents: [] })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      savedId = inserted.id;
    } else {
      const { error } = await sb
        .from(BNI_CONTACTS_TABLE)
        .update({ first_name: fn, last_name: ln, cell_number: cell, email })
        .eq("id", savedId);
      if (error) throw new Error(error.message);

      // Keep attached CRM lead introducer metadata in sync
      await sb
        .from(BNI_LEADS_TABLE)
        .update({ introducer_name: fullName({ fn, ln }), introducer_cell: cell })
        .eq("contact_id", savedId);
    }

    invalidateDbCache();
    return { db: await fetchDbFromSupabase(), id: savedId ?? undefined };
  }, presetUser);
}

export async function deleteIntroducerAction(id: string, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const sb = getSupabaseServerClient();
    // Documents live on the CDN now, not Supabase Storage, so there's no storage object to clean up here.
    // Cascade deletes bni_gives and bni_asks; bni_crm_leads keeps existing leads via ON DELETE SET NULL
    const { error } = await sb.from(BNI_CONTACTS_TABLE).delete().eq("id", id);
    if (error) throw new Error(error.message);

    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  }, presetUser);
}

export async function addGiveAction(contactId: string, draft: Draft, lead: boolean, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const fn = draft.fn.trim();
    const ln = draft.ln.trim();
    const co = draft.co.trim();
    if (!fn && !ln && !co) {
      return { db: EMPTY, unchanged: true, error: "Enter a first name, last name or company." };
    }

    const sb = getSupabaseServerClient();
    const { data: contact, error: cErr } = await sb
      .from(BNI_CONTACTS_TABLE)
      .select("id, first_name, last_name, cell_number")
      .eq("id", contactId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!contact) return { db: EMPTY, unchanged: true, error: "Introducer not found." };

    const leadAt = lead ? now() : null;
    const { data: inserted, error: gErr } = await sb
      .from(BNI_GIVES_TABLE)
      .insert({
        contact_id: contactId,
        first_name: fn,
        last_name: ln,
        company: co,
        transfer_to_lead: lead,
        lead_at: leadAt,
      })
      .select("id")
      .single();
    if (gErr) throw new Error(gErr.message);

    if (lead) {
      const { error: lErr } = await sb.from(BNI_LEADS_TABLE).insert({
        give_id: inserted.id,
        contact_id: contactId,
        status: "New",
        first_name: fn,
        last_name: ln,
        company: co,
        introducer_name: fullName({ fn: contact.first_name, ln: contact.last_name }),
        introducer_cell: contact.cell_number,
        created_at: leadAt!,
      });
      if (lErr) throw new Error(lErr.message);
    }

    invalidateDbCache();
    return { db: await fetchDbFromSupabase(), sent: lead };
  }, presetUser);
}

export async function setGiveLeadAction(contactId: string, giveId: string, on: boolean, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const sb = getSupabaseServerClient();
    const [{ data: give, error: gErr }, { data: contact, error: cErr }] = await Promise.all([
      sb.from(BNI_GIVES_TABLE).select("id, first_name, last_name, company").eq("id", giveId).eq("contact_id", contactId).maybeSingle(),
      sb.from(BNI_CONTACTS_TABLE).select("id, first_name, last_name, cell_number").eq("id", contactId).maybeSingle(),
    ]);
    if (gErr) throw new Error(gErr.message);
    if (cErr) throw new Error(cErr.message);
    if (!give || !contact) return { db: EMPTY, unchanged: true, error: "Give or introducer not found." };

    const leadAt = on ? now() : null;
    const { error: uErr } = await sb
      .from(BNI_GIVES_TABLE)
      .update({ transfer_to_lead: on, lead_at: leadAt })
      .eq("id", giveId);
    if (uErr) throw new Error(uErr.message);

    if (on) {
      const { error: lErr } = await sb.from(BNI_LEADS_TABLE).upsert(
        {
          give_id: giveId,
          contact_id: contactId,
          status: "New",
          first_name: give.first_name,
          last_name: give.last_name,
          company: give.company,
          introducer_name: fullName({ fn: contact.first_name, ln: contact.last_name }),
          introducer_cell: contact.cell_number,
          created_at: leadAt!,
        },
        { onConflict: "give_id" },
      );
      if (lErr) throw new Error(lErr.message);
    } else {
      const { error: dErr } = await sb.from(BNI_LEADS_TABLE).delete().eq("give_id", giveId);
      if (dErr) throw new Error(dErr.message);
    }

    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  }, presetUser);
}

export async function deleteGiveAction(contactId: string, giveId: string, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const sb = getSupabaseServerClient();
    await sb.from(BNI_LEADS_TABLE).delete().eq("give_id", giveId);
    const { error } = await sb.from(BNI_GIVES_TABLE).delete().eq("id", giveId).eq("contact_id", contactId);
    if (error) throw new Error(error.message);
    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  }, presetUser);
}

export async function addAskAction(contactId: string, draft: Draft, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const fn = draft.fn.trim();
    const ln = draft.ln.trim();
    const co = draft.co.trim();
    if (!fn && !ln && !co) {
      return { db: EMPTY, unchanged: true, error: "Enter a first name, last name or company." };
    }
    const sb = getSupabaseServerClient();
    const { error } = await sb.from(BNI_ASKS_TABLE).insert({
      contact_id: contactId,
      first_name: fn,
      last_name: ln,
      company: co,
    });
    if (error) throw new Error(error.message);
    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  }, presetUser);
}

export async function deleteAskAction(contactId: string, askId: string, presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const sb = getSupabaseServerClient();
    const { error } = await sb.from(BNI_ASKS_TABLE).delete().eq("id", askId).eq("contact_id", contactId);
    if (error) throw new Error(error.message);
    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  }, presetUser);
}

export async function importBulkAction(kind: BulkKind, records: BulkRecord[], presetUser?: MobileUser): Promise<ServerResult> {
  return safeResult(async () => {
    const valid = records.filter((r) => !r.errs.length);
    if (!valid.length) return { db: EMPTY, unchanged: true, n: 0, leads: 0 };

    const sb = getSupabaseServerClient();
    let n = 0;
    let leads = 0;

    if (kind === "introducers") {
      const payload = valid.map((r) => ({
        first_name: r.fn,
        last_name: r.ln,
        cell_number: r.cell,
        email: r.email || "",
        documents: [],
      }));
      const { error } = await sb.from(BNI_CONTACTS_TABLE).insert(payload);
      if (error) throw new Error(error.message);
      n = payload.length;
    } else if (kind === "gives") {
      const contactIds = [...new Set(valid.map((r) => r.introId).filter((x): x is string => !!x))];
      const { data: contacts } = await sb
        .from(BNI_CONTACTS_TABLE)
        .select("id, first_name, last_name, cell_number")
        .in("id", contactIds);
      const byId = new Map((contacts ?? []).map((c) => [c.id, c]));

      const leadAt = now();
      const giveItems = valid
        .map((r) => ({ r, contact: r.introId ? byId.get(r.introId) : undefined }))
        .filter((x): x is { r: BulkRecord; contact: NonNullable<typeof x.contact> } => !!x.contact);

      if (giveItems.length) {
        const { data: insertedGives, error: gErr } = await sb
          .from(BNI_GIVES_TABLE)
          .insert(
            giveItems.map(({ r }) => ({
              contact_id: r.introId!,
              first_name: r.fn,
              last_name: r.ln,
              company: r.co,
              transfer_to_lead: r.lead,
              lead_at: r.lead ? leadAt : null,
            })),
          )
          .select("id");
        if (gErr) throw new Error(gErr.message);

        const leadRows = giveItems
          .map(({ r, contact }, idx) =>
            r.lead && insertedGives?.[idx]?.id
              ? {
                give_id: insertedGives[idx].id,
                contact_id: r.introId!,
                status: "New",
                first_name: r.fn,
                last_name: r.ln,
                company: r.co,
                introducer_name: fullName({ fn: contact.first_name, ln: contact.last_name }),
                introducer_cell: contact.cell_number,
                created_at: leadAt,
              }
              : null,
          )
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (leadRows.length) {
          const { error: lErr } = await sb.from(BNI_LEADS_TABLE).insert(leadRows);
          if (lErr) throw new Error(lErr.message);
          leads = leadRows.length;
        }
        n = giveItems.length;
      }
    } else {
      const payload = valid
        .filter((r) => !!r.introId)
        .map((r) => ({
          contact_id: r.introId!,
          first_name: r.fn,
          last_name: r.ln,
          company: r.co,
        }));
      if (payload.length) {
        const { error } = await sb.from(BNI_ASKS_TABLE).insert(payload);
        if (error) throw new Error(error.message);
        n = payload.length;
      }
    }

    invalidateDbCache();
    return { db: await fetchDbFromSupabase(), n, leads };
  }, presetUser);
}

export async function loadDemoSupabaseAction(): Promise<ServerResult> {
  return safeResult(async () => {
    const sb = getSupabaseServerClient();
    const { count } = await sb.from(BNI_CONTACTS_TABLE).select("id", { count: "exact", head: true });
    if ((count ?? 0) > 0) {
      return { db: await fetchDbFromSupabase() };
    }

    const { data: inserted, error: cErr } = await sb
      .from(BNI_CONTACTS_TABLE)
      .insert([
        { first_name: "Amit", last_name: "Shah", cell_number: "98200 11223", email: "amit@example.com", documents: [] },
        { first_name: "Neha", last_name: "Kapoor", cell_number: "99300 44556", email: "", documents: [] },
        { first_name: "Vikram", last_name: "Rao", cell_number: "98190 77889", email: "", documents: [] },
        { first_name: "Priya", last_name: "Desai", cell_number: "90040 33221", email: "", documents: [] },
      ])
      .select("id, first_name, last_name, cell_number");
    if (cErr) throw new Error(cErr.message);

    const amit = inserted.find((c) => c.first_name === "Amit")!;
    const neha = inserted.find((c) => c.first_name === "Neha")!;
    const vikram = inserted.find((c) => c.first_name === "Vikram")!;
    const t = now();

    const { data: g1, error: gErr } = await sb
      .from(BNI_GIVES_TABLE)
      .insert({ contact_id: amit.id, first_name: "Rahul", last_name: "Mehta", company: "Mehta Polymers", transfer_to_lead: true, lead_at: t })
      .select("id")
      .single();
    if (gErr) throw new Error(gErr.message);

    await sb.from(BNI_GIVES_TABLE).insert([
      { contact_id: amit.id, first_name: "", last_name: "", company: "Sunrise Logistics", transfer_to_lead: false },
      { contact_id: neha.id, first_name: "Kiran", last_name: "Joshi", company: "", transfer_to_lead: false },
    ]);

    await sb.from(BNI_ASKS_TABLE).insert([
      { contact_id: amit.id, first_name: "", last_name: "", company: "CFO in auto components" },
      { contact_id: vikram.id, first_name: "Sanjay", last_name: "", company: "Rao Exports" },
    ]);

    await sb.from(BNI_LEADS_TABLE).insert({
      give_id: g1.id,
      contact_id: amit.id,
      status: "New",
      first_name: "Rahul",
      last_name: "Mehta",
      company: "Mehta Polymers",
      introducer_name: "Amit Shah",
      introducer_cell: amit.cell_number,
      created_at: t,
    });

    invalidateDbCache();
    return { db: await fetchDbFromSupabase() };
  });
}
