-- Phase 8 · query plans: the top queries from pg_stat_statements (docs/performance.md).

-- 1. Normalised city index for the analytics city filter (loose index scan, 375 ms → 1 ms).
create index if not exists leads_city_norm_idx on lms.leads (initcap(btrim(city)))
  where city is not null and btrim(city) <> '';

-- ── 2. RLS performance ───────────────────────────────────────────────────────────────
-- The helpers are SECURITY DEFINER, so Postgres can't inline them: a policy such as
-- `lms.in_scope_ambassador(ambassador_id)` ran is_admin() and has_role() again for every
-- row (the tracker count took 17 s for an Admin at 10k assignments). The rules below are
-- the same, but the caller's role and scope are computed once per query: role checks are
-- wrapped in `(select …)` (an InitPlan) and scope is an array of ids. Child tables are
-- visible when their parent row is (the parent's own policy applies inside the subquery).

/** SEs whose prospects and Ambassadors the caller sees: themself (SE), their teams (Manager). */
create or replace function lms.scope_se_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.id), '{}') from (
    select lms.uid() as id where lms.has_role('sales_executive')
    union all
    select t.id from lms.my_team_se_ids() as t(id) where lms.has_role('sales_manager')
  ) s where s.id is not null
$$;

/** Ambassadors in the caller's scope (not counting Admin, which sees everyone). */
create or replace function lms.scope_ambassador_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.user_id), '{}') from lms.ambassador_profiles p
  where p.sales_executive_id = any(lms.scope_se_ids())
$$;

/** Users the caller may see besides themself (Admin sees everyone). */
create or replace function lms.visible_user_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct v.id), '{}') from (
    select unnest(lms.scope_ambassador_ids()) as id
    union all
    select t.id from lms.my_team_se_ids() as t(id) where lms.has_role('sales_manager')
    union all
    select p.sales_executive_id from lms.ambassador_profiles p where p.user_id = lms.uid()
    union all
    select t.manager_id from lms.sales_team_members m join lms.sales_teams t on t.id = m.team_id
    where m.user_id = lms.uid()
  ) v where v.id is not null
$$;

-- The per-row helpers keep their meaning (other code and tests may call them).
create or replace function lms.in_scope_ambassador(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.is_admin() or target = any(lms.scope_ambassador_ids())
$$;

create or replace function lms.can_see_lead(l uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.is_admin() or exists (
    select 1 from lms.leads x where x.id = l
      and (x.owner_id = any(lms.scope_se_ids()) or x.introducer_id = any(lms.scope_ambassador_ids())))
$$;

create or replace function lms.can_see_assignment(a uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from lms.learning_assignments x where x.id = a
      and (x.ambassador_id = lms.uid() or lms.in_scope_ambassador(x.ambassador_id)))
$$;

create or replace function lms.can_see_user(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select target = lms.uid() or lms.is_admin() or target = any(lms.visible_user_ids())
$$;

grant execute on function lms.scope_se_ids(), lms.scope_ambassador_ids(), lms.visible_user_ids()
  to authenticated, lms_system;

-- Parents: scope arrays and role checks evaluated once.
drop policy users_read on lms.users;
create policy users_read on lms.users for select to authenticated using (
  id = (select lms.uid()) or (select lms.is_admin()) or id = any((select lms.visible_user_ids())::uuid[]));

drop policy user_roles_read on lms.user_roles;
create policy user_roles_read on lms.user_roles for select to authenticated using (
  user_id = (select lms.uid()) or (select lms.is_admin()) or user_id = any((select lms.visible_user_ids())::uuid[]));

drop policy ambassador_profiles_read on lms.ambassador_profiles;
create policy ambassador_profiles_read on lms.ambassador_profiles for select to authenticated using (
  user_id = (select lms.uid()) or (select lms.is_admin())
  or user_id = any((select lms.scope_ambassador_ids())::uuid[]));

drop policy assignments_read on lms.learning_assignments;
create policy assignments_read on lms.learning_assignments for select to authenticated using (
  ambassador_id = (select lms.uid()) or (select lms.is_admin())
  or ambassador_id = any((select lms.scope_ambassador_ids())::uuid[]));

drop policy leads_read on lms.leads;
create policy leads_read on lms.leads for select to authenticated using (
  (select lms.is_admin()) or owner_id = any((select lms.scope_se_ids())::uuid[])
  or introducer_id = any((select lms.scope_ambassador_ids())::uuid[]));

drop policy tasks_read on lms.tasks;
create policy tasks_read on lms.tasks for select to authenticated using (
  owner_id = (select lms.uid()) or (select lms.is_admin())
  or ((select lms.has_role('sales_manager')) and owner_id in (select lms.my_team_se_ids())));


-- Learning reminders and sender stats: staff in scope (or self).
drop policy reminders_staff on lms.learning_reminders;
create policy reminders_staff on lms.learning_reminders for select to authenticated using (
  (select lms.is_staff()) and ((select lms.is_admin())
    or ambassador_id = any((select lms.scope_ambassador_ids())::uuid[])));

drop policy blocked_read on lms.blocked_send_attempts;
create policy blocked_read on lms.blocked_send_attempts for select to authenticated using (
  sender_id = (select lms.uid()) or (select lms.is_admin())
  or ((select lms.is_staff()) and sender_id = any((select lms.scope_ambassador_ids())::uuid[])));

drop policy sender_stats_read on lms.sender_video_stats;
create policy sender_stats_read on lms.sender_video_stats for select to authenticated using (
  sender_id = (select lms.uid()) or (select lms.is_admin())
  or ((select lms.is_staff()) and sender_id = any((select lms.scope_ambassador_ids())::uuid[])));

-- Role-only tables.
drop policy call_resolutions_read on lms.call_resolutions;
create policy call_resolutions_read on lms.call_resolutions for select to authenticated using ((select lms.is_staff()));
drop policy dnd_read on lms.dnd_entries;
create policy dnd_read on lms.dnd_entries for select to authenticated using ((select lms.is_staff()));
drop policy forms_read on lms.feedback_forms;
create policy forms_read on lms.feedback_forms for select to authenticated using ((select lms.is_staff()));
drop policy form_questions_read on lms.feedback_questions;
create policy form_questions_read on lms.feedback_questions for select to authenticated using ((select lms.is_staff()));
drop policy lead_stages_read on lms.lead_stages;
create policy lead_stages_read on lms.lead_stages for select to authenticated using ((select lms.is_staff()));
drop policy templates_read on lms.message_templates;
create policy templates_read on lms.message_templates for select to authenticated using ((select lms.is_staff()));
drop policy series_read on lms.nurture_series;
create policy series_read on lms.nurture_series for select to authenticated using ((select lms.is_staff()));
drop policy steps_read on lms.nurture_steps;
create policy steps_read on lms.nurture_steps for select to authenticated using ((select lms.is_staff()));
drop policy faq_options_read on lms.faq_options;
create policy faq_options_read on lms.faq_options for select to authenticated using (
  (select lms.is_admin()) or (select lms.has_role('sales_manager')));
drop policy faq_questions_read on lms.faq_questions;
create policy faq_questions_read on lms.faq_questions for select to authenticated using (
  (select lms.is_admin()) or (select lms.has_role('sales_manager')));

drop policy demo_videos_read on lms.demo_videos;
create policy demo_videos_read on lms.demo_videos for select to authenticated using (
  (select lms.is_admin()) or (status = 'active' and kind = 'demo')
  or ((select lms.is_staff()) and status <> 'archived'));

drop policy escalations_staff on lms.escalations;
create policy escalations_staff on lms.escalations for select to authenticated using (
  (select lms.is_admin()) or manager_id = (select lms.uid()) or owner_id = (select lms.uid()));

drop policy videos_read on lms.learning_videos;
create policy videos_read on lms.learning_videos for select to authenticated using (
  (select lms.is_admin()) or (select lms.has_role('sales_manager')) or status = 'published'
  or exists (select 1 from lms.learning_assignments a
             where a.video_id = learning_videos.id and a.ambassador_id = (select lms.uid())));

-- Lead children: visible when the lead is (leads_read applies inside the subquery).
drop policy call_logs_read on lms.call_logs;
create policy call_logs_read on lms.call_logs for select to authenticated using (
  (select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = call_logs.lead_id));
drop policy feedback_read on lms.feedback_responses;
create policy feedback_read on lms.feedback_responses for select to authenticated using (
  (select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = feedback_responses.lead_id));
drop policy activities_read on lms.lead_activities;
create policy activities_read on lms.lead_activities for select to authenticated using (
  (select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = lead_activities.lead_id));
drop policy lead_products_read on lms.lead_products;
create policy lead_products_read on lms.lead_products for select to authenticated using (
  exists (select 1 from lms.leads x where x.id = lead_products.lead_id));
drop policy meetings_read on lms.meetings;
create policy meetings_read on lms.meetings for select to authenticated using (
  (select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = meetings.lead_id));
drop policy runs_read on lms.nurture_runs;
create policy runs_read on lms.nurture_runs for select to authenticated using (
  (select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = nurture_runs.lead_id));
drop policy sends_read on lms.nurture_sends;
create policy sends_read on lms.nurture_sends for select to authenticated using (
  exists (select 1 from lms.nurture_runs r where r.id = nurture_sends.run_id));
drop policy batches_read on lms.share_batches;
create policy batches_read on lms.share_batches for select to authenticated using (
  sender_id = (select lms.uid())
  or ((select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = share_batches.lead_id)));
drop policy channel_events_read on lms.share_channel_events;
create policy channel_events_read on lms.share_channel_events for select to authenticated using (
  exists (select 1 from lms.share_batches b where b.id = share_channel_events.batch_id));
drop policy nudges_read on lms.share_nudges;
create policy nudges_read on lms.share_nudges for select to authenticated using (
  sender_id = (select lms.uid())
  or ((select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = share_nudges.lead_id)));
drop policy stop_requests_read on lms.share_stop_requests;
create policy stop_requests_read on lms.share_stop_requests for select to authenticated using (
  requested_by = (select lms.uid())
  or ((select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = share_stop_requests.lead_id)));
drop policy links_read on lms.tracked_links;
create policy links_read on lms.tracked_links for select to authenticated using (
  ((select lms.is_staff()) and exists (select 1 from lms.leads x where x.id = tracked_links.lead_id))
  or exists (select 1 from lms.share_batches b
             where b.id = tracked_links.share_batch_id and b.sender_id = (select lms.uid())));
drop policy link_events_read on lms.link_events;
create policy link_events_read on lms.link_events for select to authenticated using (
  (select lms.is_staff()) and exists (
    select 1 from lms.tracked_links k join lms.leads x on x.id = k.lead_id where k.id = link_events.link_id));

-- Assignment children: visible when the assignment is.
drop policy progress_read on lms.watch_progress;
create policy progress_read on lms.watch_progress for select to authenticated using (
  exists (select 1 from lms.learning_assignments x where x.id = watch_progress.assignment_id));
drop policy sessions_read on lms.watch_sessions;
create policy sessions_read on lms.watch_sessions for select to authenticated using (
  (select lms.is_staff())
  and exists (select 1 from lms.learning_assignments x where x.id = watch_sessions.assignment_id));
drop policy attempts_read on lms.faq_attempts;
create policy attempts_read on lms.faq_attempts for select to authenticated using (
  exists (select 1 from lms.learning_assignments x where x.id = faq_attempts.assignment_id));
drop policy grants_read on lms.faq_attempt_grants;
create policy grants_read on lms.faq_attempt_grants for select to authenticated using (
  (select lms.is_staff())
  and exists (select 1 from lms.learning_assignments x where x.id = faq_attempt_grants.assignment_id));
drop policy attempt_answers_read on lms.faq_attempt_answers;
create policy attempt_answers_read on lms.faq_attempt_answers for select to authenticated using (
  exists (select 1 from lms.faq_attempts f where f.id = faq_attempt_answers.attempt_id));

-- Team tables: their policies queried each other, so Postgres refused every signed-in
-- read that touched either one ("infinite recursion detected in policy"). Same rules,
-- with the cross-table lookups in SECURITY DEFINER helpers (no RLS inside, no loop).
create or replace function lms.my_managed_team_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(t.id), '{}') from lms.sales_teams t where t.manager_id = lms.uid()
$$;
create or replace function lms.my_member_team_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.team_id), '{}') from lms.sales_team_members m where m.user_id = lms.uid()
$$;
grant execute on function lms.my_managed_team_ids(), lms.my_member_team_ids() to authenticated;

drop policy sales_teams_read on lms.sales_teams;
create policy sales_teams_read on lms.sales_teams for select to authenticated using (
  (select lms.is_admin()) or manager_id = (select lms.uid())
  or id = any((select lms.my_member_team_ids())::uuid[]));
drop policy sales_team_members_read on lms.sales_team_members;
create policy sales_team_members_read on lms.sales_team_members for select to authenticated using (
  (select lms.is_admin()) or user_id = (select lms.uid())
  or team_id = any((select lms.my_managed_team_ids())::uuid[]));
