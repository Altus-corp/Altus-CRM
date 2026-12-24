-- LMS module · Phase 5 · Prospect watch page (C1) and feedback forms (Z4).
--
-- The prospect opens his tracked link at /demo/<token> with no login. Every open is logged with its
-- device, the furthest point watched is saved every 10 seconds, and the feedback form at the end of the
-- video is saved here and on the lead (temperature, lead fields, a note, and a 2-hour follow-up when he
-- asks for a call). "Stop messages" is recorded as an opt-out that blocks every future send.
--
-- Same pattern as the other LMS files: public.lms_* tables, RLS on with no policies, every read and
-- write goes through the server. Run 20261223_lms_sharing.sql first.

-- Feedback forms (Z4). questions is a list of { id, kind, label, options[{ id, text, temp }], saves,
-- fieldKey, fieldLabel, required }. A saved answer keeps its own copy of each question, so editing a
-- form never changes answers already given.
create table if not exists public.lms_feedback_forms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  show_on_end boolean not null default true,
  show_after_half boolean not null default true,
  show_before boolean not null default false,
  rating_warm_at int not null default 4 check (rating_warm_at between 1 and 5),
  status text not null default 'active' check (status in ('active', 'archived')),
  version int not null default 1 check (version >= 1),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lms_feedback_forms_name_key on public.lms_feedback_forms (lower(btrim(name))) where status = 'active';

-- A demo video points at its form (the field already exists from phase 2; every value is still empty
-- because no form could be picked before this table existed).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lms_demo_videos_feedback_form_fk') then
    update public.lms_demo_videos v set feedback_form_id = null
    where feedback_form_id is not null and not exists (select 1 from public.lms_feedback_forms f where f.id = v.feedback_form_id);
    alter table public.lms_demo_videos add constraint lms_demo_videos_feedback_form_fk
      foreign key (feedback_form_id) references public.lms_feedback_forms(id) on delete set null;
  end if;
end $$;

-- Every open of a tracked link, with the device it was opened on (C1 rule 1).
create table if not exists public.lms_demo_opens (
  id uuid primary key default gen_random_uuid(),
  share_video_id uuid not null references public.lms_demo_share_videos(id) on delete cascade,
  device text not null default '' check (length(device) <= 80),
  created_at timestamptz not null default now()
);
create index if not exists lms_demo_opens_link_idx on public.lms_demo_opens (share_video_id, created_at desc);

-- Watch milestones already written to the lead's timeline (50% and "watched"), so each is noted once.
alter table public.lms_demo_share_videos add column if not exists logged_pct smallint not null default 0;

-- One feedback per tracked link. answers: [{ id, kind, label, answer, saves }] as they were asked.
create table if not exists public.lms_feedback_responses (
  id uuid primary key default gen_random_uuid(),
  share_video_id uuid not null unique references public.lms_demo_share_videos(id) on delete cascade,
  share_id uuid not null references public.lms_demo_shares(id) on delete cascade,
  demo_video_id uuid not null references public.lms_demo_videos(id) on delete restrict,
  lead_id uuid references public.leads(id) on delete set null,
  form_id uuid references public.lms_feedback_forms(id) on delete set null,
  form_version int,
  answers jsonb not null default '[]'::jsonb,
  rating int check (rating is null or rating between 1 and 5),
  temperature text check (temperature is null or temperature in ('hot', 'warm', 'cold')),
  call_requested boolean not null default false,
  call_time text check (call_time is null or length(call_time) <= 80),
  created_at timestamptz not null default now()
);
create index if not exists lms_feedback_responses_share_idx on public.lms_feedback_responses (share_id);
create index if not exists lms_feedback_responses_lead_idx on public.lms_feedback_responses (lead_id);

-- "Stop messages from Altus" (C1 rule 6): consent withdrawn. Matched by mobile and email on every
-- future send, so nobody can send to him again from the LMS.
create table if not exists public.lms_demo_optouts (
  id uuid primary key default gen_random_uuid(),
  phone_key text,
  email text,
  lead_id uuid references public.leads(id) on delete set null,
  share_id uuid references public.lms_demo_shares(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists lms_demo_optouts_phone_idx on public.lms_demo_optouts (phone_key);
create index if not exists lms_demo_optouts_email_idx on public.lms_demo_optouts (lower(email));
create index if not exists lms_demo_optouts_lead_idx on public.lms_demo_optouts (lead_id);

-- New event kinds: the prospect asked for a new link, the sender sent one, the prospect opted out.
alter table public.lms_demo_share_events drop constraint if exists lms_demo_share_events_kind_check;
alter table public.lms_demo_share_events add constraint lms_demo_share_events_kind_check
  check (kind in ('whatsapp', 'email', 'copy', 'nudge', 'stop_requested', 'stopped', 'relink_requested', 'relinked', 'opted_out'));
-- A send can now also be blocked because the person opted out from a watch page.
alter table public.lms_demo_share_blocks drop constraint if exists lms_demo_share_blocks_reason_check;
alter table public.lms_demo_share_blocks add constraint lms_demo_share_blocks_reason_check
  check (reason in ('do_not_call', 'not_interested', 'opted_out'));

-- Feedback forms get the same change history as the other LMS content.
alter table public.lms_content_log drop constraint if exists lms_content_log_entity_type_check;
alter table public.lms_content_log add constraint lms_content_log_entity_type_check
  check (entity_type in ('learning_video', 'demo_video', 'subject', 'feedback_form'));

alter table public.lms_feedback_forms enable row level security;
alter table public.lms_demo_opens enable row level security;
alter table public.lms_feedback_responses enable row level security;
alter table public.lms_demo_optouts enable row level security;

-- Adds feedback answers to the lead's own fields (custom_data) without touching any other field: the
-- new keys are merged into what is there, in one statement.
create or replace function public.lms_merge_lead_custom(p_lead uuid, p_patch jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  update public.leads
  set custom_data = coalesce(custom_data, '{}'::jsonb) || coalesce(p_patch, '{}'::jsonb), updated_at = now()
  where id = p_lead and jsonb_typeof(coalesce(p_patch, '{}'::jsonb)) = 'object';
$$;

revoke all on function public.lms_merge_lead_custom(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.lms_merge_lead_custom(uuid, jsonb) to service_role;
