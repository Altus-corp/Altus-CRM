-- Altus CRM, a million+ leads (plan step 3): the rest of the lead-list filters, in the step 2 functions.
-- Replaces crm2_lead_where and crm2_lead_counts (both read-only); no table, row or rule changes.
-- New filter keys (all optional, on top of step 2's):
--   bucket_resolutions uuid[], bucket_null_new bool, bucket_null_called bool
--        "Priority stage": a resolution in that stage, or (no resolution yet and never called) = New,
--        or (no resolution yet but called) = Approach, as the CRM works it out today
--   called bool                    called at least once (a call in the last 60 days, or a call note)
--   exclude_resolutions uuid[]     leave these out (for example the Lost / DND ones)
--   owner_set bool                 only leads with a sales person
--   product_none bool              also leads with no product yet (Uncategorized)
--   follow_ranges [[from, to], ...] follow-up in any of these ranges (null = open end)
--   q now also finds a lead by its lead number
--   ambassadors now also matches the Channel Partner tagged on the lead, as the CRM shows it
-- Counts also return by_source (for the Source chip's choices), null_called (no resolution but called) and, when lost_resolutions is sent,
-- follow_up_due_live (follow-up before due_before, default now) and owned_uncalled_live, both leaving out
-- those resolutions. A page can now hold up to 1,000 leads.

create or replace function public.crm2_lead_called_sql() returns text language sql immutable set search_path = '' as $$
  select '(exists (select 1 from public.lead_activities x where x.lead_product_assignment_id = a.id and x.activity_type = ''call'')'
      || ' or exists (select 1 from public.lead_call_log c where c.lead_product_assignment_id = a.id and c.called_at >= now() - interval ''60 days''))'
$$;

create or replace function public.crm2_lead_where(p jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  w text[] := array['a.is_active'];
  called text := public.crm2_lead_called_sql();
  ids text;
  parts text[];
  r jsonb;
begin
  if not coalesce((p ->> 'scope_all')::boolean, false) then
    if p ? 'scope_leads' then w := w || format('a.lead_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'scope_leads') x));
    elsif p ? 'scope_owners' then w := w || format('a.assigned_to = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'scope_owners') x));
    else w := w || text 'false'; end if;
  end if;
  if coalesce((p ->> 'unassigned')::boolean, false) then w := w || text 'a.assigned_to is null'; end if;
  if coalesce((p ->> 'owner_set')::boolean, false) then w := w || text 'a.assigned_to is not null'; end if;
  if p ? 'owners' or coalesce((p ->> 'owner_none')::boolean, false) then
    w := w || format('(a.assigned_to = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'owners', '[]')) x),
      case when coalesce((p ->> 'owner_none')::boolean, false) then ' or a.assigned_to is null' else '' end);
  end if;
  if p ? 'products' or coalesce((p ->> 'product_none')::boolean, false) then
    w := w || format('(a.product_id = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'products', '[]')) x),
      case when coalesce((p ->> 'product_none')::boolean, false) then ' or a.product_id is null' else '' end);
  end if;
  if p ? 'stages' then w := w || format('a.stage_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'stages') x)); end if;
  if p ? 'resolutions' or coalesce((p ->> 'not_called')::boolean, false) then
    w := w || format('(a.latest_resolution_id = any(%L::uuid[])%s)', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'resolutions', '[]')) x),
      case when coalesce((p ->> 'not_called')::boolean, false) then ' or a.latest_resolution_id is null' else '' end);
  end if;
  if p ? 'bucket_resolutions' or coalesce((p ->> 'bucket_null_new')::boolean, false) or coalesce((p ->> 'bucket_null_called')::boolean, false) then
    parts := array[format('a.latest_resolution_id = any(%L::uuid[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'bucket_resolutions', '[]')) x))];
    if coalesce((p ->> 'bucket_null_new')::boolean, false) then parts := parts || format('(a.latest_resolution_id is null and not %s)', called); end if;
    if coalesce((p ->> 'bucket_null_called')::boolean, false) then parts := parts || format('(a.latest_resolution_id is null and %s)', called); end if;
    w := w || ('(' || array_to_string(parts, ' or ') || ')');
  end if;
  if p ? 'exclude_resolutions' then
    w := w || format('(a.latest_resolution_id is null or not (a.latest_resolution_id = any(%L::uuid[])))', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'exclude_resolutions') x));
  end if;
  if p ? 'called' then w := w || case when (p ->> 'called')::boolean then called else 'not ' || called end; end if;
  if p ? 'sources' then w := w || format('l.lead_database = any(%L::text[])', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'sources') x)); end if;
  if p ? 'ambassadors' or coalesce((p ->> 'ambassador_none')::boolean, false) then
    ids := (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'ambassadors', '[]')) x)::text;
    -- The Channel Partner tagged on the lead comes first; the importing Ambassador only when there is none.
    w := w || format('(coalesce((select cp.ambassador_id from public.lead_channel_partners cp where cp.lead_id = l.id limit 1), l.ambassador_imported_by) = any(%L::uuid[])%s)', ids,
      case when coalesce((p ->> 'ambassador_none')::boolean, false) then ' or coalesce((select cp.ambassador_id from public.lead_channel_partners cp where cp.lead_id = l.id limit 1), l.ambassador_imported_by) is null' else '' end);
  end if;
  if p ? 'created_from' then w := w || format('l.created_at >= %L::timestamptz', p ->> 'created_from'); end if;
  if p ? 'created_to' then w := w || format('l.created_at < %L::timestamptz', p ->> 'created_to'); end if;
  if p ? 'follow_from' or p ? 'follow_to' or coalesce((p ->> 'follow_none')::boolean, false) or p ? 'follow_ranges' then
    parts := '{}';
    if p ? 'follow_from' or p ? 'follow_to' then
      parts := parts || concat_ws(' and ', 'a.next_follow_up_at is not null',
        case when p ? 'follow_from' then format('a.next_follow_up_at >= %L::timestamptz', p ->> 'follow_from') end,
        case when p ? 'follow_to' then format('a.next_follow_up_at < %L::timestamptz', p ->> 'follow_to') end);
    end if;
    for r in select * from jsonb_array_elements(coalesce(p -> 'follow_ranges', '[]')) loop
      parts := parts || concat_ws(' and ', 'a.next_follow_up_at is not null',
        case when r ->> 0 is not null then format('a.next_follow_up_at >= %L::timestamptz', r ->> 0) end,
        case when r ->> 1 is not null then format('a.next_follow_up_at < %L::timestamptz', r ->> 1) end);
    end loop;
    if coalesce((p ->> 'follow_none')::boolean, false) then parts := parts || text 'a.next_follow_up_at is null'; end if;
    w := w || ('(' || coalesce(nullif(array_to_string(parts, ') or ('), ''), 'false') || ')');
    w[array_length(w, 1)] := '(' || w[array_length(w, 1)] || ')';
  end if;
  if nullif(btrim(p ->> 'q'), '') is not null then
    w := w || format('(public.crm2_lead_search_text(l.first_name, l.last_name, l.email, l.phone, l.custom_data) like %L%s)',
      '%' || replace(replace(replace(lower(btrim(p ->> 'q')), '\', '\\'), '%', '\%'), '_', '\_') || '%',
      -- A number on its own also finds the lead with that lead number.
      case when btrim(p ->> 'q') ~ '^[0-9]{1,15}$' then format(' or l.lead_number = %L::bigint', btrim(p ->> 'q')) else '' end);
  end if;
  return array_to_string(w, ' and ');
end $$;

-- One page of leads. Returns each lead once, in order, with its matching assignments (product rows).
create or replace function public.crm2_lead_page(p jsonb)
returns table (lead_id uuid, assignment_ids uuid[], sort_at timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  dir text := case when lower(coalesce(p ->> 'dir', 'desc')) = 'asc' then 'asc' else 'desc' end;
  lim int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 1000);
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

create or replace function public.crm2_lead_counts(p jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  result jsonb;
  lost text := format('%L::uuid[]', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(coalesce(p -> 'lost_resolutions', '[]')) x));
begin
  execute format($q$
    with m as (select a.id, a.lead_id, l.lead_database, a.latest_resolution_id, a.product_id, a.stage_id, a.assigned_to, a.next_follow_up_at,
                      (a.latest_resolution_id is null and %s) as null_called
                 from public.lead_product_assignments a join public.leads l on l.id = a.lead_id where %s),
         live as (select * from m where latest_resolution_id is null or not (latest_resolution_id = any(%s)))
    select jsonb_build_object(
      'leads', (select count(distinct lead_id) from m),
      'rows', (select count(*) from m),
      'unassigned', (select count(*) from m where assigned_to is null),
      'not_called', (select count(*) from m where latest_resolution_id is null),
      'null_called', (select count(*) from m where null_called),
      'follow_up_due', (select count(*) from m where next_follow_up_at < now()),
      'follow_up_due_live', (select count(*) from live where next_follow_up_at < %s),
      'owned_uncalled_live', (select count(*) from live l2 where assigned_to is not null and not exists (
          select 1 from public.lead_activities x where x.lead_product_assignment_id = l2.id and x.activity_type = 'call')
        and not exists (select 1 from public.lead_call_log c where c.lead_product_assignment_id = l2.id and c.called_at >= now() - interval '60 days')),
      'by_resolution', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(latest_resolution_id::text, 'none') k, count(*) n from m group by 1) x),
      'by_product', (select coalesce(jsonb_object_agg(k, n), '{}') from (select product_id::text k, count(*) n from m where product_id is not null group by 1) x),
      'by_stage', (select coalesce(jsonb_object_agg(k, n), '{}') from (select stage_id::text k, count(*) n from m where stage_id is not null group by 1) x),
      'by_source', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(lead_database, '') k, count(*) n from m group by 1) x),
      'by_owner', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(assigned_to::text, 'none') k, count(*) n from m group by 1) x))
  $q$, public.crm2_lead_called_sql(), public.crm2_lead_where(p), lost, format('%L::timestamptz', coalesce(p ->> 'due_before', now()::text))) into result;
  return result;
end $$;

revoke all on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb) from public, anon, authenticated;
grant execute on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb) to service_role;
