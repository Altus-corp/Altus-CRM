-- Undo 20261223_lms_content.sql. Removes LMS learning videos, FAQs, subjects, demo videos and their
-- change log. Files already uploaded to the CDN are not deleted.
drop function if exists public.lms_replace_faq(uuid, jsonb);
drop function if exists public.lms_reorder_learning_videos(uuid[]);
drop table if exists public.lms_content_log, public.lms_faq_questions, public.lms_learning_videos, public.lms_demo_videos, public.lms_subjects;
drop function if exists public.lms_demo_video_code();
