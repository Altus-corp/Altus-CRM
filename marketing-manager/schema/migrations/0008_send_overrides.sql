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
