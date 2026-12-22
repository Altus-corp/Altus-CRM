-- Rollback for 20261222_add_email_marketing_module.sql.
-- Drops ONLY the objects that migration created, children before parents. Nothing here touches an
-- existing CRM table. Running it destroys all email campaign / send / suppression history — back up first.
drop table if exists public.email_settings;
drop table if exists public.email_engine_runs;
drop table if exists public.email_inbox_runs;
drop table if exists public.email_inbox_detections;
drop table if exists public.email_inbox_cursors;
drop table if exists public.email_send_overrides;
drop table if exists public.email_suppression;
drop table if exists public.email_replies;
drop table if exists public.email_link_clicks;
drop table if exists public.email_links;
drop table if exists public.email_events;
drop table if exists public.email_messages;
drop table if exists public.email_enrollments;
drop table if exists public.email_campaigns;
drop table if exists public.email_templates;
drop table if exists public.email_account_daily_stats;
drop table if exists public.email_accounts;
drop function if exists public.email_set_updated_at();
