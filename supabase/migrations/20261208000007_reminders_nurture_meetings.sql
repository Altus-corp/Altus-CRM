-- Phase 6: reminders, nurture and meetings (F5, F9, F10).

-- WhatsApp Business API sends need the approved template name and its ordered parameters.
alter table lms.outbound_messages add column provider_template jsonb;

-- Inbound WhatsApp messages and delivery statuses (webhook), kept for idempotency and audit.
create table lms.inbound_messages (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('whatsapp')),
  provider_message_id text not null,
  from_address text not null,
  body text check (length(body) <= 4000),
  kind text not null check (kind in ('reply', 'stop')),
  lead_ids uuid[] not null default '{}',
  received_at timestamptz not null default now(),
  unique (provider, provider_message_id)
);

-- F10.07: the transcript text is private: only the system role reads it, and every staff
-- view goes through the API, which checks meet_transcripts scope and writes an audit row.
create table lms.meeting_transcripts (
  meeting_id uuid primary key references lms.meetings (id) on delete cascade,
  text text not null,
  fetched_at timestamptz not null default now()
);

alter table lms.meetings add column transcript_poll_until timestamptz;
alter table lms.meetings add column transcript_checked_at timestamptz;

do $$
declare t text;
begin
  foreach t in array array['inbound_messages', 'meeting_transcripts'] loop
    execute format('alter table lms.%I enable row level security', t);
    execute format('grant select, insert, update, delete on lms.%I to lms_system', t);
    execute format('create policy system_all on lms.%I for all to lms_system using (true) with check (true)', t);
  end loop;
end $$;

insert into lms.job_schedules (name, job_type, cron, timezone) values
  ('learning.daily', 'learning.daily', '0 9 * * *', 'Asia/Kolkata'),
  ('nurture.dispatch', 'nurture.dispatch', '*/5 * * * *', 'Asia/Kolkata'),
  ('meetings.transcripts', 'meetings.transcripts', '*/10 * * * *', 'Asia/Kolkata')
on conflict (name) do nothing;
