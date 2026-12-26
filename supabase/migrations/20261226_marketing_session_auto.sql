-- Automated emails for Productivity Shastra Orientation (PSO) and Business Scale-Up Shastra Orientation (BSSO).
-- The CRM's own PSO / BSSO leads (lead_product_assignments with scheduled_event_date and stage) decide who gets
-- which stage email; the words come from the template library (only templates whose auto switch is on).
-- Nothing is sent unless: the program's switch below is on, Marketing Manager's engine master switch and the
-- "Send email" approval are on, the send window is open, and the sending account is active with its password.
create table if not exists marketing.session_auto_settings (
  program text primary key check (program in ('PSO','BSSO')),
  enabled boolean not null default false,
  sender_account_key text not null,
  session_time text,            -- e.g. "4:00 PM"
  meeting_id text,
  passcode text,
  zoom_link text,
  register_link text,
  next_date text,               -- next session date, for the no-show email
  executive_name text,
  executive_phone text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into marketing.session_auto_settings(program, sender_account_key, register_link)
values ('PSO','ps','https://productivityshastra.com/register'), ('BSSO','bss','https://businessscaleupshastra.com')
on conflict (program) do nothing;

create table if not exists marketing.session_auto_sends (
  id bigserial primary key,
  assignment_id uuid not null,
  lead_id uuid not null,
  program text not null,
  stage text not null check (stage in ('registered','three_days','one_day','no_show','attended')),
  event_date date not null,
  library_id uuid,
  email text not null,
  status text not null default 'planned' check (status in ('planned','sent','held','skipped','failed')),
  reason text,
  message_id bigint,
  planned_for date not null,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, stage, event_date)
);
create index if not exists session_auto_sends_status_idx on marketing.session_auto_sends(status, planned_for);
alter table marketing.session_auto_settings owner to mm_app;
alter table marketing.session_auto_sends owner to mm_app;
revoke all on marketing.session_auto_settings, marketing.session_auto_sends from anon, authenticated;
