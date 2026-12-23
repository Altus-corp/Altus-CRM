-- Altus CRM, a million+ leads (plan step 2): database groundwork. This only ADDS things: one add-on, indexes
-- and two read-only functions. No table, row or rule changes, and nothing in the CRM uses them until step 3.
-- At today's size (about 12,000 leads) every index builds in well under a second.

create extension if not exists pg_trgm with schema extensions;

-- Search on name, email, phone and company in one index (the same text crm2_lead_search_text() builds).
create or replace function public.crm2_lead_search_text(first_name text, last_name text, email text, phone text, custom_data jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(custom_data ->> 'company_name', ''))
$$;
create index if not exists leads_search_trgm_idx on public.leads
  using gin (public.crm2_lead_search_text(first_name, last_name, email, phone, custom_data) extensions.gin_trgm_ops);

-- Active leads by resolution, product and stage, follow-up date and newest first; calls by lead.
create index if not exists lead_product_assignments_active_resolution_idx on public.lead_product_assignments (latest_resolution_id) where is_active;
create index if not exists lead_product_assignments_active_product_stage_idx on public.lead_product_assignments (product_id, stage_id) where is_active;
create index if not exists lead_product_assignments_active_follow_up_idx on public.lead_product_assignments (next_follow_up_at) where is_active and next_follow_up_at is not null;
create index if not exists lead_product_assignments_active_created_idx on public.lead_product_assignments (created_at desc, id desc) where is_active;
create index if not exists lead_call_log_assignment_called_idx on public.lead_call_log (lead_product_assignment_id, called_at desc);

-- The filters a lead list sends (all optional; leave a key out to not filter on it):
--   scope_all bool       every active lead (admins, marketing); otherwise:
--   scope_owners uuid[]  leads assigned to these people (a manager's team, or one person)
--   scope_leads uuid[]   these leads only (an Ambassador's imported and channel-partner leads)
--   unassigned bool      only leads with no sales person
--   owners uuid[], owner_none bool       "Sales person" filter (owner_none = Unassigned)
--   products uuid[], stages uuid[]       "Product" / "Stage"
--   resolutions uuid[], not_called bool  "Resolution" (and "Not called"); buckets arrive as their resolutions
--   sources text[]                       "Source" (leads.lead_database)
--   ambassadors uuid[], ambassador_none bool
--   created_from, created_to timestamptz "Created" (leads.created_at)
--   follow_from, follow_to timestamptz, follow_none bool  "Follow-up"
--   q text                               search on name, email, phone and company
--   sort: created | assigned | follow_up | updated | name, dir: asc | desc, offset int, limit int (max 200)
-- One row per lead (a lead with several products comes once, with every matching product's assignment).

create or replace function public.crm2_lead_where(p jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare w text[] := array['a.is_active'];
begin
  if not coalesce((p ->> 'scope_all')::boolean, false) then
    if p ? 'scope_leads' then w := w || format('a.lead_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'scope_leads') x));
    elsif p ? 'scope_owners' then w := w || format('a.assigned_to = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'scope_owners') x));
    else w := w || text 'false'; end if;
  end if;
  if coalesce((p ->> 'unassigned')::boolean, false) then w := w || text 'a.assigned_to is null'; end if;
  if p ? 'owners' or coalesce((p ->> 'owner_none')::boolean, false) then
    w := w || format('(a.assigned_to = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'owners', '[]')) x),
      case when coalesce((p ->> 'owner_none')::boolean, false) then ' or a.assigned_to is null' else '' end);
  end if;
  if p ? 'products' then w := w || format('a.product_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'products') x)); end if;
  if p ? 'stages' then w := w || format('a.stage_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'stages') x)); end if;
  if p ? 'resolutions' or coalesce((p ->> 'not_called')::boolean, false) then
    w := w || format('(a.latest_resolution_id = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'resolutions', '[]')) x),
      case when coalesce((p ->> 'not_called')::boolean, false) then ' or a.latest_resolution_id is null' else '' end);
  end if;
  if p ? 'sources' then w := w || format('l.lead_database = any(%L::text[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'sources') x)); end if;
  if p ? 'ambassadors' or coalesce((p ->> 'ambassador_none')::boolean, false) then
    w := w || format('(l.ambassador_imported_by = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'ambassadors', '[]')) x),
      case when coalesce((p ->> 'ambassador_none')::boolean, false) then ' or l.ambassador_imported_by is null' else '' end);
  end if;
  if p ? 'created_from' then w := w || format('l.created_at >= %L::timestamptz', p ->> 'created_from'); end if;
  if p ? 'created_to' then w := w || format('l.created_at < %L::timestamptz', p ->> 'created_to'); end if;
  if p ? 'follow_from' or p ? 'follow_to' or coalesce((p ->> 'follow_none')::boolean, false) then
    w := w || format('((%s)%s)',
      concat_ws(' and ', 'a.next_follow_up_at is not null',
        case when p ? 'follow_from' then format('a.next_follow_up_at >= %L::timestamptz', p ->> 'follow_from') end,
        case when p ? 'follow_to' then format('a.next_follow_up_at < %L::timestamptz', p ->> 'follow_to') end,
        case when not (p ? 'follow_from' or p ? 'follow_to') then 'false' end),
      case when coalesce((p ->> 'follow_none')::boolean, false) then ' or a.next_follow_up_at is null' else '' end);
  end if;
  if nullif(btrim(p ->> 'q'), '') is not null then
    w := w || format('public.crm2_lead_search_text(l.first_name, l.last_name, l.email, l.phone, l.custom_data) like %L',
      '%' || replace(replace(replace(lower(btrim(p ->> 'q')), '\', '\\'), '%', '\%'), '_', '\_') || '%');
  end if;
  return array_to_string(w, ' and ');
end $$;

-- One page of leads. Returns each lead once, in order, with its matching assignments (product rows).
create or replace function public.crm2_lead_page(p jsonb)
returns table (lead_id uuid, assignment_ids uuid[], sort_at timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  dir text := case when lower(coalesce(p ->> 'dir', 'desc')) = 'asc' then 'asc' else 'desc' end;
  lim int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  off int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  key text := case coalesce(p ->> 'sort', 'created')
    when 'assigned' then 'a.assigned_at' when 'follow_up' then 'a.next_follow_up_at' when 'updated' then 'a.updated_at'
    when 'name' then 'null::timestamptz' else 'l.created_at' end;
  agg text := case when dir = 'asc' then 'min' else 'max' end;
  ord text;
begin
  ord := case when p ->> 'sort' = 'name'
    then format('lower(min(coalesce(l.first_name, %L) || %L || coalesce(l.last_name, %L))) %s, a.lead_id %s', '', ' ', '', dir, dir)
    else format('%s(%s) %s nulls last, a.lead_id %s', agg, key, dir, dir) end;
  return query execute format(
    'select a.lead_id, array_agg(a.id order by a.created_at, a.id), %s(%s)
       from public.lead_product_assignments a join public.leads l on l.id = a.lead_id
      where %s group by a.lead_id order by %s limit %s offset %s',
    agg, key, public.crm2_lead_where(p), ord, lim, off);
end $$;

-- Counts for the same filters: leads and product rows in all, and product rows by resolution, product, stage
-- and sales person, plus unassigned, not called and follow-ups due before now. The CRM turns resolution counts
-- into its priority-stage chips (each person's bucket settings stay in the CRM).
create or replace function public.crm2_lead_counts(p jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare result jsonb;
begin
  execute format($q$
    with m as (select a.id, a.lead_id, a.latest_resolution_id, a.product_id, a.stage_id, a.assigned_to, a.next_follow_up_at
                 from public.lead_product_assignments a join public.leads l on l.id = a.lead_id where %s)
    select jsonb_build_object(
      'leads', (select count(distinct lead_id) from m),
      'rows', (select count(*) from m),
      'unassigned', (select count(*) from m where assigned_to is null),
      'not_called', (select count(*) from m where latest_resolution_id is null),
      'follow_up_due', (select count(*) from m where next_follow_up_at < now()),
      'by_resolution', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(latest_resolution_id::text, 'none') k, count(*) n from m group by 1) x),
      'by_product', (select coalesce(jsonb_object_agg(k, n), '{}') from (select product_id::text k, count(*) n from m where product_id is not null group by 1) x),
      'by_stage', (select coalesce(jsonb_object_agg(k, n), '{}') from (select stage_id::text k, count(*) n from m where stage_id is not null group by 1) x),
      'by_owner', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(assigned_to::text, 'none') k, count(*) n from m group by 1) x))
  $q$, public.crm2_lead_where(p)) into result;
  return result;
end $$;

-- Only the CRM's server calls these (with each person's scope worked out there), never a browser.
revoke all on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb) from public, anon, authenticated;
grant execute on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb) to service_role;
