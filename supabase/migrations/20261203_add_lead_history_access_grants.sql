-- When a departing user's leads are transferred to a specific replacement (not
-- returned to the unassigned pool), the new owner shouldn't automatically see
-- the previous owner's activity history. One row per (lead, new owner) tracks
-- whether that history is hidden, requested, or granted (in full or a date range).
create table if not exists public.lead_history_access_grants (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  restricted_user_id uuid not null references auth.users(id) on delete cascade,
  restricted_before timestamptz not null,
  access_level text not null default 'none' check (access_level in ('none', 'requested', 'full', 'range')),
  range_start timestamptz,
  range_end timestamptz,
  requested_at timestamptz,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (lead_id, restricted_user_id)
);

create index if not exists lead_history_access_grants_user_idx
  on public.lead_history_access_grants (restricted_user_id);

alter table public.lead_history_access_grants enable row level security;

-- Writes only ever happen through server actions using the service-role client
-- (deleteUserAccount, the request/grant actions) after their own permission
-- check, same convention as crm_notifications / crm_targets — select-only here.
drop policy if exists "Users read own history grants" on public.lead_history_access_grants;
create policy "Users read own history grants"
  on public.lead_history_access_grants for select to authenticated
  using (restricted_user_id = (select auth.uid()) or public.has_role('admin'));
