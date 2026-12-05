-- Broaden the Do Not Call family this trigger (see 20261102_enforce_status_resolution_workspace_rules.sql)
-- clears today's Focused Leads placement for, to match app/dashboard/leads/actions.ts's
-- updateLeadResolutionInline: adds "Escalated" and "Already Done", and makes the "I will get back"
-- match tolerant of its renamed/merged variants ("I will get Back/Don't follow up") and the
-- "I wil get back" typo some products were configured with, instead of only an exact "i will get
-- back" after punctuation/space normalization (which a trailing "/don't follow up" or apostrophe
-- would still fail to match).

create or replace function public.apply_resolution_workspace_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  resolution_key text;
begin
  if new.latest_resolution_id is null then
    return new;
  end if;

  select lower(regexp_replace(trim(regexp_replace(name, '[''’]', '', 'g')), '[,_/[:space:]-]+', ' ', 'g'))
    into resolution_key
  from public.lead_resolutions
  where id = new.latest_resolution_id;

  -- Assigned ownership is deliberately retained for every outcome below.
  -- Only today's Focused Leads placement is cleared.
  if resolution_key in (
    'dnd',
    'not interested',
    'lost',
    'wrong number',
    'old graduate',
    'abandoned',
    'escalated',
    'already done'
  ) or resolution_key ~ '^i\s*wi?ll?\s*get\s*back\b' then
    new.focused_on := null;
  end if;

  -- An abandoned lead returns to the admin pool and cannot keep a follow-up.
  if resolution_key = 'abandoned' then
    new.next_follow_up_at := null;
    new.assigned_to := null;
  end if;

  return new;
end;
$$;

-- Repair work that was marked before this broadened rule existed.
update public.lead_product_assignments as assignment
set
  focused_on = null,
  updated_at = now()
from public.lead_resolutions as resolution
where resolution.id = assignment.latest_resolution_id
  and (
    lower(regexp_replace(trim(regexp_replace(resolution.name, '[''’]', '', 'g')), '[,_/[:space:]-]+', ' ', 'g')) in (
      'dnd',
      'not interested',
      'lost',
      'wrong number',
      'old graduate',
      'abandoned',
      'escalated',
      'already done'
    )
    or lower(regexp_replace(trim(regexp_replace(resolution.name, '[''’]', '', 'g')), '[,_/[:space:]-]+', ' ', 'g')) ~ '^i\s*wi?ll?\s*get\s*back\b'
  )
  and assignment.focused_on is not null;
