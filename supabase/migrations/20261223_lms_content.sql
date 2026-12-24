-- LMS module · Phase 2 · admin content.
--
-- Learning videos (the ordered path every Ambassador follows, screens Z1 and Z2), the FAQ asked after
-- each one, the subjects they are grouped by, and the demo videos Ambassadors show and send (Z3).
-- Video and thumbnail files live on the CRM's existing cPanel CDN; only their URLs are stored here.
--
-- Same pattern as 20261223_lms_foundation.sql: public.lms_* tables, RLS on with no policies, every read
-- and write goes through the server after app/lib/lms/guard.ts has checked the caller. Run the
-- foundation file first. Nothing here touches the standalone `lms` schema.

-- Subjects group learning videos ("Ambassador program", "Selling skills"…). Archived, never deleted,
-- so a video keeps its subject name in history.
create table if not exists public.lms_subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  tone text not null default 'rose',
  sort_order int not null default 0,
  is_archived boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lms_subjects_name_uq on public.lms_subjects (lower(btrim(name))) where not is_archived;

-- One learning video. sort_order is its Sr. No. on the path; ideal_day is "Day N after joining".
-- version goes up only when the video file itself is replaced (Z1 rule 3, Z2 "require rewatch").
create table if not exists public.lms_learning_videos (
  id uuid primary key default gen_random_uuid(),
  sort_order int not null default 0,
  subject_id uuid references public.lms_subjects(id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '',
  tags text[] not null default '{}',
  video_url text,
  thumbnail_url text,
  duration_sec int check (duration_sec is null or duration_sec >= 0),
  ideal_day int not null default 1 check (ideal_day between 0 and 3650),
  is_required boolean not null default true,
  sequential_lock boolean not null default true,
  require_rewatch boolean not null default false,
  faq_pass_pct int not null default 70 check (faq_pass_pct between 0 and 100),
  faq_retakes int not null default 3 check (faq_retakes between 1 and 10),
  faq_shuffle boolean not null default true,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  version int not null default 1 check (version >= 1),
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lms_learning_videos_order_idx on public.lms_learning_videos (status, sort_order);

-- The FAQ after a video. options = [{ "id": "…", "text": "…", "correct": true|false }].
-- Attempts (phase 3) keep their own copy of the question, so editing or removing one never changes a
-- result that was already recorded.
create table if not exists public.lms_faq_questions (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  sort_order int not null default 0,
  kind text not null check (kind in ('single', 'multi', 'truefalse')),
  question text not null check (length(btrim(question)) between 1 and 500),
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  explanation text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lms_faq_questions_video_idx on public.lms_faq_questions (video_id, sort_order);

-- Demo videos (Z3). code_no / code are given by the database on insert and can never change, so renaming
-- a video never breaks links or analytics. feedback_form_id, nurture_series_id and templates point at the
-- feedback forms (phase 5), nurture series and message templates (phase 7); those phases add the keys.
create table if not exists public.lms_demo_videos (
  id uuid primary key default gen_random_uuid(),
  code_no int not null unique,
  code text not null unique,
  product_id uuid references public.lead_products(id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '',
  tag text not null default '',
  video_url text,
  thumbnail_url text,
  duration_sec int check (duration_sec is null or duration_sec >= 0),
  feedback_form_id uuid,
  nurture_series_id uuid,
  templates jsonb not null default '{}'::jsonb,
  send_scope text not null default 'everyone' check (send_scope in ('everyone', 'staff', 'ambassadors', 'selected')),
  send_user_ids uuid[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'hidden')),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.lms_demo_video_code()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- One admin adds a demo video at a time in practice; the lock makes two saves at the same moment
    -- queue up instead of both picking the same number.
    lock table public.lms_demo_videos in share row exclusive mode;
    new.code_no := coalesce((select max(code_no) from public.lms_demo_videos), 0) + 1;
    new.code := 'DV-' || lpad(new.code_no::text, 3, '0');
  elsif new.code_no is distinct from old.code_no or new.code is distinct from old.code then
    raise exception 'A demo video code never changes.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists lms_demo_video_code on public.lms_demo_videos;
create trigger lms_demo_video_code before insert or update on public.lms_demo_videos
for each row execute function public.lms_demo_video_code();

-- Every change to LMS content, with who and when (Z2 rule 4). One row per save; `changes` holds
-- { field: [old, new] } for an edit.
create table if not exists public.lms_content_log (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('learning_video', 'demo_video', 'subject')),
  entity_id uuid not null,
  action text not null,
  summary text not null default '',
  changes jsonb not null default '{}'::jsonb,
  version int,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists lms_content_log_entity_idx on public.lms_content_log (entity_type, entity_id, changed_at desc);

-- Drag to reorder (Z1 rule 1): renumber the whole path in one statement so Sr. No. is never left with
-- gaps or duplicates halfway through.
create or replace function public.lms_reorder_learning_videos(ordered_ids uuid[])
returns void
language sql
set search_path = public
as $$
  update public.lms_learning_videos v
     set sort_order = o.pos, updated_at = now()
    from unnest(ordered_ids) with ordinality as o(id, pos)
   where v.id = o.id and v.sort_order is distinct from o.pos;
$$;

-- Replace a video's FAQ in one transaction: keep the questions still listed (by id), add new ones,
-- remove the rest. questions = [{ id?, kind, question, options, explanation }] in display order.
create or replace function public.lms_replace_faq(target_video uuid, questions jsonb)
returns void
language plpgsql
set search_path = public
as $$
declare
  q jsonb;
  pos int := 0;
  keep uuid[] := '{}';
  qid uuid;
begin
  for q in select * from jsonb_array_elements(coalesce(questions, '[]'::jsonb)) loop
    pos := pos + 1;
    qid := nullif(q->>'id', '')::uuid;
    if qid is not null and exists (select 1 from public.lms_faq_questions where id = qid and video_id = target_video) then
      update public.lms_faq_questions
         set sort_order = pos, kind = q->>'kind', question = q->>'question', options = coalesce(q->'options', '[]'::jsonb),
             explanation = coalesce(q->>'explanation', ''), updated_at = now()
       where id = qid;
    else
      insert into public.lms_faq_questions (video_id, sort_order, kind, question, options, explanation)
      values (target_video, pos, q->>'kind', q->>'question', coalesce(q->'options', '[]'::jsonb), coalesce(q->>'explanation', ''))
      returning id into qid;
    end if;
    keep := keep || qid;
  end loop;
  delete from public.lms_faq_questions where video_id = target_video and not (id = any(keep));
end;
$$;

alter table public.lms_subjects enable row level security;
alter table public.lms_learning_videos enable row level security;
alter table public.lms_faq_questions enable row level security;
alter table public.lms_demo_videos enable row level security;
alter table public.lms_content_log enable row level security;
revoke all on public.lms_subjects, public.lms_learning_videos, public.lms_faq_questions, public.lms_demo_videos, public.lms_content_log from anon, authenticated;
revoke all on function public.lms_reorder_learning_videos(uuid[]) from public, anon, authenticated;
revoke all on function public.lms_replace_faq(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.lms_demo_video_code() from public, anon, authenticated;
-- The CRM server (service role) is the only caller of these two helpers.
grant execute on function public.lms_reorder_learning_videos(uuid[]) to service_role;
grant execute on function public.lms_replace_faq(uuid, jsonb) to service_role;
