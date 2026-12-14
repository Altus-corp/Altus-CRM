-- Phase 2 · Identity, organisation, permissions and configuration (06 §2, 04).
--
-- Access model (ADR-011):
--   * Screens read as role `authenticated` with the user's JWT claims, so the SELECT
--     policies below decide which rows a user can see, even if a query forgets a filter.
--   * Commands (writes) authorise in the service layer and run as `lms_system`, which has
--     explicit grants and `system_all` policies. The acting user is recorded in audit_log.
--   * Browser roles (anon) have no access to schema lms at all.

-- ── Enums ────────────────────────────────────────────────────────────────────────────
create type lms.lms_role as enum ('ambassador', 'sales_executive', 'sales_manager', 'admin');
create type lms.user_status as enum ('invited', 'active', 'suspended');
create type lms.lms_feature as enum (
  'my_learning', 'staff_learning_columns', 'change_target_date', 'demo_send',
  'sent_counters', 'demo_leads', 'stop_nurture', 'meet_transcripts', 'content_rules'
);
create type lms.lms_scope as enum (
  'none', 'own', 'own_team', 'team', 'full', 'owned', 'stage_only', 'request', 'yes', 'view', 'edit'
);

-- ── Users ────────────────────────────────────────────────────────────────────────────
create table lms.users (
  id uuid primary key,                               -- = auth.users.id
  full_name text not null check (length(btrim(full_name)) between 2 and 120),
  email extensions.citext not null unique,
  mobile_e164 text unique check (mobile_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  photo_path text,
  status lms.user_status not null default 'invited',
  invited_at timestamptz,
  activated_at timestamptz,
  suspended_at timestamptz,
  suspended_reason text,
  last_seen_at timestamptz,
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger users_updated_at before update on lms.users
  for each row execute function lms.set_updated_at();

create table lms.user_roles (
  user_id uuid not null references lms.users (id) on delete cascade,
  role lms.lms_role not null,
  granted_by uuid references lms.users (id),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
create index user_roles_role_idx on lms.user_roles (role);

create table lms.sales_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 2 and 80),
  manager_id uuid not null references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger sales_teams_updated_at before update on lms.sales_teams
  for each row execute function lms.set_updated_at();
create index sales_teams_manager_idx on lms.sales_teams (manager_id);

create table lms.sales_team_members (
  team_id uuid not null references lms.sales_teams (id) on delete cascade,
  user_id uuid not null unique references lms.users (id),   -- an SE is in one team
  added_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create table lms.ambassador_profiles (
  user_id uuid primary key references lms.users (id) on delete cascade,
  joined_on date not null,
  agreement_signed_on date,
  sales_executive_id uuid not null references lms.users (id),
  city text check (length(city) <= 80),
  region text check (length(region) <= 80),
  learning_path_id uuid,                                    -- FK added with learning_paths
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger ambassador_profiles_updated_at before update on lms.ambassador_profiles
  for each row execute function lms.set_updated_at();
create index ambassador_profiles_se_idx on lms.ambassador_profiles (sales_executive_id);

-- The assigned Sales Executive must hold the sales_executive role (06 §2).
create function lms.check_ambassador_se() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from lms.user_roles
    where user_id = new.sales_executive_id and role = 'sales_executive'
  ) then
    raise exception 'assigned sales executive does not hold the sales_executive role'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ambassador_profiles_se_role before insert or update of sales_executive_id
  on lms.ambassador_profiles for each row execute function lms.check_ambassador_se();

-- ── Permission matrix (Z7 "Access by role") ──────────────────────────────────────────
create table lms.role_permissions (
  role lms.lms_role not null,
  feature lms.lms_feature not null,
  scope lms.lms_scope not null,
  updated_by uuid references lms.users (id),
  updated_at timestamptz not null default now(),
  primary key (role, feature)
);

insert into lms.role_permissions (role, feature, scope) values
  ('ambassador', 'my_learning', 'own'), ('sales_executive', 'my_learning', 'own'),
  ('sales_manager', 'my_learning', 'own'), ('admin', 'my_learning', 'own'),
  ('ambassador', 'staff_learning_columns', 'none'), ('sales_executive', 'staff_learning_columns', 'own_team'),
  ('sales_manager', 'staff_learning_columns', 'team'), ('admin', 'staff_learning_columns', 'full'),
  ('ambassador', 'change_target_date', 'none'), ('sales_executive', 'change_target_date', 'own_team'),
  ('sales_manager', 'change_target_date', 'team'), ('admin', 'change_target_date', 'full'),
  ('ambassador', 'demo_send', 'yes'), ('sales_executive', 'demo_send', 'yes'),
  ('sales_manager', 'demo_send', 'yes'), ('admin', 'demo_send', 'yes'),
  ('ambassador', 'sent_counters', 'own'), ('sales_executive', 'sent_counters', 'own_team'),
  ('sales_manager', 'sent_counters', 'team'), ('admin', 'sent_counters', 'full'),
  ('ambassador', 'demo_leads', 'stage_only'), ('sales_executive', 'demo_leads', 'owned'),
  ('sales_manager', 'demo_leads', 'team'), ('admin', 'demo_leads', 'full'),
  ('ambassador', 'stop_nurture', 'request'), ('sales_executive', 'stop_nurture', 'owned'),
  ('sales_manager', 'stop_nurture', 'team'), ('admin', 'stop_nurture', 'full'),
  ('ambassador', 'meet_transcripts', 'none'), ('sales_executive', 'meet_transcripts', 'owned'),
  ('sales_manager', 'meet_transcripts', 'team'), ('admin', 'meet_transcripts', 'full'),
  ('ambassador', 'content_rules', 'none'), ('sales_executive', 'content_rules', 'none'),
  ('sales_manager', 'content_rules', 'view'), ('admin', 'content_rules', 'edit');

-- Guard rails (AMB-16): two cells are business invariants, not preferences.
create function lms.role_permissions_locked() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.role = 'ambassador' and new.feature = 'staff_learning_columns' and new.scope <> 'none')
     or (new.role = 'admin' and new.feature = 'content_rules' and new.scope <> 'edit') then
    raise exception 'this permission is locked (AMB-16)' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger role_permissions_lock before insert or update on lms.role_permissions
  for each row execute function lms.role_permissions_locked();

-- ── Configuration (AMB-11: the LMS is standalone) ────────────────────────────────────
create table lms.products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  name text not null check (length(btrim(name)) between 2 and 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create type lms.stage_kind as enum ('open', 'meeting', 'won', 'lost');
create table lms.lead_stages (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references lms.products (id),          -- null = all products
  label text not null check (length(btrim(label)) between 2 and 60),
  position integer not null,
  kind lms.stage_kind not null default 'open',
  is_initial boolean not null default false,
  active boolean not null default true,
  unique nulls not distinct (product_id, label)
);
create unique index lead_stages_one_initial on lms.lead_stages (coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid)) where is_initial;

create type lms.resolution_effect as enum ('none', 'meeting', 'callback', 'not_interested', 'dnd', 'unreachable');
create table lms.call_resolutions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references lms.products (id),
  label text not null check (length(btrim(label)) between 2 and 60),
  effect lms.resolution_effect not null default 'none',
  position integer not null,
  active boolean not null default true,
  unique nulls not distinct (product_id, label)
);

create table lms.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 2 and 60)
);
create table lms.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 2 and 40)
);
create table lms.holidays (
  date date primary key,
  label text not null check (length(btrim(label)) between 2 and 80)
);

create table lms.saved_views (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references lms.users (id) on delete cascade,
  screen text not null,
  name text not null check (length(btrim(name)) between 1 and 60),
  config jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, screen, name)
);

create table lms.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references lms.users (id) on delete cascade,
  kind text not null,
  title text not null check (length(title) <= 160),
  body text check (length(body) <= 600),
  href text check (href is null or href ~ '^/[^/]'),
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on lms.notifications (user_id, read_at, created_at desc);

-- Sensitive outbound messages (login and reset links) have their body cleared after
-- sending, so live credentials are not kept in the database.
alter table lms.outbound_messages add column redact_after_send boolean not null default false;

-- ── Scope helpers used by RLS policies (04 §6 layer 3) ───────────────────────────────
-- SECURITY DEFINER so they can read the org tables regardless of the caller's policies;
-- they only answer yes/no questions about the current user.
create function lms.uid() returns uuid
language sql stable set search_path = '' as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;

create function lms.has_role(r lms.lms_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from lms.user_roles ur join lms.users u on u.id = ur.user_id
    where ur.user_id = lms.uid() and ur.role = r and u.status = 'active'
  )
$$;

create function lms.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.has_role('admin')
$$;

create function lms.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.has_role('sales_executive') or lms.has_role('sales_manager') or lms.has_role('admin')
$$;

-- Sales Executives in the teams the current user manages.
create function lms.my_team_se_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from lms.sales_team_members m
  join lms.sales_teams t on t.id = m.team_id
  where t.manager_id = lms.uid()
$$;

-- "Own team" (SE) / "Team" (Manager) / "Full" (Admin) for an Ambassador (04 §2).
create function lms.in_scope_ambassador(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.is_admin() or exists (
    select 1 from lms.ambassador_profiles p
    where p.user_id = target
      and (
        (p.sales_executive_id = lms.uid() and lms.has_role('sales_executive'))
        or (lms.has_role('sales_manager') and p.sales_executive_id in (select lms.my_team_se_ids()))
      )
  )
$$;

-- Users the current user may see: self, Ambassadors in scope, their own SE and team-mates
-- (names on screens), and everyone for Admin.
create function lms.can_see_user(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select target = lms.uid()
    or lms.is_admin()
    or lms.in_scope_ambassador(target)
    or (lms.has_role('sales_manager') and target in (select lms.my_team_se_ids()))
    or exists (select 1 from lms.ambassador_profiles p where p.user_id = lms.uid() and p.sales_executive_id = target)
    or exists (
      select 1 from lms.sales_team_members m join lms.sales_teams t on t.id = m.team_id
      where m.user_id = lms.uid() and t.manager_id = target
    )
$$;

grant execute on all functions in schema lms to authenticated, lms_system;

-- ── RLS ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'users', 'user_roles', 'sales_teams', 'sales_team_members', 'ambassador_profiles',
    'role_permissions', 'products', 'lead_stages', 'call_resolutions', 'subjects', 'tags',
    'holidays', 'saved_views', 'notifications'
  ] loop
    execute format('alter table lms.%I enable row level security', t);
    execute format('revoke all on lms.%I from public, anon, authenticated', t);
    execute format('grant select on lms.%I to authenticated', t);
    execute format('grant select, insert, update, delete on lms.%I to lms_system', t);
    execute format('create policy system_all on lms.%I for all to lms_system using (true) with check (true)', t);
  end loop;
end $$;
grant usage on all sequences in schema lms to lms_system;

create policy users_read on lms.users for select to authenticated using (lms.can_see_user(id));
create policy user_roles_read on lms.user_roles for select to authenticated using (lms.can_see_user(user_id));
create policy sales_teams_read on lms.sales_teams for select to authenticated
  using (lms.is_admin() or manager_id = lms.uid()
         or id in (select team_id from lms.sales_team_members where user_id = lms.uid()));
create policy sales_team_members_read on lms.sales_team_members for select to authenticated
  using (lms.is_admin() or user_id = lms.uid()
         or team_id in (select id from lms.sales_teams where manager_id = lms.uid()));
create policy ambassador_profiles_read on lms.ambassador_profiles for select to authenticated
  using (user_id = lms.uid() or lms.in_scope_ambassador(user_id));
create policy role_permissions_read on lms.role_permissions for select to authenticated using (true);
create policy products_read on lms.products for select to authenticated using (true);
create policy subjects_read on lms.subjects for select to authenticated using (true);
create policy tags_read on lms.tags for select to authenticated using (true);
create policy holidays_read on lms.holidays for select to authenticated using (true);
create policy lead_stages_read on lms.lead_stages for select to authenticated using (lms.is_staff());
create policy call_resolutions_read on lms.call_resolutions for select to authenticated using (lms.is_staff());
create policy saved_views_own on lms.saved_views for select to authenticated using (user_id = lms.uid());
create policy notifications_own on lms.notifications for select to authenticated using (user_id = lms.uid());

-- ── Seed configuration that matches the wireframes (AMB-11) ─────────────────────────
insert into lms.products (code, name) values
  ('ALTUS_OS', 'Altus OS'), ('PS', 'PS'), ('PSO', 'PSO'), ('BSSO', 'BSSO');

insert into lms.lead_stages (product_id, label, position, kind, is_initial) values
  (null, 'Qualified', 1, 'open', true),
  (null, 'Contacted', 2, 'open', false),
  (null, 'Meeting scheduled', 3, 'meeting', false),
  (null, 'Proposal sent', 4, 'meeting', false),
  (null, 'Negotiation', 5, 'meeting', false),
  (null, 'Won', 6, 'won', false),
  (null, 'Lost', 7, 'lost', false),
  (null, 'Not interested', 8, 'lost', false);

insert into lms.call_resolutions (product_id, label, effect, position) values
  (null, 'Interested · book a meeting', 'meeting', 1),
  (null, 'Call back later', 'callback', 2),
  (null, 'Needs more videos', 'none', 3),
  (null, 'Not reachable', 'unreachable', 4),
  (null, 'Wrong number', 'unreachable', 5),
  (null, 'Not interested', 'not_interested', 6),
  (null, 'Do not call', 'dnd', 7);

insert into lms.subjects (name) values
  ('Basics'), ('Product'), ('Selling'), ('Process'), ('Compliance');
insert into lms.tags (name) values
  ('Onboarding'), ('Demo'), ('Pricing'), ('Objections'), ('Case study'), ('Manufacturing'), ('Retail');

-- Email shares copy the Ambassador (A7 rule 2).
alter table lms.outbound_messages add column cc_address text check (length(cc_address) <= 320);
