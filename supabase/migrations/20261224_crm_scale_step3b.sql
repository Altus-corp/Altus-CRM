-- Altus CRM, a million+ leads (plan step 3, part 2): the filters the other lead lists need.
-- Replaces crm2_lead_where and crm2_lead_page (both read-only) and adds crm2_lead_score_sql; no table, row or rule changes.
-- New filter keys: focused_on (a date), not_products (leads with none of these products, i.e. Uncategorized),
-- product_none + active_products (the Product chip's "Uncategorized" choice, same meaning).
-- Keys prefixed kpi_ (a picked count chip) apply as one more filter on top of the list's own.
-- New sort: score, the CRM's priority score (send res_weights {resolution id: weight}).

create or replace function public.crm2_lead_where(p jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  w text[] := array['a.is_active'];
  called text := public.crm2_lead_called_sql();
  ids text;
  parts text[];
  r jsonb;
  kp jsonb;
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
      case when not coalesce((p ->> 'product_none')::boolean, false) then ''
        when p ? 'active_products' then format(' or a.product_id is null or not (a.product_id = any(%L::uuid[]))', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'active_products') x))
        else ' or a.product_id is null' end);
  end if;
  if p ? 'not_products' then
    w := w || format('(a.product_id is null or not (a.product_id = any(%L::uuid[])))', (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'not_products') x));
  end if;
  if p ? 'focused_on' then w := w || format('a.focused_on = %L::date', p ->> 'focused_on'); end if;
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
  -- A count chip picked on top of a list: its keys come prefixed kpi_ and apply as one more filter.
  kp := (select jsonb_object_agg(substr(key, 5), value) from jsonb_each(p) where key like 'kpi\_%');
  if kp is not null then w := w || ('(' || public.crm2_lead_where(kp || '{"scope_all": true}'::jsonb) || ')'); end if;
  if nullif(btrim(p ->> 'q'), '') is not null then
    w := w || format('(public.crm2_lead_search_text(l.first_name, l.last_name, l.email, l.phone, l.custom_data) like %L%s)',
      '%' || replace(replace(replace(lower(btrim(p ->> 'q')), '\', '\\'), '%', '\%'), '_', '\_') || '%',
      -- A number on its own also finds the lead with that lead number.
      case when btrim(p ->> 'q') ~ '^[0-9]{1,15}$' then format(' or l.lead_number = %L::bigint', btrim(p ->> 'q')) else '' end);
  end if;
  return array_to_string(w, ' and ');
end $$;

-- The CRM's priority score (app/lib/crm2/metrics.ts priorityScore), as SQL over a lead row "a" / "l":
-- priority-stage weight + up to 20 for a follow-up near today + up to 15 for a recent call + 10/5 for a
-- High/Medium "priority" field. res_weights maps each resolution id to its priority stage's weight.
create or replace function public.crm2_lead_score_sql(res_weights jsonb) returns text language sql stable set search_path = '' as $f$
  select format($s$(
    case when a.latest_resolution_id is null then (case when %1$s then 25 else 10 end)
         else coalesce((%2$L::jsonb ->> a.latest_resolution_id::text)::int, 25) end
    + case when a.next_follow_up_at is null then 0
           else greatest(0, 20 - abs(floor(extract(epoch from (now() - a.next_follow_up_at)) / 86400))) end
    + coalesce(greatest(0, 15 - floor(extract(epoch from (now() - greatest(
        (select max(c.called_at) from public.lead_call_log c where c.lead_product_assignment_id = a.id and c.called_at >= now() - interval '60 days'),
        (select max(x.created_at) from public.lead_activities x where x.lead_product_assignment_id = a.id and x.activity_type = 'call')))) / 86400)), 0)
    + case lower(coalesce(l.custom_data ->> 'priority', '')) when 'high' then 10 when 'medium' then 5 else 0 end
  )$s$, public.crm2_lead_called_sql(), res_weights::text)
$f$;

create or replace function public.crm2_lead_page(p jsonb)
returns table (lead_id uuid, assignment_ids uuid[], sort_at timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  dir text := case when lower(coalesce(p ->> 'dir', 'desc')) = 'asc' then 'asc' else 'desc' end;
  lim int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 1000);
  off int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  key text := case coalesce(p ->> 'sort', 'created')
    when 'assigned' then 'a.assigned_at' when 'follow_up' then 'a.next_follow_up_at' when 'updated' then 'a.updated_at'
    when 'name' then 'null::timestamptz' when 'score' then 'null::timestamptz' else 'l.created_at' end;
  agg text := case when dir = 'asc' then 'min' else 'max' end;
  ord text;
begin
  ord := case when p ->> 'sort' = 'score'
    then format('max(%s) desc nulls last, max(l.created_at) desc, a.lead_id desc', public.crm2_lead_score_sql(coalesce(p -> 'res_weights', '{}')))
    when p ->> 'sort' = 'name'
    then format('lower(min(coalesce(l.first_name, %L) || %L || coalesce(l.last_name, %L))) %s, a.lead_id %s', '', ' ', '', dir, dir)
    else format('%s(%s) %s nulls last, a.lead_id %s', agg, key, dir, dir) end;
  return query execute format(
    'select a.lead_id, array_agg(a.id order by a.created_at, a.id), %s(%s)
       from public.lead_product_assignments a join public.leads l on l.id = a.lead_id
      where %s group by a.lead_id order by %s limit %s offset %s',
    agg, key, public.crm2_lead_where(p), ord, lim, off);
end $$;

revoke all on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb), public.crm2_lead_score_sql(jsonb) from public, anon, authenticated;
grant execute on function public.crm2_lead_where(jsonb), public.crm2_lead_page(jsonb), public.crm2_lead_counts(jsonb), public.crm2_lead_score_sql(jsonb) to service_role;
