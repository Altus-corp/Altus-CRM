-- Phase 1 · Foundation
-- Schema `lms` holds every application table. It is NOT listed in the API's exposed schemas
-- (supabase/config.jsonc → api.schemas), so the browser's anon key cannot reach it through
-- PostgREST. The server reaches it over a direct Postgres connection (ADR-003).

create extension if not exists citext with schema extensions;

create schema if not exists lms;
revoke all on schema lms from public, anon;

-- Role used by background jobs and system services (`withSystem`). It has no login.
-- RLS policies name it explicitly; it does not bypass RLS.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'lms_system') then
    create role lms_system nologin noinherit;
  end if;
end
$$;
grant lms_system to postgres;
grant usage on schema lms to lms_system, authenticated;

-- Shared trigger: keep updated_at current.
create or replace function lms.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- Settings (Z7). Defaults live in code (src/config/settings-defaults.ts);
-- this table stores only values an Admin has changed. Known keys get a CHECK
-- constraint as the phases that introduce them land.
-- ---------------------------------------------------------------------------
create table lms.settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]{2,63}$'),
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create trigger settings_updated_at before update on lms.settings
  for each row execute function lms.set_updated_at();

-- ---------------------------------------------------------------------------
-- Audit log: insert-only. Grants allow INSERT/SELECT only, and a trigger
-- rejects UPDATE/DELETE even for the table owner.
-- ---------------------------------------------------------------------------
create table lms.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role text,
  action text not null check (length(action) between 3 and 80),
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  request_id text,
  ip_hash text
);
create index audit_log_entity_idx on lms.audit_log (entity_type, entity_id, at desc);
create index audit_log_at_idx on lms.audit_log (at desc);

create or replace function lms.audit_log_is_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only (% is not allowed)', tg_op
    using errcode = 'insufficient_privilege';
end
$$;
create trigger audit_log_no_update before update or delete on lms.audit_log
  for each row execute function lms.audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on lms.audit_log
  for each statement execute function lms.audit_log_is_append_only();

-- ---------------------------------------------------------------------------
-- Background jobs (ADR-004)
-- ---------------------------------------------------------------------------
create type lms.job_status as enum ('queued', 'running', 'succeeded', 'dead', 'cancelled');

create table lms.jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type ~ '^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$'),
  payload jsonb not null default '{}'::jsonb,
  run_at timestamptz not null default now(),
  status lms.job_status not null default 'queued',
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  idempotency_key text unique,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_due_idx on lms.jobs (status, run_at);
create trigger jobs_updated_at before update on lms.jobs
  for each row execute function lms.set_updated_at();

create table lms.job_schedules (
  name text primary key,
  job_type text not null,
  cron text not null,
  timezone text not null default 'Asia/Kolkata',
  enabled boolean not null default true,
  last_enqueued_slot timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger job_schedules_updated_at before update on lms.job_schedules
  for each row execute function lms.set_updated_at();

-- One row per tick. Health uses the newest row for "time since last tick".
create table lms.tick_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  worker_id text not null,
  schedules_enqueued integer not null default 0,
  jobs_claimed integer not null default 0,
  jobs_succeeded integer not null default 0,
  jobs_failed integer not null default 0,
  error text
);
create index tick_runs_started_idx on lms.tick_runs (started_at desc);

-- ---------------------------------------------------------------------------
-- Outbox: every outbound message is written here first and sent by
-- `outbox.dispatch`. Templates (Phase 4) add the template_id foreign key.
-- ---------------------------------------------------------------------------
-- In-app notifications have their own table (Phase 5); the outbox carries external channels only.
create type lms.message_channel as enum ('email', 'whatsapp');
create type lms.message_status as enum
  ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled');

create table lms.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  channel lms.message_channel not null,
  to_address text not null check (length(to_address) between 3 and 320),
  template_id uuid,
  rendered_subject text,
  rendered_body text not null,
  related_type text,
  related_id uuid,
  status lms.message_status not null default 'queued',
  provider_message_id text,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  idempotency_key text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index outbound_messages_due_idx on lms.outbound_messages (status, next_attempt_at);
create index outbound_messages_related_idx on lms.outbound_messages (related_type, related_id);
create trigger outbound_messages_updated_at before update on lms.outbound_messages
  for each row execute function lms.set_updated_at();

-- ---------------------------------------------------------------------------
-- Idempotency keys (05 §5.4) and rate limits (05 §9)
-- ---------------------------------------------------------------------------
create table lms.idempotency_keys (
  key text not null check (length(key) between 8 and 200),
  route text not null,
  actor_id uuid,
  response_status integer not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  unique nulls not distinct (key, route, actor_id)
);
create index idempotency_keys_created_idx on lms.idempotency_keys (created_at);

create table lms.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (bucket, window_start)
);
create index rate_limits_window_idx on lms.rate_limits (window_start);

-- ---------------------------------------------------------------------------
-- Row-level security: on for every table. Browser roles get no grants on
-- operational tables. `lms_system` gets explicit policies.
-- ---------------------------------------------------------------------------
alter table lms.settings enable row level security;
alter table lms.audit_log enable row level security;
alter table lms.jobs enable row level security;
alter table lms.job_schedules enable row level security;
alter table lms.tick_runs enable row level security;
alter table lms.outbound_messages enable row level security;
alter table lms.idempotency_keys enable row level security;
alter table lms.rate_limits enable row level security;

revoke all on all tables in schema lms from public, anon, authenticated;
revoke all on all sequences in schema lms from public, anon, authenticated;
revoke all on all functions in schema lms from public, anon, authenticated;

-- Settings: every signed-in user may read (no secrets are stored here). Writes go
-- through the Admin service as lms_system and are audited.
grant select on lms.settings to authenticated;
create policy settings_read on lms.settings for select to authenticated using (true);

grant select, insert, update, delete on
  lms.settings, lms.jobs, lms.job_schedules, lms.tick_runs, lms.outbound_messages,
  lms.idempotency_keys, lms.rate_limits
  to lms_system;
grant select, insert on lms.audit_log to lms_system;
grant usage on all sequences in schema lms to lms_system;

create policy system_all on lms.settings for all to lms_system using (true) with check (true);
create policy system_all on lms.jobs for all to lms_system using (true) with check (true);
create policy system_all on lms.job_schedules for all to lms_system using (true) with check (true);
create policy system_all on lms.tick_runs for all to lms_system using (true) with check (true);
create policy system_all on lms.outbound_messages for all to lms_system using (true) with check (true);
create policy system_all on lms.idempotency_keys for all to lms_system using (true) with check (true);
create policy system_all on lms.rate_limits for all to lms_system using (true) with check (true);
create policy system_insert on lms.audit_log for insert to lms_system with check (true);
create policy system_read on lms.audit_log for select to lms_system using (true);

-- Built-in schedules. Feature phases add their own (05 §7).
insert into lms.job_schedules (name, job_type, cron, timezone) values
  ('outbox.dispatch', 'outbox.dispatch', '* * * * *', 'Asia/Kolkata'),
  ('system.purge', 'system.purge', '17 * * * *', 'Asia/Kolkata');
