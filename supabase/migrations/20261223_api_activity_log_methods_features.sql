-- The CRM's API activity log (Admin → CRM Marketplace · API) only accepted GET and POST calls and 4 of the 5 lead
-- services, so CRM API edits (PATCH), Uncategorized Leads calls and Marketing Manager calls were not being logged.
-- This widens the two checks. It changes no existing row.
alter table public.crm_marketplace_api_activity_logs drop constraint if exists crm_marketplace_api_activity_logs_method_check;
alter table public.crm_marketplace_api_activity_logs add constraint crm_marketplace_api_activity_logs_method_check
  check (method in ('GET', 'POST', 'PATCH', 'PUT', 'DELETE'));
alter table public.crm_marketplace_api_activity_logs drop constraint if exists crm_marketplace_api_activity_logs_service_check;
alter table public.crm_marketplace_api_activity_logs add constraint crm_marketplace_api_activity_logs_service_check
  check (service is null or service in ('database_leads', 'reference_leads', 'qualified_leads', 'leads', 'uncategorized_leads',
    'mm_campaigns', 'mm_templates', 'mm_lists', 'mm_leads', 'mm_results', 'mm_social', 'mm_tracker', 'mm_dashboards', 'mm_settings', 'mm_ai'));
