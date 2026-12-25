-- Undo 20261226_marketing_template_library*.sql: removes the 60 library emails and 24 WhatsApp drafts it added
-- (never a template that was submitted to Meta), then the three new tables and the render functions.
delete from marketing.email_templates where id in (select email_template_id from marketing.template_library where email_template_id is not null);
delete from public.whatsapp_templates where status = 'DRAFT' and id in (select whatsapp_template_id from marketing.template_library where whatsapp_template_id is not null);
drop table if exists marketing.template_library;
drop table if exists marketing.template_copy;
drop table if exists marketing.template_niche_proof;
drop function if exists marketing.tl_render_email(jsonb, int, text), marketing.tl_body(jsonb, text, int, text, text, text, text),
  marketing.tl_shell(jsonb, text, text, text, text, int, text, text), marketing.tl_footer(jsonb, text, text), marketing.tl_signoff(jsonb),
  marketing.tl_promise(jsonb, text, text, text), marketing.tl_proof(), marketing.tl_rows(text, jsonb), marketing.tl_pill(text, text, text),
  marketing.tl_bullets(text, jsonb), marketing.tl_details(), marketing.tl_button(text, text, text, text, text, int), marketing.tl_p(text, int, text, text), marketing.tl_e(text);
