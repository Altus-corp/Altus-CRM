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
