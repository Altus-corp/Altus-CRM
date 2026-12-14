-- Phase 5 schedules (05 §7): follow-up escalation (F8.05) and unopened-share alerts (A9).
insert into lms.job_schedules (name, job_type, cron, timezone) values
  ('followups.escalate', 'followups.escalate', '7 * * * *', 'Asia/Kolkata'),
  ('shares.unopened', 'shares.unopened', '37 * * * *', 'Asia/Kolkata')
on conflict (name) do nothing;
