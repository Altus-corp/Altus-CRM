// Give & Ask — domain types, mirrored 1:1 with the Supabase schema (`bni-contacts`, `bni_gives`, `bni_asks`, `bni_crm_leads`).

export type Give = {
  id: string;
  contactId?: string;
  fn: string; // first name
  ln: string; // last name
  co: string; // company
  lead: boolean; // "Transfer to lead" switched on
  leadAt?: string;
  createdAt: string;
};

export type Ask = {
  id: string;
  contactId?: string;
  fn: string;
  ln: string;
  co: string;
  createdAt: string;
};

/** Metadata + cPanel CDN link stored in `"bni-contacts".documents` JSONB. */
export type DocumentRecord = {
  id: string;
  owner: string; // contact id
  name: string;
  type: string;
  size: number;
  path: string; // unused — kept for shape compatibility; always "" (CDN link is permanent, not a storage path)
  url: string; // the CDN's public URL for this file
  addedAt: string;
};

export type Introducer = {
  id: string;
  fn: string;
  ln: string;
  cell: string; // unique key (last 10 digits compared)
  email: string;
  documents?: DocumentRecord[];
  createdAt: string;
  updatedAt?: string;
  gives: Give[];
  asks: Ask[];
};

/** A give that was transferred to the Sales CRM. Name fields are copied from the give. */
export type CrmLead = {
  id: string;
  giveId: string | null;
  introducerId: string | null;
  status: "New";
  createdAt: string;
  fn: string;
  ln: string;
  co: string;
  introducerName: string;
  introducerCell: string;
};

export type Db = { introducers: Introducer[]; leads: CrmLead[] };

export type Draft = { fn: string; ln: string; co: string };
export type IntroducerInput = { fn: string; ln: string; cell: string; email: string };

export type BulkKind = "introducers" | "gives" | "asks";
export type StoredFile = {
  id: string;
  owner: string;
  name: string;
  type: string;
  size: number;
  addedAt: string;
  url?: string;
  path?: string;
  blob?: Blob;
};
