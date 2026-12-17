-- Lets two leads that turn out to be the same person (e.g. an existing lead who
-- later filled the Ambassador website form under a different phone number) be
-- combined into one. The absorbed lead's row is kept, never deleted, so its old
-- id still resolves (merged_into_lead_id) instead of breaking links or history.

alter table public.leads
  add column if not exists merged_into_lead_id uuid references public.leads(id) on delete set null;

create index if not exists leads_merged_into_idx
  on public.leads (merged_into_lead_id);

create table if not exists public.lead_merges (
  id uuid primary key default gen_random_uuid(),
  primary_lead_id uuid not null references public.leads(id) on delete cascade,
  absorbed_lead_id uuid not null references public.leads(id) on delete cascade,
  absorbed_first_name text not null,
  absorbed_last_name text,
  absorbed_email text,
  absorbed_phone text,
  merged_by uuid references auth.users(id) on delete set null,
  merged_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists lead_merges_primary_idx on public.lead_merges (primary_lead_id, created_at desc);

alter table public.lead_merges enable row level security;

drop policy if exists "Admins manage lead merges" on public.lead_merges;
create policy "Admins manage lead merges"
  on public.lead_merges
  for all to authenticated
  using (public.has_role('admin'))
  with check (public.has_role('admin'));
