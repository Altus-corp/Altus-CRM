-- Rollback of 20261223_lms_sales.sql (LMS phase 6). Removes the demo follow-ups, target dates, learning
-- reminders and extra FAQ attempts. Leads, call resolutions and stages written to the CRM by closed
-- follow-ups stay on the leads.
drop table if exists public.lms_faq_extra_attempts;
drop table if exists public.lms_learning_reminders;
drop table if exists public.lms_learning_target_log;
drop table if exists public.lms_learning_targets;
drop table if exists public.lms_followups;
