-- Altus OS CRM + campaign engine: proposed unified data model (PostgreSQL 15+ / Supabase).
-- All timestamps are timestamptz, stored in UTC and shown in Asia/Kolkata (IST) in the UI.
-- Secrets are never stored in plain text: smtp_credentials.secret_ciphertext is encrypted by the app (AES-256-GCM, key in env).

create extension if not exists citext;
--> statement-breakpoint
create extension if not exists pgcrypto;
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
