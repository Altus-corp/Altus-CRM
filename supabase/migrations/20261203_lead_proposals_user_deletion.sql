-- lead_proposals.created_by/approved_by referenced auth.users(id) with no ON DELETE
-- action (defaults to NO ACTION, which blocks deletion like RESTRICT). Match the
-- SET NULL pattern already used for leads/lead_activities/etc in
-- 20261112_prepare_user_deletion_history.sql so account deletion isn't blocked by
-- a user's past proposal uploads or approvals.

alter table public.lead_proposals
  drop constraint if exists lead_proposals_created_by_fkey,
  add constraint lead_proposals_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete set null,
  drop constraint if exists lead_proposals_approved_by_fkey,
  add constraint lead_proposals_approved_by_fkey
    foreign key (approved_by) references auth.users(id) on delete set null;
