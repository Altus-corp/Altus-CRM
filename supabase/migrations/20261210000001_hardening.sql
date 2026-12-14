-- Phase 8 · production hardening.
--   1. Erased contacts: after an Admin erases a prospect (data request), only a salted hash of
--      their mobile and email is kept, so they are never re-added or messaged again.
--   2. Retention (OPEN-06): link events and transcripts older than the setting are purged
--      by system.purge; this index keeps that delete cheap.
--   3. ops.watch: every 5 minutes, checks error budgets and tells Admins (deduplicated).

create table lms.erased_contacts (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('mobile', 'email')),
  erased_at timestamptz not null default now()
);
alter table lms.erased_contacts enable row level security;
grant select, insert, update, delete on lms.erased_contacts to lms_system;
create policy system_all on lms.erased_contacts for all to lms_system using (true) with check (true);

create index link_events_at_idx on lms.link_events (at);
create index meeting_transcripts_fetched_idx on lms.meeting_transcripts (fetched_at);

insert into lms.job_schedules (name, job_type, cron, timezone) values
  ('ops.watch', 'ops.watch', '*/5 * * * *', 'Asia/Kolkata')
on conflict (name) do nothing;
