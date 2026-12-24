-- Rollback of 20261225_lms_meet.sql (LMS phase 9). Removes the LMS Meet tables and the 'action' follow-up
-- kind. The Meets themselves (public.lead_google_meetings) and the lead timeline are not touched.
-- Action-point follow-ups are deleted, because the old kind rule does not allow them.
delete from public.lms_followups where kind = 'action';
drop index if exists public.lms_followups_meet_idx;
alter table public.lms_followups drop column if exists meet_id;
alter table public.lms_followups drop constraint if exists lms_followups_kind_check;
alter table public.lms_followups add constraint lms_followups_kind_check check (kind in ('demo', 'retry', 'coaching'));
drop table if exists public.lms_transcript_views;
drop table if exists public.lms_meets;
