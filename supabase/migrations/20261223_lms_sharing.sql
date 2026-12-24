-- LMS module · Phase 4 · Demo sharing (screens A5–A9).
--
-- Every demo link that leaves Altus goes through the send form, and every send is stored here: who sent
-- which demo videos to which prospect, the lead it created or joined, and one tracked link per video.
-- Opening a link (phase 5) fills the opened / watch columns of lms_demo_share_videos.
--
-- Same pattern as the other LMS files: public.lms_* tables, RLS on with no policies, every read and
-- write goes through the server after app/lib/lms/guard.ts. Nothing here changes an existing CRM table.
-- Run 20261223_lms_foundation.sql, 20261223_lms_content.sql and 20261223_lms_learning.sql first.

-- One row per send: one prospect, one or more videos, one channel.
create table if not exists public.lms_demo_shares (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references auth.users(id) on delete set null,
  sender_role text not null check (sender_role in ('ambassador', 'sales_executive', 'sales_manager', 'admin')),
  -- The lead this send created (lead_created) or was added to. Kept even if the lead is later deleted.
  lead_id uuid references public.leads(id) on delete set null,
  lead_created boolean not null default false,
  -- The lead's owner at the moment of sending, and who gets the introducer credit (LMS rule "Duplicate
  -- lead credit"). Both drive who can see the share later (sent counters scope).
  owner_id uuid references auth.users(id) on delete set null,
  credit_to uuid references auth.users(id) on delete set null,
  prospect_name text not null check (length(btrim(prospect_name)) between 1 and 160),
  phone text not null check (length(phone) <= 30),
  phone_key text not null check (length(phone_key) between 10 and 15),
  email text check (email is null or length(email) <= 254),
  company text check (company is null or length(company) <= 160),
  city text check (city is null or length(city) <= 80),
  relation text check (relation is null or length(relation) <= 80),
  interests text[] not null default '{}',
  channel text not null check (channel in ('whatsapp', 'email', 'link', 'in_person')),
  consent boolean not null default false,
  personal_line text check (personal_line is null or length(personal_line) <= 500),
  message text not null default '',
  -- "Nudge him" (A9): resent when nothing was opened, at most once per the nudge rule.
  nudge_count int not null default 0 check (nudge_count >= 0),
  last_nudged_at timestamptz,
  -- "Request stop" (A9): an Ambassador requests, staff with stop rights stop straight away.
  stop_status text not null default 'none' check (stop_status in ('none', 'requested', 'stopped')),
  stop_requested_at timestamptz,
  stop_requested_by uuid references auth.users(id) on delete set null,
  stopped_at timestamptz,
  stopped_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists lms_demo_shares_sender_idx on public.lms_demo_shares (sender_id, created_at desc);
create index if not exists lms_demo_shares_owner_idx on public.lms_demo_shares (owner_id);
create index if not exists lms_demo_shares_lead_idx on public.lms_demo_shares (lead_id);
create index if not exists lms_demo_shares_phone_idx on public.lms_demo_shares (phone_key);
create index if not exists lms_demo_shares_created_idx on public.lms_demo_shares (created_at desc);

-- One tracked link per video per send. The token is the only thing in the link; code and title are kept
-- as they were when sent. Demo videos are hidden, never deleted, so a sent video can not disappear.
create table if not exists public.lms_demo_share_videos (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.lms_demo_shares(id) on delete cascade,
  demo_video_id uuid not null references public.lms_demo_videos(id) on delete restrict,
  video_code text not null,
  video_title text not null,
  token text not null unique check (length(token) between 16 and 64),
  expires_at timestamptz not null,
  opened_at timestamptz,
  last_opened_at timestamptz,
  open_count int not null default 0 check (open_count >= 0),
  furthest_sec numeric(10, 2) not null default 0 check (furthest_sec >= 0),
  watch_pct numeric(5, 2) not null default 0 check (watch_pct between 0 and 100),
  created_at timestamptz not null default now(),
  unique (share_id, demo_video_id)
);
create index if not exists lms_demo_share_videos_video_idx on public.lms_demo_share_videos (demo_video_id);

-- What was done with a send afterwards: WhatsApp / email opened, links copied (channel "Link"), nudges,
-- stop requests. Kept for staff and for the dashboards of phase 8.
create table if not exists public.lms_demo_share_events (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.lms_demo_shares(id) on delete cascade,
  kind text not null check (kind in ('whatsapp', 'email', 'copy', 'nudge', 'stop_requested', 'stopped')),
  by_user uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists lms_demo_share_events_share_idx on public.lms_demo_share_events (share_id, created_at desc);

-- A6 rule 3: a send stopped because the person is on Do Not Call or marked Not interested / DND. Logged
-- for staff; nothing is sent and no lead is touched.
create table if not exists public.lms_demo_share_blocks (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references auth.users(id) on delete set null,
  prospect_name text not null default '',
  phone_key text,
  email text,
  reason text not null check (reason in ('do_not_call', 'not_interested')),
  lead_id uuid references public.leads(id) on delete set null,
  video_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists lms_demo_share_blocks_created_idx on public.lms_demo_share_blocks (created_at desc);

alter table public.lms_demo_shares enable row level security;
alter table public.lms_demo_share_videos enable row level security;
alter table public.lms_demo_share_events enable row level security;
alter table public.lms_demo_share_blocks enable row level security;

-- A send and its links are written together: either all of it is stored or none of it.
create or replace function public.lms_create_demo_share(p_share jsonb, p_videos jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  insert into public.lms_demo_shares (
    sender_id, sender_role, lead_id, lead_created, owner_id, credit_to, prospect_name, phone, phone_key,
    email, company, city, relation, interests, channel, consent, personal_line, message
  ) values (
    (p_share->>'sender_id')::uuid, p_share->>'sender_role', (p_share->>'lead_id')::uuid,
    coalesce((p_share->>'lead_created')::boolean, false), (p_share->>'owner_id')::uuid, (p_share->>'credit_to')::uuid,
    p_share->>'prospect_name', p_share->>'phone', p_share->>'phone_key', p_share->>'email', p_share->>'company',
    p_share->>'city', p_share->>'relation',
    coalesce(array(select jsonb_array_elements_text(coalesce(p_share->'interests', '[]'::jsonb))), '{}'),
    p_share->>'channel', coalesce((p_share->>'consent')::boolean, false), p_share->>'personal_line',
    coalesce(p_share->>'message', '')
  ) returning id into new_id;

  insert into public.lms_demo_share_videos (share_id, demo_video_id, video_code, video_title, token, expires_at)
  select new_id, (v->>'demo_video_id')::uuid, v->>'video_code', v->>'video_title', v->>'token', (v->>'expires_at')::timestamptz
  from jsonb_array_elements(p_videos) v;

  if not exists (select 1 from public.lms_demo_share_videos where share_id = new_id) then
    raise exception 'A demo send needs at least one video.';
  end if;
  return new_id;
end;
$$;

revoke all on function public.lms_create_demo_share(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.lms_create_demo_share(jsonb, jsonb) to service_role;
