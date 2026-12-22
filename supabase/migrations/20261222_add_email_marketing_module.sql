-- Email Marketing — Supabase schema (Marketing module → Email Marketing).
-- ADDITIVE ONLY: creates new tables in the `email_*` namespace. No existing table, column, policy or
-- trigger of the CRM (leads, lead_product_assignments, lead_products, profiles, whatsapp_*, Give & Ask …)
-- is touched; the new tables only REFERENCE leads / lead_product_assignments / lead_products / auth.users.
-- Safe to run more than once.
-- Rollback: supabase/migrations/20261222_add_email_marketing_module_rollback.sql
--
-- Ported from Marketing-Manager (sender_accounts, smtp_credentials, campaigns, sequence_steps,
-- enrollments, messages, events, links, link_clicks, replies, suppression, send_overrides, inbox_*,
-- engine_runs, app_settings, email_templates). Differences from that schema:
--   * contacts → CRM leads: every per-recipient row carries lead_id (+ assignment_id where it matters).
--   * smtp_credentials is folded into email_accounts (one row per sending mailbox), same as whatsapp_accounts.
--   * sequence_steps live in email_campaigns.workflow (jsonb), which is what Marketing-Manager's engine runs.
--   * email addresses are stored lower-cased in plain text (no citext dependency).
--
-- Access model (same as WhatsApp Marketing): the app reaches these tables only through the service-role
-- client AFTER app/lib/email/guard.ts has checked the user's role, so RLS is enabled with NO permissive
-- policy — deny by default for `anon` / `authenticated`.
--
-- Nothing sends by default: accounts start 'paused', and the master switch in email_settings starts off.

create extension if not exists pgcrypto;

-- 1) Sending mailboxes (Gmail SMTP) ---------------------------------------------------------------------
create table if not exists public.email_accounts (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,                        -- short id, e.g. 'altus', 'unleashed', 'ps', 'bss'
  email text not null check (email = lower(email)),
  display_name text not null default '',           -- 'Manan Vasa'
  smtp_host text not null default 'smtp.gmail.com',
  smtp_port int not null default 465,
  smtp_security text not null default 'ssl' check (smtp_security in ('ssl','starttls','none')),
  imap_host text not null default 'imap.gmail.com',
  imap_port int not null default 993,
  username text not null default '',
  -- AES-256-GCM, never returned by any list/detail API; the UI only ever sees secret_last4.
  secret_encrypted text,
  secret_last4 text not null default '',
  verified_smtp_at timestamptz,
  verified_imap_at timestamptz,
  daily_cap int not null default 50 check (daily_cap >= 0),
  warmup_start_cap int,
  warmup_step int,
  warmup_step_every_days int not null default 7,
  warmup_requires_approval boolean not null default true,
  send_window_start time not null default '11:30',
  send_window_end time not null default '19:30',
  timezone text not null default 'Asia/Kolkata',
  min_gap_seconds int not null default 60 check (min_gap_seconds >= 0),
  status text not null default 'paused' check (status in ('active','paused','disabled','error')),
  status_message text not null default '',
  direct_send boolean not null default false,
  product_ids uuid[] not null default '{}',         -- products this mailbox sends for (MM "offers")
  signature_html text not null default '',
  signature_text text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists email_accounts_email_uidx on public.email_accounts(email);

-- 2) Per mailbox, per IST day counters (caps, charts) ---------------------------------------------------
create table if not exists public.email_account_daily_stats (
  account_id uuid not null references public.email_accounts(id) on delete cascade,
  day date not null,
  cap int,
  sent int not null default 0, bounced int not null default 0, replied int not null default 0,
  opt_outs int not null default 0, opens int not null default 0, clicks int not null default 0,
  errors int not null default 0,
  primary key (account_id, day)
);

-- 3) Templates (block editor or raw HTML), optionally per role / per product ------------------------------
create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text not null default '',
  mode text not null default 'blocks' check (mode in ('blocks','html')),
  blocks jsonb not null default '[]'::jsonb,
  html text not null default '',
  role text,                                        -- null = any role; else e.g. 'admin', 'sales_executive'
  product_id uuid references public.lead_products(id) on delete set null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists email_templates_product_idx on public.email_templates(product_id, role);

-- 4) Campaigns (audience from CRM leads / batches; workflow + auto rules) --------------------------------
create table if not exists public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,                               -- e.g. 'KCF PSO Nov 2026'
  product_id uuid references public.lead_products(id) on delete set null,
  batch_date date,                                  -- PSO/BSSO batch (lead_product_assignments.scheduled_event_date)
  utm_campaign_base text,
  status text not null default 'draft' check (status in ('draft','scheduled','running','paused','completed','archived')),
  audience jsonb not null default '{}'::jsonb,      -- lead filter (product, stage, batch, owner …)
  workflow jsonb not null default '{}'::jsonb,      -- nodes/edges (first email, waits, follow-ups, branches)
  rules jsonb not null default '[]'::jsonb,         -- auto rules (on reply / bounce / opt-out …)
  account_ids uuid[] not null default '{}',         -- mailboxes this campaign may send from
  starts_at timestamptz,
  legacy_source text,                               -- 'kartik' for imported history
  legacy_key text unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists email_campaigns_status_idx on public.email_campaigns(status, created_at desc);

-- 5) One lead in one campaign ------------------------------------------------------------------------------
create table if not exists public.email_enrollments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.email_campaigns(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  assignment_id uuid references public.lead_product_assignments(id) on delete set null,
  email text not null check (email = lower(email)), -- recipient at enrolment time
  account_id uuid references public.email_accounts(id) on delete set null,  -- follow-ups use the same mailbox
  status text not null default 'active' check (status in ('active','replied','bounced','suppressed','completed','stopped')),
  stopped_reason text,
  tracking_token text,
  engine boolean not null default true,
  current_node text,
  next_run_at timestamptz,
  started_at timestamptz,
  thread_rfc text,
  first_subject text,
  enrolled_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);
create index if not exists email_enrollments_due_idx on public.email_enrollments(next_run_at) where engine and status = 'active';
create index if not exists email_enrollments_lead_idx on public.email_enrollments(lead_id);
create index if not exists email_enrollments_token_idx on public.email_enrollments(tracking_token) where tracking_token is not null;

-- 6) Every email (queued / sent / failed / dry run) --------------------------------------------------------
create table if not exists public.email_messages (
  id bigserial primary key,
  enrollment_id uuid references public.email_enrollments(id) on delete set null,
  campaign_id uuid references public.email_campaigns(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  assignment_id uuid references public.lead_product_assignments(id) on delete set null,
  account_id uuid references public.email_accounts(id) on delete set null,
  template_id uuid references public.email_templates(id) on delete set null,
  to_email text not null default '',
  step_no int,
  engine_node text,
  rfc_message_id text,
  in_reply_to text,
  subject text not null default '',
  body_html text,
  body_text text,
  tracking_token text,
  status text not null check (status in ('queued','sending','sent','failed','ambiguous','suppressed','skipped')),
  error text,
  provider text,
  scheduled_for timestamptz,
  sent_at timestamptz,
  is_dry_run boolean not null default false,
  legacy_list text,
  legacy_id text,
  created_at timestamptz not null default now()
);
create index if not exists email_messages_lead_idx on public.email_messages(lead_id, sent_at desc);
create index if not exists email_messages_account_idx on public.email_messages(account_id, sent_at desc);
create index if not exists email_messages_campaign_idx on public.email_messages(campaign_id, created_at desc);
create index if not exists email_messages_sent_at_idx on public.email_messages(sent_at desc);
create index if not exists email_messages_rfc_idx on public.email_messages(rfc_message_id) where rfc_message_id is not null;
create index if not exists email_messages_token_idx on public.email_messages(tracking_token) where tracking_token is not null;
-- The engine's "never send the same step twice" guarantee (MM messages_engine_dedupe).
create unique index if not exists email_messages_engine_dedupe on public.email_messages(enrollment_id, engine_node)
  where engine_node is not null and status in ('sending','sent');

-- 7) Activity stream (sent / open / click / reply / bounce / unsubscribe …) -------------------------------
create table if not exists public.email_events (
  id bigserial primary key,
  type text not null check (type in ('sent','open','click','reply','bounce','unsubscribe','opt_out','auto_reply','error','suppressed')),
  message_id bigint references public.email_messages(id) on delete cascade,
  campaign_id uuid references public.email_campaigns(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  account_id uuid references public.email_accounts(id) on delete set null,
  occurred_at timestamptz not null default now(),
  likely_bot boolean not null default false,
  meta jsonb not null default '{}'::jsonb,
  source text,                                      -- 'app', 'imap_sync', 'kartik_sentlog' …
  external_key text unique
);
create index if not exists email_events_lead_idx on public.email_events(lead_id, occurred_at desc);
create index if not exists email_events_type_idx on public.email_events(type, occurred_at desc);
create index if not exists email_events_message_idx on public.email_events(message_id, type);
create index if not exists email_events_campaign_idx on public.email_events(campaign_id, type);

-- 8) Tracked links + clicks ------------------------------------------------------------------------------------
create table if not exists public.email_links (
  id bigserial primary key,
  campaign_id uuid references public.email_campaigns(id) on delete cascade,
  url text not null,
  label text
);
create table if not exists public.email_link_clicks (
  id bigserial primary key,
  event_id bigint unique references public.email_events(id) on delete cascade,
  link_id bigint references public.email_links(id) on delete set null,
  url text not null,
  utm_campaign text,
  via text,                                         -- 'redirect' | 'landing'
  clicked_at timestamptz not null default now()
);

-- 9) Replies found in the mailbox ---------------------------------------------------------------------------
create table if not exists public.email_replies (
  id bigserial primary key,
  message_id bigint references public.email_messages(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  account_id uuid references public.email_accounts(id) on delete set null,
  from_email text,
  received_at timestamptz,
  subject text,
  snippet text,
  rfc_message_id text unique,
  in_reply_to text,
  classification text check (classification in ('interested','not_interested','opt_out','question','out_of_office','auto_reply','other')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz
);
create index if not exists email_replies_lead_idx on public.email_replies(lead_id, received_at desc);

-- 10) Do-not-email list + every deliberate override of it -------------------------------------------------
create table if not exists public.email_suppression (
  email text primary key check (email = lower(email)),
  category text not null check (category in ('hard_bounce','soft_bounce_final','opt_out','not_interested','complaint','manual')),
  reason_raw text,
  remarks text not null check (length(btrim(remarks)) > 0),   -- every entry carries a remark
  remark_missing boolean not null default false,
  source_message_id bigint references public.email_messages(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  added_at timestamptz not null default now(),
  added_by text                                     -- 'auto_sync', 'import', 'user:<id>'
);
create table if not exists public.email_send_overrides (
  id bigserial primary key,
  occurred_at timestamptz not null default now(),
  actor text not null,
  recipient_email text not null,
  lead_id uuid references public.leads(id) on delete set null,
  account_id uuid references public.email_accounts(id) on delete set null,
  message_id bigint references public.email_messages(id) on delete set null,
  test boolean not null default false,
  reasons jsonb not null,
  outcome text not null check (outcome in ('sent','failed')),
  origin text not null default 'crm'
);
create index if not exists email_send_overrides_email_idx on public.email_send_overrides(recipient_email, occurred_at desc);

-- 11) Inbox reader (IMAP: bounces, replies, opt-outs) --------------------------------------------------------
create table if not exists public.email_inbox_cursors (
  account_id uuid not null references public.email_accounts(id) on delete cascade,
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
  primary key (account_id, mailbox)
);
create table if not exists public.email_inbox_detections (
  id bigserial primary key,
  external_key text not null unique,
  source text not null default 'online',
  account_id uuid references public.email_accounts(id) on delete set null,
  kind text not null check (kind in ('reply','opt_out','bounce','auto_reply','bounce_delay','unresolved_bounce')),
  target_email text,
  from_email text,
  lead_id uuid references public.leads(id) on delete set null,
  message_id bigint references public.email_messages(id) on delete set null,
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
create index if not exists email_inbox_detections_kind_idx on public.email_inbox_detections(kind, received_at desc);
create index if not exists email_inbox_detections_target_idx on public.email_inbox_detections(target_email);
create table if not exists public.email_inbox_runs (
  id bigserial primary key,
  account_id uuid references public.email_accounts(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  trigger text,
  stats jsonb not null default '{}'::jsonb,
  error text
);
create index if not exists email_inbox_runs_account_idx on public.email_inbox_runs(account_id, started_at desc);

-- 12) Sending-engine runs (cron every 15 min) -----------------------------------------------------------------
create table if not exists public.email_engine_runs (
  id bigserial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text not null default 'cron',
  dry_run boolean not null default false,
  processed int not null default 0, sent int not null default 0, skipped int not null default 0, failed int not null default 0,
  note text,
  detail jsonb not null default '[]'::jsonb
);
create index if not exists email_engine_runs_started_idx on public.email_engine_runs(started_at desc);

-- 13) Module settings (master send switch etc.) ---------------------------------------------------------------
create table if not exists public.email_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
-- Master switch starts OFF: nothing can be sent until an admin turns it on.
insert into public.email_settings (key, value) values ('sending', '{"allow_send": false}'::jsonb)
  on conflict (key) do nothing;

-- updated_at triggers ----------------------------------------------------------------------------------------
create or replace function public.email_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['email_accounts','email_templates','email_campaigns','email_enrollments','email_settings'] loop
    execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on public.%1$I for each row execute function public.email_set_updated_at()', t);
  end loop;
end $$;

-- Row-Level Security: enabled, deny by default -------------------------------------------------------------
-- No policy on purpose: the app uses the service-role client only, after app/lib/email/guard.ts.
do $$
declare t text;
begin
  foreach t in array array[
    'email_accounts','email_account_daily_stats','email_templates','email_campaigns','email_enrollments',
    'email_messages','email_events','email_links','email_link_clicks','email_replies',
    'email_suppression','email_send_overrides','email_inbox_cursors','email_inbox_detections',
    'email_inbox_runs','email_engine_runs','email_settings'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
