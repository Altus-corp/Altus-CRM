-- Lets a note on a lead's Activity timeline be edited in place, while still showing it
-- was edited: who last edited it and when. The original note text itself is not kept
-- separately (editing replaces lead_activities.note), matching how the rest of the CRM
-- treats a lead's own fields, but the edit itself is always visible on the activity.
alter table public.lead_activities
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid references auth.users(id) on delete set null,
  add column if not exists edited_by_name text;
