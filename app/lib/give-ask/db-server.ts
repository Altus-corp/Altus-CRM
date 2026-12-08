import "server-only";
import { unstable_cache } from "next/cache";
import {
  BNI_ASKS_TABLE,
  BNI_CONTACTS_TABLE,
  BNI_GIVES_TABLE,
  BNI_LEADS_TABLE,
  getSupabaseServerClient,
} from "./supabase";
import type { Ask, CrmLead, Db, DocumentRecord, Give, Introducer } from "./types";

type ContactRow = {
  id: string;
  first_name: string;
  last_name: string;
  cell_number: string;
  email: string | null;
  documents: DocumentRecord[] | null;
  created_at: string;
  updated_at: string | null;
};

type GiveRow = {
  id: string;
  contact_id: string;
  first_name: string;
  last_name: string;
  company: string;
  transfer_to_lead: boolean;
  lead_at: string | null;
  created_at: string;
};

type AskRow = {
  id: string;
  contact_id: string;
  first_name: string;
  last_name: string;
  company: string;
  created_at: string;
};

type LeadRow = {
  id: string;
  give_id: string | null;
  contact_id: string | null;
  status: string;
  first_name: string;
  last_name: string;
  company: string;
  introducer_name: string;
  introducer_cell: string;
  created_at: string;
};

export const EMPTY_DB: Db = { introducers: [], leads: [] };
export const GIVE_ASK_CACHE_TAG = "give-ask-db";

export async function fetchDbFromSupabase(): Promise<Db> {
  const sb = getSupabaseServerClient();
  const [contactsRes, givesRes, asksRes, leadsRes] = await Promise.all([
    sb.from(BNI_CONTACTS_TABLE).select("id, first_name, last_name, cell_number, email, documents, created_at, updated_at").order("created_at", { ascending: true }),
    sb.from(BNI_GIVES_TABLE).select("id, contact_id, first_name, last_name, company, transfer_to_lead, lead_at, created_at").order("created_at", { ascending: true }),
    sb.from(BNI_ASKS_TABLE).select("id, contact_id, first_name, last_name, company, created_at").order("created_at", { ascending: true }),
    sb.from(BNI_LEADS_TABLE).select("id, give_id, contact_id, status, first_name, last_name, company, introducer_name, introducer_cell, created_at").order("created_at", { ascending: false }),
  ]);

  if (contactsRes.error) throw new Error(contactsRes.error.message);
  if (givesRes.error) throw new Error(givesRes.error.message);
  if (asksRes.error) throw new Error(asksRes.error.message);
  if (leadsRes.error) throw new Error(leadsRes.error.message);

  const givesByContact = new Map<string, Give[]>();
  for (const g of (givesRes.data ?? []) as GiveRow[]) {
    const arr = givesByContact.get(g.contact_id) ?? [];
    arr.push({
      id: g.id,
      contactId: g.contact_id,
      fn: g.first_name ?? "",
      ln: g.last_name ?? "",
      co: g.company ?? "",
      lead: !!g.transfer_to_lead,
      leadAt: g.lead_at ?? undefined,
      createdAt: g.created_at,
    });
    givesByContact.set(g.contact_id, arr);
  }

  const asksByContact = new Map<string, Ask[]>();
  for (const a of (asksRes.data ?? []) as AskRow[]) {
    const arr = asksByContact.get(a.contact_id) ?? [];
    arr.push({
      id: a.id,
      contactId: a.contact_id,
      fn: a.first_name ?? "",
      ln: a.last_name ?? "",
      co: a.company ?? "",
      createdAt: a.created_at,
    });
    asksByContact.set(a.contact_id, arr);
  }

  const introducers: Introducer[] = ((contactsRes.data ?? []) as ContactRow[]).map((c) => ({
    id: c.id,
    fn: c.first_name,
    ln: c.last_name,
    cell: c.cell_number,
    email: c.email ?? "",
    documents: Array.isArray(c.documents) ? c.documents : [],
    createdAt: c.created_at,
    updatedAt: c.updated_at ?? undefined,
    gives: givesByContact.get(c.id) ?? [],
    asks: asksByContact.get(c.id) ?? [],
  }));

  const leads: CrmLead[] = ((leadsRes.data ?? []) as LeadRow[]).map((l) => ({
    id: l.id,
    giveId: l.give_id,
    introducerId: l.contact_id,
    status: "New",
    createdAt: l.created_at,
    fn: l.first_name ?? "",
    ln: l.last_name ?? "",
    co: l.company ?? "",
    introducerName: l.introducer_name ?? "",
    introducerCell: l.introducer_cell ?? "",
  }));

  return { introducers, leads };
}

export const getCachedDb = unstable_cache(fetchDbFromSupabase, [GIVE_ASK_CACHE_TAG], {
  tags: [GIVE_ASK_CACHE_TAG],
  revalidate: 60,
});
