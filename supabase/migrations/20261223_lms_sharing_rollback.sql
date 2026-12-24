-- Undo 20261223_lms_sharing.sql. Removes every demo send, its tracked links, events and blocked attempts.
-- Leads and lead notes created by sends stay in the CRM.
drop function if exists public.lms_create_demo_share(jsonb, jsonb);
drop table if exists public.lms_demo_share_blocks, public.lms_demo_share_events, public.lms_demo_share_videos, public.lms_demo_shares;
