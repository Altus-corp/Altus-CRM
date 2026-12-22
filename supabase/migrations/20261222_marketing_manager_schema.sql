-- Marketing Manager tables in their own "marketing" schema. Touches no existing table.
-- Already applied to the CRM Supabase project on Dec 22, 2026 (migration 20261222132604 marketing_manager_schema_step1).
begin;
create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists marketing;
revoke all on schema marketing from public, anon, authenticated;
set local search_path to marketing, extensions, public;
-- ==== 0000_baseline.sql
-- Altus OS CRM + campaign engine: proposed unified data model (PostgreSQL 15+ / Supabase).
-- All timestamps are timestamptz, stored in UTC and shown in Asia/Kolkata (IST) in the UI.
-- Secrets are never stored in plain text: smtp_credentials.secret_ciphertext is encrypted by the app (AES-256-GCM, key in env).

--> statement-breakpoint
--> statement-breakpoint

-- ---------- users, roles, audit ----------
create table app_users (
  id uuid primary key default gen_random_uuid(),
  email citext unique not null,
  full_name text,
  role text not null check (role in ('owner','admin','manager','agent','viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create table audit_log (
  id bigserial primary key,
  user_id uuid references app_users(id),
  action text not null,               -- e.g. 'smtp_account.create', 'campaign.start', 'suppression.add'
  entity text, entity_id text,
  detail jsonb,                       -- never contains secrets
  at timestamptz not null default now()
);
--> statement-breakpoint

-- ---------- sending infrastructure ----------
create table smtp_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null,                 -- 'Gmail / Google Workspace', 'Brevo', 'Amazon SES', 'Custom SMTP'
  smtp_host text not null, smtp_port int not null, smtp_security text not null check (smtp_security in ('starttls','ssl','none')),
  imap_host text, imap_port int,
  notes text
);
--> statement-breakpoint
create table sender_accounts (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,           -- 'altus','unleashed','ps','bss'
  email citext unique not null,
  display_name text,                  -- 'Manan Vasa'
  provider_id uuid references smtp_providers(id),
  daily_cap int not null,
  warmup_start_cap int, warmup_step int, warmup_step_every_days int default 7,
  warmup_requires_approval boolean not null default true,
  send_window_start time not null default '11:30', send_window_end time not null default '19:30',
  timezone text not null default 'Asia/Kolkata',
  min_gap_seconds int not null default 60,
  status text not null default 'paused' check (status in ('active','paused','disabled','error')),
  offers text[],                      -- e.g. {'Altus OS'} or {'PS','PSO'}
  signature_html text, signature_text text,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create table smtp_credentials (
  sender_account_id uuid primary key references sender_accounts(id) on delete cascade,
  username text not null,
  secret_ciphertext bytea not null,   -- encrypted app password; never returned by any API
  secret_last4 text,                  -- optional hint only
  verified_smtp_at timestamptz, verified_imap_at timestamptz,
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table account_daily_stats (    -- one row per account per IST day (feeds charts + tracker)
  sender_account_id uuid references sender_accounts(id),
  day date not null,
  cap int, sent int default 0, bounced int default 0, replied int default 0, opt_outs int default 0,
  opens int default 0, clicks int default 0, errors int default 0,
  primary key (sender_account_id, day)
);
--> statement-breakpoint
create table worker_heartbeats (
  id bigserial primary key,
  sender_account_id uuid references sender_accounts(id),
  at timestamptz not null default now(),
  mode text,                          -- 'sending','idle','cap_reached','outside_window','blocked','error'
  gates text[], sent_today int, remaining int, last_sent_at timestamptz, detail jsonb
);
--> statement-breakpoint
create table watchdog_events (
  id bigserial primary key,
  sender_account_id uuid references sender_accounts(id),
  at timestamptz not null, dry_run boolean, action text, reason text, detail text, restarts_today int
);
--> statement-breakpoint
create table daily_reports (
  day date not null, generated_at timestamptz not null, is_final boolean default false,
  payload jsonb not null,             -- full daily_report.json
  primary key (day, generated_at)
);
--> statement-breakpoint
create table alerts (
  id bigserial primary key,
  kind text not null check (kind in ('error','stall','bounce_spike','sent_after_suppression','ambiguous_send','auth_failure','cap_reached','other')),
  severity text not null check (severity in ('info','warn','critical')),
  sender_account_id uuid references sender_accounts(id),
  message text not null, detail jsonb,
  opened_at timestamptz not null default now(), resolved_at timestamptz, resolved_by uuid references app_users(id)
);
--> statement-breakpoint

-- ---------- contacts & CRM ----------
create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null, industry text, city text, website text,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create table contacts (
  id uuid primary key default gen_random_uuid(),
  email citext unique not null,
  first_name text, last_name text, full_name text,
  phone text, job_title text, company_id uuid references companies(id),
  city text, country text, industry text,
  source text,                        -- 'kcf','mumbai_oct','wall_e', 'import:<file>'
  likely_fit text,                    -- 'PSO','Altus OS','BSS','Retainer'
  lifecycle_stage text default 'lead' check (lifecycle_stage in ('lead','engaged','replied','meeting','customer','lost')),
  owner_id uuid references app_users(id),
  lead_score int default 0,
  custom jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table tags (id serial primary key, name text unique not null);
--> statement-breakpoint
create table contact_tags (contact_id uuid references contacts(id) on delete cascade, tag_id int references tags(id), primary key (contact_id, tag_id));
--> statement-breakpoint
create table lists (                  -- static lists (imported batches) and dynamic segments
  id uuid primary key default gen_random_uuid(),
  name text not null, kind text not null check (kind in ('static','segment')),
  segment_query jsonb,                -- for kind='segment'
  source_file text,                   -- e.g. 'batch24_ps.csv'
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create table list_members (list_id uuid references lists(id) on delete cascade, contact_id uuid references contacts(id) on delete cascade, added_at timestamptz default now(), primary key (list_id, contact_id));
--> statement-breakpoint
create table notes (
  id bigserial primary key, contact_id uuid references contacts(id) on delete cascade,
  author_id uuid references app_users(id), body text not null, created_at timestamptz not null default now()
);
--> statement-breakpoint
create table tasks (
  id bigserial primary key, contact_id uuid references contacts(id) on delete cascade,
  assignee_id uuid references app_users(id), title text not null, due_at timestamptz,
  status text not null default 'open' check (status in ('open','done','cancelled')), created_at timestamptz default now()
);
--> statement-breakpoint
create table deals (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references contacts(id), company_id uuid references companies(id),
  offer text, stage text not null default 'new', value_inr numeric, owner_id uuid references app_users(id),
  created_at timestamptz default now(), closed_at timestamptz
);
--> statement-breakpoint

-- ---------- do-not-send ----------
create table suppression (
  email citext primary key,
  category text not null check (category in ('hard_bounce','soft_bounce_final','opt_out','not_interested','complaint','manual')),
  reason_raw text,                    -- original reason string from Kartik
  remarks text not null,              -- REQUIRED: every entry gets a remark
  source_message_id bigint,           -- message that caused it, when known
  added_at timestamptz not null, added_by text   -- 'auto_sync','import','user:<email>'
);
--> statement-breakpoint

-- ---------- campaigns, sequences, messages ----------
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,                 -- e.g. 'KCF PSO Nov 2026'
  offer text,                         -- 'Altus OS','PSO','PS','BSS'
  utm_campaign_base text,             -- e.g. 'pso-kcf-2026-11'
  status text not null default 'draft' check (status in ('draft','scheduled','running','paused','completed','archived')),
  legacy_source text,                 -- 'kartik' for imported history
  created_by uuid references app_users(id), created_at timestamptz default now()
);
--> statement-breakpoint
create table sequence_steps (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,
  step_no int not null,               -- 1 = first email, 2 = follow-up 1, 3 = follow-up 2
  min_days_after_first int not null default 0,   -- 0 / 7 / 14
  min_days_after_prev int not null default 0,    -- 0 / 7 / 7
  subject_template text, body_html_template text, body_text_template text,
  thread_with_first boolean not null default true,  -- follow-ups are "Re:" in the same thread
  legacy_list_name text,              -- e.g. 'fu1_batch21_altus'
  unique (campaign_id, step_no)
);
--> statement-breakpoint
create table enrollments (            -- one contact in one campaign
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,
  contact_id uuid references contacts(id) on delete cascade,
  sender_account_id uuid not null references sender_accounts(id),   -- follow-ups ALWAYS use this same sender
  status text not null default 'active' check (status in ('active','replied','bounced','suppressed','completed','stopped')),
  tracking_token text,                -- legacy per-contact eid token
  enrolled_at timestamptz default now(), stopped_reason text,
  unique (campaign_id, contact_id)
);
--> statement-breakpoint
create table messages (
  id bigserial primary key,
  enrollment_id uuid references enrollments(id),
  step_id uuid references sequence_steps(id),
  contact_id uuid references contacts(id),
  sender_account_id uuid references sender_accounts(id),
  legacy_list text, legacy_id text,   -- Kartik (list, id)
  rfc_message_id text unique,         -- '<...@altuscorp.in>'
  in_reply_to text,                   -- parent's rfc_message_id for follow-ups
  subject text, body_html text, body_text text,
  tracking_token text,                -- per-message token for new sends
  status text not null check (status in ('queued','sending','sent','failed','ambiguous','suppressed','skipped')),
  error text,
  scheduled_for timestamptz, sent_at timestamptz,
  is_dry_run boolean not null default false,
  created_at timestamptz default now()
);
--> statement-breakpoint
create index on messages (contact_id, sent_at);
--> statement-breakpoint
create index on messages (sender_account_id, sent_at);
--> statement-breakpoint

create table events (                 -- unified activity stream for the contact timeline
  id bigserial primary key,
  type text not null check (type in ('sent','open','click','reply','bounce','unsubscribe','opt_out','auto_reply','error','suppressed')),
  message_id bigint references messages(id),
  contact_id uuid references contacts(id),
  sender_account_id uuid references sender_accounts(id),
  occurred_at timestamptz not null,
  likely_bot boolean default false,
  meta jsonb default '{}'::jsonb,     -- open: {ua}; bounce: {dsn_status,diag}; reply: {snippet,imap_uid,from}
  source text                         -- 'kartik_sentlog','tracker_sheet','imap_sync','app'
);
--> statement-breakpoint
create index on events (contact_id, occurred_at desc);
--> statement-breakpoint
create index on events (type, occurred_at desc);
--> statement-breakpoint

create table links (
  id bigserial primary key,
  campaign_id uuid references campaigns(id),
  url text not null, label text       -- 'PSO register', 'Altus OS demo'
);
--> statement-breakpoint
create table link_clicks (
  id bigserial primary key,
  event_id bigint references events(id) on delete cascade,
  link_id bigint references links(id),
  url text not null, utm_campaign text, via text,   -- 'landing' (destination-page script) or 'redirect'
  clicked_at timestamptz not null
);
--> statement-breakpoint

create table replies (
  id bigserial primary key,
  message_id bigint references messages(id),        -- our message it answers (thread match)
  contact_id uuid references contacts(id),
  sender_account_id uuid references sender_accounts(id),
  from_email citext, received_at timestamptz, subject text, snippet text,
  rfc_message_id text unique, in_reply_to text,
  classification text check (classification in ('interested','not_interested','opt_out','question','out_of_office','auto_reply','other')),
  handled_by uuid references app_users(id), handled_at timestamptz
);
--> statement-breakpoint

-- Handy views
create view contact_email_summary as
select c.id contact_id, c.email,
  count(*) filter (where e.type='sent') sent,
  count(*) filter (where e.type='open' and not e.likely_bot) opens,
  count(*) filter (where e.type='click' and not e.likely_bot) clicks,
  count(*) filter (where e.type='reply') replies,
  max(e.occurred_at) filter (where e.type='open') last_open,
  max(e.occurred_at) filter (where e.type='click') last_click
from contacts c left join events e on e.contact_id = c.id group by c.id, c.email;
-- ==== 0001_tracker.sql

-- Keep RFC IDs indexed for thread lookup. Legacy exports reuse some IDs.
alter table messages drop constraint messages_rfc_message_id_key;
--> statement-breakpoint
create index messages_rfc_id_idx on messages (rfc_message_id) where rfc_message_id is not null;
--> statement-breakpoint

alter table companies add constraint companies_name_unique unique (name);
--> statement-breakpoint
alter table smtp_providers add constraint smtp_providers_name_unique unique (name);
--> statement-breakpoint
alter table campaigns add column legacy_key text unique;
--> statement-breakpoint
alter table lists add constraint lists_source_file_unique unique (source_file);
--> statement-breakpoint

alter table messages
  add column external_key text unique,
  add column recipient_email citext,
  add column batch_key text,
  add column step_no int check (step_no between 1 and 3),
  add column logged_at timestamptz;
--> statement-breakpoint
create unique index messages_legacy_sent_key on messages (sent_at, legacy_list, legacy_id)
  where status = 'sent' and legacy_list is not null;
--> statement-breakpoint
create index messages_log_at_idx on messages (logged_at desc, id desc);
--> statement-breakpoint
create index messages_log_lookup_idx on messages (batch_key, step_no, status);
--> statement-breakpoint
create index messages_enrollment_step_idx on messages (enrollment_id, step_no, sent_at);
--> statement-breakpoint
create index messages_legacy_lookup_idx on messages (legacy_list, legacy_id);
--> statement-breakpoint

create table tracker_list_rows (
  legacy_list text not null,
  legacy_id text not null,
  contact_id uuid not null references contacts(id),
  step_id uuid not null references sequence_steps(id),
  subject text,
  parent_legacy_id text,
  primary key (legacy_list, legacy_id)
);
--> statement-breakpoint
create index tracker_list_rows_step_idx on tracker_list_rows (step_id, contact_id);
--> statement-breakpoint

alter table events add column external_key text unique;
--> statement-breakpoint
create unique index link_clicks_event_unique on link_clicks (event_id);
--> statement-breakpoint
create index enrollments_tracking_token_idx on enrollments (tracking_token)
  where tracking_token is not null;
--> statement-breakpoint

alter table suppression add column remark_missing boolean not null default false;
--> statement-breakpoint
alter table suppression add constraint suppression_remarks_nonblank check (length(btrim(remarks)) > 0);
--> statement-breakpoint
alter table suppression add constraint suppression_message_fk
  foreign key (source_message_id) references messages(id) on delete set null;
--> statement-breakpoint

-- Auditing in the database covers the import, feed and subsequent writers.
create function audit_suppression_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old is not distinct from new then
    return new;
  end if;
  insert into audit_log (action, entity, entity_id, detail)
  values (
    'suppression.' || lower(tg_op), 'suppression',
    case when tg_op = 'DELETE' then old.email::text else new.email::text end,
    jsonb_build_object(
      'before', case when tg_op <> 'INSERT' then to_jsonb(old) end,
      'after', case when tg_op <> 'DELETE' then to_jsonb(new) end
    )
  );
  return null;
end
$$;
--> statement-breakpoint
create trigger suppression_audit after insert or update or delete on suppression
  for each row execute function audit_suppression_change();
--> statement-breakpoint

alter table worker_heartbeats add constraint worker_heartbeat_account_at_unique unique (sender_account_id, at);
--> statement-breakpoint
alter table watchdog_events add column external_key text unique;
--> statement-breakpoint
alter table alerts add column external_key text unique;
--> statement-breakpoint

create table tracker_state (
  key text primary key,
  captured_at timestamptz not null,
  detail jsonb not null default '{}'
);
--> statement-breakpoint

create table tracker_previews (
  day date primary key,
  captured_at timestamptz not null,
  payload jsonb not null
);
--> statement-breakpoint
create table tracker_sendlog (
  sender_account_id uuid not null references sender_accounts(id),
  day date not null,
  sent int not null,
  bounced int not null,
  primary key (sender_account_id, day)
);
-- ==== 0002_app.sql
alter table sender_accounts
  add column kind text not null default 'smtp',
  add column managed_by_kartik boolean not null default false,
  add column smtp_host text, add column smtp_port int, add column smtp_security text,
  add column imap_host text, add column imap_port int, add column username text,
  add column secret_ciphertext text, add column secret_last4 text,
  add column note text, add column last_test jsonb, add column updated_at timestamptz default now();
--> statement-breakpoint
alter table campaigns
  add column description text,
  add column workflow jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  add column start_at timestamptz, add column end_at timestamptz,
  add column live_enabled boolean not null default false,
  add column color text, add column updated_at timestamptz default now();
--> statement-breakpoint
create table email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null, subject text not null default '',
  mode text not null default 'blocks' check (mode in ('blocks','html')),
  blocks jsonb not null default '[]'::jsonb, html text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null, prefix text not null, key_hash text unique not null,
  created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz
);
--> statement-breakpoint
create table app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
--> statement-breakpoint
create table activity_events (
  id bigserial primary key,
  kind text not null, title text not null, detail jsonb not null default '{}'::jsonb,
  account_key text, campaign_id uuid, source text not null default 'app',
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index activity_events_created_idx on activity_events (created_at desc);
--> statement-breakpoint
create table dashboards (
  id uuid primary key default gen_random_uuid(),
  name text not null, theme text not null default 'forest',
  widgets jsonb not null default '[]'::jsonb, layout jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table buffer_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null, token_ciphertext text not null, token_last4 text,
  organizations jsonb not null default '[]'::jsonb, channels jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), last_synced_at timestamptz, last_error text
);
--> statement-breakpoint
create table social_posts (
  id uuid primary key default gen_random_uuid(),
  buffer_account_id uuid references buffer_accounts(id) on delete set null,
  channel_ids text[] not null default '{}', text text not null default '',
  media jsonb not null default '[]'::jsonb,
  mode text not null default 'addToQueue', due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','pending_approval','queued','scheduled','sent','error')),
  buffer_post_ids jsonb not null default '[]'::jsonb, error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
-- ==== 0003_round2.sql
alter table sender_accounts add column if not exists direct_send boolean not null default false;
--> statement-breakpoint
create index if not exists contacts_custom_gin on contacts using gin (custom);
-- ==== 0004_engine.sql
alter table enrollments add column if not exists current_node text;
--> statement-breakpoint
alter table enrollments add column if not exists next_run_at timestamptz;
--> statement-breakpoint
alter table enrollments add column if not exists started_at timestamptz;
--> statement-breakpoint
alter table enrollments add column if not exists thread_rfc text;
--> statement-breakpoint
alter table enrollments add column if not exists first_subject text;
--> statement-breakpoint
alter table enrollments add column if not exists engine boolean not null default false;
--> statement-breakpoint
create index if not exists enrollments_due on enrollments (next_run_at) where engine and status='active';
--> statement-breakpoint
alter table messages add column if not exists engine_node text;
--> statement-breakpoint
alter table messages add column if not exists provider text;
--> statement-breakpoint
create unique index if not exists messages_engine_dedupe on messages (enrollment_id, engine_node) where engine_node is not null and status in ('sending','sent');
--> statement-breakpoint
create index if not exists messages_sent_at on messages (sent_at desc);
--> statement-breakpoint
alter table api_keys add column if not exists scope text not null default 'standard';
--> statement-breakpoint
create table if not exists engine_runs (
  id bigserial primary key, started_at timestamptz not null default now(), finished_at timestamptz,
  trigger text not null default 'timer', dry_run boolean not null default false,
  processed int not null default 0, sent int not null default 0, skipped int not null default 0, failed int not null default 0,
  note text, detail jsonb not null default '[]'::jsonb
);
--> statement-breakpoint
create index if not exists events_message_type on events (message_id, type);
--> statement-breakpoint
create index if not exists messages_tracking_token on messages (tracking_token) where tracking_token is not null;
-- ==== 0005_auth.sql
-- Auth: login users (reuses app_users, which other tables already reference), refresh-token sessions, recovery codes, login throttling.
alter table app_users alter column email drop not null;
--> statement-breakpoint
alter table app_users drop constraint if exists app_users_role_check;
--> statement-breakpoint
alter table app_users add constraint app_users_role_check check (role in ('owner','admin','manager','agent','viewer','member'));
--> statement-breakpoint
alter table app_users add column if not exists username citext unique,
  add column if not exists password_hash text,
  add column if not exists must_change_password boolean not null default false,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists totp_secret_enc text,
  add column if not exists totp_pending_enc text,
  add column if not exists totp_last_step bigint,
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists locked_until timestamptz,
  add column if not exists updated_at timestamptz default now(),
  add column if not exists last_login_at timestamptz;
--> statement-breakpoint
create table if not exists auth_sessions (
  id uuid primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  family uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  replaced_by uuid,
  ip text,
  user_agent text
);
--> statement-breakpoint
create index if not exists auth_sessions_user on auth_sessions (user_id);
--> statement-breakpoint
create index if not exists auth_sessions_family on auth_sessions (family);
--> statement-breakpoint
create table if not exists auth_recovery_codes (
  id bigserial primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists auth_recovery_user on auth_recovery_codes (user_id);
--> statement-breakpoint
create table if not exists auth_attempts (
  id bigserial primary key,
  ip text not null,
  username text,
  ok boolean not null,
  at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists auth_attempts_ip_at on auth_attempts (ip, at);
-- ==== 0006_inbox.sql
-- Online inbox checking (stage 1, shadow mode). Replies, opt-outs and bounces found by the online IMAP checker
-- are kept here, separate from the Kartik-imported events, so nothing is double counted while both run.
create table if not exists inbox_cursors (
  sender_account_id uuid not null references sender_accounts(id) on delete cascade,
  mailbox text not null default 'INBOX',
  uidvalidity bigint,
  last_uid bigint not null default 0,
  backfill_since timestamptz,
  first_run_at timestamptz,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_status text,
  last_error text,
  last_stats jsonb not null default '{}'::jsonb,
  primary key (sender_account_id, mailbox)
);
--> statement-breakpoint
create table if not exists inbox_detections (
  id bigserial primary key,
  external_key text unique not null,
  source text not null default 'online',
  sender_account_id uuid references sender_accounts(id),
  kind text not null check (kind in ('reply','opt_out','bounce','auto_reply','bounce_delay','unresolved_bounce')),
  target_email citext,
  from_email citext,
  contact_id uuid references contacts(id),
  message_id bigint references messages(id),
  matched_by text,
  rfc_message_id text,
  in_reply_to text,
  imap_uid bigint,
  received_at timestamptz,
  subject text,
  snippet text,
  intents text[],
  reason text,
  remarks text,
  detected_at timestamptz not null default now(),
  pushed_at timestamptz
);
--> statement-breakpoint
create index if not exists inbox_detections_kind_time on inbox_detections (kind, received_at desc);
--> statement-breakpoint
create index if not exists inbox_detections_target on inbox_detections (target_email);
--> statement-breakpoint
create table if not exists inbox_runs (
  id bigserial primary key,
  sender_account_id uuid references sender_accounts(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  trigger text,
  stats jsonb not null default '{}'::jsonb,
  error text
);
--> statement-breakpoint
create index if not exists inbox_runs_account_time on inbox_runs (sender_account_id, started_at desc);
-- ==== 0007_email2fa.sql
-- Email one-time codes as a second 2FA method (alongside the authenticator app). Codes are hashed, expire in 10 minutes,
-- are single use and allow 5 tries. Sends are rate limited per user and per IP from this table.
alter table app_users add column if not exists email2fa_enabled boolean not null default false,
  add column if not exists email2fa_address citext;
--> statement-breakpoint
create table if not exists auth_email_codes (
  id uuid primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  purpose text not null check (purpose in ('login','enroll')),
  address citext not null,
  code_hash text not null,
  ip text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz
);
--> statement-breakpoint
create index if not exists auth_email_codes_user on auth_email_codes (user_id, created_at desc);
--> statement-breakpoint
create index if not exists auth_email_codes_ip on auth_email_codes (ip, created_at desc);
-- ==== 0008_send_overrides.sql
-- Manual sends that went to someone on do-not-send / opted out, after an explicit "send anyway" override.
-- Audit only: an override never removes anyone from the do-not-send list. Campaign sending never overrides.
create table if not exists send_overrides (
  id bigserial primary key,
  occurred_at timestamptz not null default now(),
  actor text not null,
  recipient_email citext not null,
  contact_id uuid,
  sender_account_id uuid,
  message_id bigint,
  test boolean not null default false,
  reasons jsonb not null,
  outcome text not null check (outcome in ('sent','failed')),
  origin text not null default 'kartik'
);
--> statement-breakpoint
create index if not exists send_overrides_email on send_overrides (recipient_email, occurred_at desc);
-- ==== 0009_contact_links.sql
create table if not exists contact_links (
  id bigserial primary key,
  contact_id uuid not null references contacts(id) on delete cascade,
  linked_contact_id uuid not null references contacts(id) on delete cascade,
  reason text not null default 'reply_from',
  source_email citext,
  target_email citext,
  created_at timestamptz not null default now(),
  unique (contact_id, linked_contact_id)
);
--> statement-breakpoint
create index if not exists contact_links_contact_idx on contact_links (contact_id);
--> statement-breakpoint
create index if not exists contact_links_linked_idx on contact_links (linked_contact_id);
-- ==== 0010_social_calendars.sql
create table if not exists content_calendar_items (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  source_tab text not null default 'app',
  is_archive boolean not null default false,
  post_date date,
  status text not null default 'Idea',
  objective text,
  content_type text,
  topic text,
  brief_context text,
  design_brief text,
  drive_link text,
  approval_status text,
  platforms_posted_on text[] not null default '{}',
  facebook_status text,
  instagram_status text,
  linkedin_status text,
  post_links jsonb not null default '{}'::jsonb,
  email_note text,
  whatsapp_note text,
  newsletter_note text,
  remarks text,
  raw jsonb not null default '{}'::jsonb,
  buffer_post_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists content_calendar_items_date_idx on content_calendar_items (is_archive, post_date);
--> statement-breakpoint
create table if not exists content_idea_banks (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  bank text not null check (bank in ('reel_video', 'hook_steps', 'carousel_ideas')),
  title text,
  content text,
  notes text,
  status text,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists content_idea_banks_bank_idx on content_idea_banks (bank);
--> statement-breakpoint
create table if not exists content_type_guides (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  content_type text not null,
  required_fields text,
  caption_tips text,
  design_notes text,
  raw jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table if not exists whatsapp_groups (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  serial_no text,
  name text not null,
  whatsapp_link text,
  week1_day text,
  week2_day text,
  week3_day text,
  week4_day text,
  rules text,
  is_removed boolean not null default false,
  admin_only boolean not null default false,
  notes text,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table if not exists whatsapp_group_weeks (
  id bigserial primary key,
  group_id uuid not null references whatsapp_groups(id) on delete cascade,
  week_label text not null,
  week_date date,
  status text not null default '',
  notes text,
  updated_at timestamptz not null default now(),
  unique (group_id, week_label)
);
--> statement-breakpoint
create index if not exists whatsapp_group_weeks_date_idx on whatsapp_group_weeks (week_date, group_id);
commit;
