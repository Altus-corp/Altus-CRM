-- Lets an admin bind a CRM Market Place API key to either one specific CRM user (e.g. a
-- sales executive) or a whole role, so the key's access mirrors what that person — or
-- anyone holding that role — can see and do in the web CRM, instead of the generic
-- per-service read/write subscriptions. Existing keys are unaffected: both columns are
-- null for them and the existing subscriptions-based authorization path keeps working
-- exactly as before.
alter table public.crm_marketplace_api_keys
  add column if not exists bound_user_id uuid references auth.users(id) on delete set null;

alter table public.crm_marketplace_api_keys
  add column if not exists bound_role text
    check (bound_role is null or bound_role in ('sales_executive', 'sales_manager', 'consultant', 'admin'));

alter table public.crm_marketplace_api_keys
  drop constraint if exists crm_marketplace_api_keys_single_bind_chk;
alter table public.crm_marketplace_api_keys
  add constraint crm_marketplace_api_keys_single_bind_chk
    check (bound_user_id is null or bound_role is null);

create index if not exists crm_marketplace_api_keys_bound_user_idx
  on public.crm_marketplace_api_keys (bound_user_id)
  where bound_user_id is not null;

create index if not exists crm_marketplace_api_keys_bound_role_idx
  on public.crm_marketplace_api_keys (bound_role)
  where bound_role is not null;
