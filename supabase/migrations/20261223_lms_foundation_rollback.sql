-- Rollback for 20261223_lms_foundation.sql. Removes only the two LMS settings tables.
drop table if exists public.lms_settings_log, public.lms_settings;
