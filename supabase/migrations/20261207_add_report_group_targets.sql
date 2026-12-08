-- Per-person weekly target for each Targets-dashboard activity bucket (ACTIVITY_TARGET_GROUPS in
-- app/lib/crm2/config.ts): "Pitched / Meeting / Demo Given", "Proposal Sent / Agreement Sent",
-- "Delivered / Proposal Signed / Agreement Signed/Waived / Registered". Applies to both sales people
-- (actual = leads they own) and Ambassadors (actual = leads they referred).
-- Stored the same way product_targets already is: one jsonb map, keyed by activity-group key,
-- value = weekly target. Daily/weekly/monthly cadence is a UI-only conversion (toBaseCadence),
-- same as every other field on this table — nothing extra to store for that.
alter table public.crm_targets add column if not exists activity_targets jsonb not null default '{}'::jsonb;
