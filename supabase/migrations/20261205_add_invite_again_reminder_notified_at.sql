-- Tracks whether the due-date reminder for an "Invite Again" follow-up has already been raised
-- (crm_notifications, type invite_again_follow_up_due), so the cron job that scans for due dates
-- doesn't notify the same cycle twice. Reset to null whenever a fresh Invite Again date is saved
-- (app/dashboard/leads/actions.ts's updateLeadResolutionInline), so each new date gets its own reminder.
alter table public.lead_product_assignments
  add column if not exists invite_again_reminder_notified_at timestamptz;
