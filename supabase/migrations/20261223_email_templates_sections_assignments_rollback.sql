-- Rollback for 20261223_email_templates_sections_assignments.sql. Email Marketing tables only.
drop table if exists public.email_template_assignments;
drop index if exists public.email_templates_owner_idx;
drop index if exists public.email_templates_section_idx;
alter table public.email_templates drop constraint if exists email_templates_section_check;
alter table public.email_templates drop column if exists campaign_id;
alter table public.email_templates drop column if exists section;
