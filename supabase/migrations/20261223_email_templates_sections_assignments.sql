-- Email Marketing — templates split into sections + template assignment.
-- Touches ONLY Email Marketing's own tables (created by 20261222_add_email_marketing_module.sql).
-- No existing CRM table (leads, lead_products, profiles, user_roles, whatsapp_*, …) is changed.
-- Safe to run more than once.
-- Rollback: supabase/migrations/20261223_email_templates_sections_assignments_rollback.sql
--
--   section 'product'   → a template for one product (product_id), e.g. PSO, BSS, Keynote …
--   section 'marketing' → a template for one campaign (campaign_id)
-- Assignment follows the module's role rank (admin → marketing manager → marketing executive) and is
-- enforced in app/lib/email/templates.ts; this table only records who a template was given to.

alter table public.email_templates add column if not exists section text not null default 'product';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'email_templates_section_check') then
    alter table public.email_templates add constraint email_templates_section_check check (section in ('product', 'marketing'));
  end if;
end $$;
alter table public.email_templates add column if not exists campaign_id uuid references public.email_campaigns(id) on delete set null;
create index if not exists email_templates_section_idx on public.email_templates(section, product_id, campaign_id);
create index if not exists email_templates_owner_idx on public.email_templates(created_by);

create table if not exists public.email_template_assignments (
  template_id uuid not null references public.email_templates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (template_id, user_id)
);
create index if not exists email_template_assignments_user_idx on public.email_template_assignments(user_id);

-- Same access model as every email_* table: RLS on, no policy; the app checks permissions in code first.
alter table public.email_template_assignments enable row level security;
