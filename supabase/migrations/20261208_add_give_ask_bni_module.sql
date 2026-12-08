-- Give & Ask (BNI-style referral module) — Supabase schema & storage setup.
-- New module under the Marketing module sidebar (/crm → Marketing → Give and Ask). Self-contained:
-- its own tables, not shared with the main `leads` table. Safe to run multiple times.

create extension if not exists pgcrypto;

-- 1) Main introducers / BNI contacts table
create table if not exists public."bni-contacts" (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null,
  cell_number text not null,
  cell_digits text generated always as (right(regexp_replace(cell_number, '\D', '', 'g'), 10)) stored,
  email text not null default '',
  -- Stores document metadata and links: [{ id, name, type, size, path, url, addedAt }]
  -- Actual file binaries live on the cPanel CDN (same one lead attachments use) — see
  -- app/api/give-and-ask/documents/ticket/route.ts. `path` is unused/always "".
  documents jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Cell number is the unique key (last 10 digits compared)
create unique index if not exists idx_bni_contacts_cell_digits
  on public."bni-contacts"(cell_digits);

-- 2) Gives table (foreign key to "bni-contacts".id, indexed)
create table if not exists public.bni_gives (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public."bni-contacts"(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  company text not null default '',
  transfer_to_lead boolean not null default false,
  lead_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_bni_gives_id on public.bni_gives(id);
create index if not exists idx_bni_gives_contact_id on public.bni_gives(contact_id);

-- 3) Asks table (foreign key to "bni-contacts".id, indexed)
create table if not exists public.bni_asks (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public."bni-contacts"(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  company text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_bni_asks_id on public.bni_asks(id);
create index if not exists idx_bni_asks_contact_id on public.bni_asks(contact_id);

-- 4) Sales CRM leads transferred from Gives (own tracking table — a Give's "Transfer to Lead" does not
-- write into the main `leads` table; see app/lib/give-ask/server-actions.ts if that's wanted later).
-- Uses ON DELETE SET NULL so deleting a contact keeps already-created CRM leads.
create table if not exists public.bni_crm_leads (
  id uuid primary key default gen_random_uuid(),
  give_id uuid unique references public.bni_gives(id) on delete set null,
  contact_id uuid references public."bni-contacts"(id) on delete set null,
  status text not null default 'New',
  first_name text not null default '',
  last_name text not null default '',
  company text not null default '',
  introducer_name text not null default '',
  introducer_cell text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_bni_crm_leads_contact_id on public.bni_crm_leads(contact_id);
create index if not exists idx_bni_crm_leads_give_id on public.bni_crm_leads(give_id);

-- 5) Updated-at trigger for "bni-contacts"
create or replace function public.bni_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_bni_contacts_updated_at on public."bni-contacts";
create trigger trg_bni_contacts_updated_at
  before update on public."bni-contacts"
  for each row execute function public.bni_set_updated_at();

-- 6) Row-Level Security — the app talks to these tables through the service-role admin client
-- (createAdminClient, same as the rest of this CRM), which bypasses RLS; these policies are a
-- secondary safety net for any authenticated-role access.
alter table public."bni-contacts" enable row level security;
alter table public.bni_gives enable row level security;
alter table public.bni_asks enable row level security;
alter table public.bni_crm_leads enable row level security;

drop policy if exists "bni contacts authenticated access" on public."bni-contacts";
create policy "bni contacts authenticated access"
  on public."bni-contacts" for all to authenticated using (true) with check (true);

drop policy if exists "bni gives authenticated access" on public.bni_gives;
create policy "bni gives authenticated access"
  on public.bni_gives for all to authenticated using (true) with check (true);

drop policy if exists "bni asks authenticated access" on public.bni_asks;
create policy "bni asks authenticated access"
  on public.bni_asks for all to authenticated using (true) with check (true);

drop policy if exists "bni crm leads authenticated access" on public.bni_crm_leads;
create policy "bni crm leads authenticated access"
  on public.bni_crm_leads for all to authenticated using (true) with check (true);

-- No Supabase Storage bucket here: documents go to the same cPanel CDN as lead attachments
-- (CDN_UPLOAD_URL) — only their metadata/link is kept, in "bni-contacts".documents above.
