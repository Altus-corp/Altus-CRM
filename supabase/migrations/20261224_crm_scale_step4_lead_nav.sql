-- Altus CRM (plan step 4): a lead's previous and next lead, for Marketing Manager's lead page.
-- Replaces crm2_lead_where (read-only) with two more keys, newer_than and older_than [created_at, lead id];
-- no table, row or rule changes.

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
  -- A lead's place in the newest-first order (created, then lead id): leads before it or after it.
  if p ? 'newer_than' then w := w || format('(l.created_at, l.id) > (%L::timestamptz, %L::uuid)', p -> 'newer_than' ->> 0, p -> 'newer_than' ->> 1); end if;
  if p ? 'older_than' then w := w || format('(l.created_at, l.id) < (%L::timestamptz, %L::uuid)', p -> 'older_than' ->> 0, p -> 'older_than' ->> 1); end if;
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

revoke all on function public.crm2_lead_where(jsonb) from public, anon, authenticated;
grant execute on function public.crm2_lead_where(jsonb) to service_role;
