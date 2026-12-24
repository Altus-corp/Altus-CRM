-- LMS module · Phase 1 · foundation.
--
-- The LMS lives inside the CRM (top-bar module, crm2 UI) and uses the CRM's own leads, users, roles,
-- DND and lead_activities. Its own data sits in public.lms_* tables. These have RLS enabled with no
-- policies: every read and write goes through the server (service role) after app/lib/lms/guard.ts
-- has checked the caller, the same pattern WhatsApp Marketing uses.
--
-- This file is separate from the standalone LMS port (the `lms` schema, 202612080*/202612090*/
-- 202612100* migrations) and touches none of it.

-- One row holds every LMS rule: the role access matrix and the control rules (LMS rules, screen Z7).
-- The app merges it over its built-in defaults, so a missing key always falls back to a safe value.
create table if not exists public.lms_settings (
  id smallint primary key default 1 check (id = 1),
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.lms_settings (id, value) values (1, '{}'::jsonb) on conflict (id) do nothing;

-- Every rule change: old value, new value, who and when (Z7 rule 2).
create table if not exists public.lms_settings_log (
  id uuid primary key default gen_random_uuid(),
  setting_key text not null,
  old_value jsonb,
  new_value jsonb,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);

create index if not exists lms_settings_log_changed_idx on public.lms_settings_log (changed_at desc);

alter table public.lms_settings enable row level security;
alter table public.lms_settings_log enable row level security;
revoke all on public.lms_settings from anon, authenticated;
revoke all on public.lms_settings_log from anon, authenticated;
