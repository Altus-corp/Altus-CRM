-- Rollback for 20261209_add_whatsapp_marketing_module.sql.
-- Drops ONLY the objects that migration created, children before parents. Nothing here touches an
-- existing CRM table. Running it destroys WhatsApp chat/campaign/billing history — take a backup first.
drop table if exists public.whatsapp_webhook_events;
drop table if exists public.whatsapp_rate_card;
drop table if exists public.whatsapp_billing_transactions;
drop table if exists public.whatsapp_consent_events;
drop table if exists public.whatsapp_contacts_consent;
drop table if exists public.whatsapp_message_events;
drop table if exists public.whatsapp_messages;
drop table if exists public.whatsapp_scheduled_campaigns;
drop table if exists public.whatsapp_campaign_recipients;
drop table if exists public.whatsapp_campaigns;
drop table if exists public.whatsapp_templates;
drop table if exists public.whatsapp_media;
drop table if exists public.whatsapp_conversations;
drop table if exists public.whatsapp_accounts;
drop function if exists public.whatsapp_set_updated_at();
