-- Undo 20261223_lms_learning.sql. Removes everyone's watch progress, FAQ attempts, notes and coaching alerts.
drop table if exists public.lms_coaching_alerts, public.lms_learning_notes, public.lms_faq_attempts, public.lms_learning_progress;
