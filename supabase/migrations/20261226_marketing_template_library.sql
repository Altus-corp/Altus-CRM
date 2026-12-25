-- Template library for Marketing Manager inside Altus CRM (branch crm-speed-email-templates). Applied to the CRM
-- Supabase on Dec 26, 2026. Run order: this file, _0_render, then _seed_1 to _seed_4. Safe to run more than once.
--
-- The finished templates live in the tables that already existed:
--   marketing.email_templates   60 emails (12 emails x 5 designs), mode 'html', shown under Marketing Manager > Templates.
--   public.whatsapp_templates   24 WhatsApp templates in Meta's format, status 'DRAFT' (not sent to Meta). Each goes to
--                               Meta for review only when someone presses Submit to Meta on it.
-- Three small new tables hold what the old tables have no place for:
--   marketing.template_copy         the words of each email (one row per program and stage), shared by its 5 designs.
--   marketing.template_library      which template is which program, stage and design, and its automation switch.
--   marketing.template_niche_proof  fill-ins per industry niche / registration category for {{Industry_Proof_Line}},
--                                   {{Proof_Video_Name}}, {{Proof_Video_Link}} (Altus proof library sheet, Dec 25).
-- Undo: 20261226_marketing_template_library_rollback.sql.

create table if not exists marketing.template_copy (
  copy_key text primary key,
  program text not null,
  stage text not null,
  content jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists marketing.template_library (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('email', 'whatsapp')),
  program text not null check (program in ('PSO', 'BSS', 'ALTUS')),
  stage text not null,
  stage_label text not null,
  variant integer not null default 1,
  design text,
  design_note text,
  name text not null,
  subject text,
  preheader text,
  merge_tags text[] not null default '{}',
  source text not null default 'claude 2026-12-26',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  copy_key text references marketing.template_copy (copy_key),
  email_template_id uuid references marketing.email_templates (id) on delete set null,
  whatsapp_template_id uuid,
  auto_enabled boolean not null default false,
  auto_updated_at timestamptz,
  auto_updated_by uuid,
  unique (channel, name)
);
create index if not exists template_library_lookup on marketing.template_library (channel, program, stage, variant);

create table if not exists marketing.template_niche_proof (
  id bigserial primary key,
  lookup_by text not null,
  value text not null,
  usual_category text,
  match_words text,
  pso_line text, pso_link text, pso_proof_id text,
  bss_line text, bss_link text, bss_proof_id text,
  video_name text, video_link text, video_thumb text, video_proof_id text,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (lookup_by, value)
);

-- Like every other Marketing Manager table: owned by mm_app, read and written by the server only.
alter table marketing.template_copy owner to mm_app;
alter table marketing.template_library owner to mm_app;
alter table marketing.template_niche_proof owner to mm_app;
alter sequence marketing.template_niche_proof_id_seq owner to mm_app;
revoke all on marketing.template_library, marketing.template_niche_proof, marketing.template_copy from anon, authenticated;
