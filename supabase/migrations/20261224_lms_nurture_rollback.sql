-- Rollback for 20261224_lms_nurture.sql. Removes the nurture series, their steps and emails, and the
-- message templates. Demo videos keep working; their "Nurture series" goes back to empty.
alter table public.lms_demo_videos drop constraint if exists lms_demo_videos_nurture_series_fk;
update public.lms_demo_videos set nurture_series_id = null where nurture_series_id is not null;

delete from public.lms_content_log where entity_type in ('nurture_series', 'message_template');
alter table public.lms_content_log drop constraint if exists lms_content_log_entity_type_check;
alter table public.lms_content_log add constraint lms_content_log_entity_type_check
  check (entity_type in ('learning_video', 'demo_video', 'subject', 'feedback_form'));

drop table if exists public.lms_nurture_emails;
drop table if exists public.lms_nurture_steps;
drop table if exists public.lms_nurture_series;
drop table if exists public.lms_message_templates;
