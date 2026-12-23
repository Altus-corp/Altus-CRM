-- Undo 20261223_lms_feedback.sql. Removes feedback forms and answers, link opens and opt-outs. Notes and
-- fields already written to leads stay in the CRM. Run before 20261223_lms_sharing_rollback.sql.
drop function if exists public.lms_merge_lead_custom(uuid, jsonb);
alter table if exists public.lms_demo_videos drop constraint if exists lms_demo_videos_feedback_form_fk;
update public.lms_demo_videos set feedback_form_id = null where feedback_form_id is not null;
drop table if exists public.lms_demo_optouts, public.lms_feedback_responses, public.lms_demo_opens, public.lms_feedback_forms;
alter table if exists public.lms_demo_share_videos drop column if exists logged_pct;

delete from public.lms_demo_share_events where kind in ('relink_requested', 'relinked', 'opted_out');
alter table if exists public.lms_demo_share_events drop constraint if exists lms_demo_share_events_kind_check;
alter table if exists public.lms_demo_share_events add constraint lms_demo_share_events_kind_check
  check (kind in ('whatsapp', 'email', 'copy', 'nudge', 'stop_requested', 'stopped'));
delete from public.lms_demo_share_blocks where reason = 'opted_out';
alter table if exists public.lms_demo_share_blocks drop constraint if exists lms_demo_share_blocks_reason_check;
alter table if exists public.lms_demo_share_blocks add constraint lms_demo_share_blocks_reason_check
  check (reason in ('do_not_call', 'not_interested'));
delete from public.lms_content_log where entity_type = 'feedback_form';
alter table if exists public.lms_content_log drop constraint if exists lms_content_log_entity_type_check;
alter table if exists public.lms_content_log add constraint lms_content_log_entity_type_check
  check (entity_type in ('learning_video', 'demo_video', 'subject'));
