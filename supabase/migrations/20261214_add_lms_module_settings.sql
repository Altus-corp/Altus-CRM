-- The LMS module entry in the CRM sidebar (app/lib/crm2/config.ts's MODULES list) is a link out to the
-- separate, standalone Altus LMS application (its own database/auth/deploy — see that project's ADR-002;
-- this table holds no LMS data, only the CRM's own setting for who sees the link).
--
-- Which roles see it is admin-configurable here, rather than hardcoded in MODULES like every other
-- module's `roles` list, because the request was specifically for an admin screen to change this without
-- a code change. One row only (id = 1): there is one LMS module, not one setting per account.
create table if not exists public.lms_module_settings (
  id int primary key default 1,
  enabled_roles text[] not null default '{}',
  url text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint lms_module_settings_singleton check (id = 1)
);

insert into public.lms_module_settings (id) values (1) on conflict (id) do nothing;

alter table public.lms_module_settings enable row level security;

drop policy if exists "Authenticated users read LMS module settings" on public.lms_module_settings;
create policy "Authenticated users read LMS module settings"
  on public.lms_module_settings for select to authenticated using (true);

drop policy if exists "Admins manage LMS module settings" on public.lms_module_settings;
create policy "Admins manage LMS module settings"
  on public.lms_module_settings for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));
