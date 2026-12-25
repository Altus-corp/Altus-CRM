-- Builds the HTML of the five email designs inside the database, from the words in marketing.template_copy, so the
-- finished emails can go into Marketing Manager's own templates table (marketing.email_templates) without
-- shipping 60 copies of the HTML. Same output as scripts/template-library/render.py (checked by md5 on Dec 26).
-- Designs: 1 Frosted, 2 Clean card, 3 Forest frame, 4 Inbox list, 5 Recap banner. Colours: cream, green, gold.

create or replace function marketing.tl_e(s text) returns text language sql immutable as
$$ select replace(replace(replace(coalesce(s, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') $$;

create or replace function marketing.tl_p(txt text, size int default 16, color text default '#141414', pad text default '0 32px 16px 32px') returns text language sql immutable as
$$ select format('<tr><td style="padding:%s;font-family:Arial, Helvetica, sans-serif;font-size:%spx;line-height:%spx;color:%s;">%s</td></tr>', pad, size, floor(size * 1.5)::int, color, txt) $$;

create or replace function marketing.tl_button(label text, href text, bg text default '#1F6B45', fg text default '#FFFFFF', pad text default '4px 32px 22px 32px', radius int default 8) returns text language sql immutable as
$$ select format('<tr><td align="left" style="padding:%s;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="%s" style="border-radius:%spx;"><a href="%s" style="display:inline-block;padding:13px 26px;font-family:Arial, Helvetica, sans-serif;font-size:16px;font-weight:bold;color:%s;text-decoration:none;border-radius:%spx;">%s</a></td></tr></table></td></tr>',
  pad, bg, radius, href, fg, radius, marketing.tl_e(label)) $$;

create or replace function marketing.tl_details() returns text language sql immutable as
$$ select '<tr><td style="padding:0 32px 20px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FFFFFF;border:1px solid #E4DBC3;border-radius:10px;">' ||
  string_agg(format('<tr><td style="padding:9px 14px;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:20px;color:#5A5A52;width:110px;border-bottom:1px solid #E4DBC3;">%s</td><td style="padding:9px 14px;font-family:Arial, Helvetica, sans-serif;font-size:15px;line-height:20px;color:#141414;font-weight:bold;border-bottom:1px solid #E4DBC3;">%s</td></tr>', a, b), '' order by o) ||
  '</table></td></tr>'
  from (values (1, 'Date', '{{Date}}'), (2, 'Time', '{{Time}}'), (3, 'Meeting ID', '{{Meeting_ID}}'), (4, 'Passcode', '{{Passcode}}')) v(o, a, b) $$;

create or replace function marketing.tl_bullets(title text, items jsonb) returns text language sql immutable as
$$ select format('<tr><td style="padding:4px 32px 6px 32px;font-family:Arial, Helvetica, sans-serif;font-size:13px;line-height:18px;color:#1F6B45;font-weight:bold;letter-spacing:0.4px;text-transform:uppercase;">%s</td></tr><tr><td style="padding:6px 32px 14px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0">%s</table></td></tr>',
  marketing.tl_e(title),
  (select string_agg(format('<tr><td valign="top" style="padding:0 10px 10px 0;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:24px;color:#1F6B45;">&#9679;</td><td style="padding:0 0 10px 0;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:24px;color:#141414;">%s</td></tr>', marketing.tl_e(i)), '' order by n) from jsonb_array_elements_text(items) with ordinality t(i, n))) $$;

create or replace function marketing.tl_pill(t text, bg text, fg text) returns text language sql immutable as
$$ select format('<span style="display:inline-block;padding:3px 10px;border:1px solid %s;border-radius:12px;background:%s;color:%s;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:16px;font-weight:bold;">%s</span>', fg, bg, fg, marketing.tl_e(t)) $$;

create or replace function marketing.tl_rows(title text, items jsonb) returns text language sql immutable as
$$ select format('<tr><td style="padding:0 32px 8px 32px;font-family:Arial, Helvetica, sans-serif;font-size:15px;line-height:20px;color:#141414;font-weight:bold;">&#9993;&nbsp; %s <span style="color:#9A9A90;font-weight:normal;">%s</span></td></tr><tr><td style="padding:0 32px 18px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:#FFFFFF;border:1px solid #EEE9DC;border-radius:10px;">%s</table></td></tr>',
  marketing.tl_e(title), jsonb_array_length(items),
  (select string_agg(format('<tr><td style="padding:12px 14px;border-bottom:1px solid #EEE9DC;width:96px;" valign="top">%s</td><td style="padding:12px 14px 12px 0;border-bottom:1px solid #EEE9DC;font-family:Arial, Helvetica, sans-serif;font-size:15px;line-height:22px;color:#141414;">%s</td></tr>',
     marketing.tl_pill((array['Clarity', 'Time', 'Team', 'Plan', 'Growth'])[((n - 1) % 5) + 1], '#EEF5F0', '#1F6B45'), marketing.tl_e(i)), '' order by n)
   from jsonb_array_elements_text(items) with ordinality t(i, n))) $$;


create or replace function marketing.tl_proof() returns text language sql immutable as
$$ select '<tr><td style="padding:0 32px 20px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#F2EBD8;border-left:4px solid #C9A227;border-radius:0 8px 8px 0;"><tr><td style="padding:14px 18px 4px 18px;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:16px;color:#1F6B45;font-weight:bold;letter-spacing:0.3px;">A business like yours has already done this</td></tr><tr><td style="padding:0 18px 10px 18px;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:24px;color:#141414;">{{Industry_Proof_Line}}</td></tr><tr><td style="padding:0 18px 14px 18px;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:20px;"><a href="{{Proof_Video_Link}}" style="color:#1F6B45;font-weight:bold;text-decoration:none;">&#9654; Watch {{Proof_Video_Name}} share their story</a></td></tr></table></td></tr>' $$;

create or replace function marketing.tl_promise(c jsonb, bg text default '#16251C', fg text default '#FAF6EC', accent text default '#C9A227') returns text language sql immutable as
$$ select format('<tr><td style="padding:6px 32px 22px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:%s;border-radius:12px;"><tr><td style="padding:18px 22px 4px 22px;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:16px;color:%s;font-weight:bold;letter-spacing:0.6px;text-transform:uppercase;">What the %s give you</td></tr><tr><td style="padding:2px 22px 20px 22px;font-family:Arial, Helvetica, sans-serif;font-size:20px;line-height:28px;color:%s;font-weight:bold;">%s.</td></tr></table></td></tr>',
  bg, accent, marketing.tl_e(c->>'hours'), fg, marketing.tl_e(c->>'promise')) $$;

create or replace function marketing.tl_signoff(c jsonb) returns text language sql immutable as
$$ select marketing.tl_p(format('Regards,<br>%s<br><span style="color:#8A6A0E;font-weight:bold;">#NoGyaanOnlyGain</span>', marketing.tl_e(c->>'team')), 16, '#141414', '4px 32px 26px 32px') $$;

create or replace function marketing.tl_footer(c jsonb, line text default '#E4DBC3', color text default '#6B6B62') returns text language sql immutable as
$$ select format('<tr><td style="padding:16px 32px 20px 32px;border-top:1px solid %s;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:18px;color:%s;">%s, Goregaon East, Mumbai. You are getting this because you asked to hear from us. If you would rather not get these emails, just reply and tell us.</td></tr>',
  line, color, marketing.tl_e(c->>'team')) $$;

create or replace function marketing.tl_shell(c jsonb, subject text, inner_html text, page_bg text, card_bg text, radius int, card_style text, outer_pad text default '28px 12px') returns text language sql immutable as
$$ select format(E'<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>%s</title></head>\n<body style="margin:0;padding:0;background:%s;">\n<div style="display:none;max-height:0;overflow:hidden;opacity:0;">%s</div>\n<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:%s;"><tr><td align="center" style="padding:%s;">\n<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="max-width:600px;background:%s;border-radius:%spx;overflow:hidden;%s">\n%s\n</table></td></tr></table></body></html>',
  marketing.tl_e(subject), page_bg, marketing.tl_e(c->>'preheader'), page_bg, outer_pad, card_bg, radius, card_style, inner_html) $$;

-- Hello line, paragraphs, details, button, list, proof, closing line and the promise, in that order.
create or replace function marketing.tl_body(c jsonb, btn_bg text, btn_radius int, list_kind text default 'bullets', promise_bg text default '#16251C', promise_fg text default '#FAF6EC', promise_accent text default '#C9A227') returns text language sql immutable as
$$ select marketing.tl_p(c->>'hello')
  || coalesce((select string_agg(marketing.tl_p(marketing.tl_e(x)), '' order by n) from jsonb_array_elements_text(c->'paras') with ordinality t(x, n)), '')
  || case when (c->>'details')::boolean then marketing.tl_details() else '' end
  || case when jsonb_typeof(c->'cta') = 'array' then marketing.tl_button(c->'cta'->>0, c->'cta'->>1, btn_bg, '#FFFFFF', '4px 32px 22px 32px', btn_radius) else '' end
  || case when jsonb_array_length(coalesce(c->'items', '[]')) > 0 then (case when list_kind = 'rows' then marketing.tl_rows(c->>'list_title', c->'items') else marketing.tl_bullets(c->>'list_title', c->'items') end) else '' end
  || case when (c->>'proof')::boolean then marketing.tl_proof() else '' end
  || case when coalesce(c->>'after_cta', '') <> '' then marketing.tl_p(marketing.tl_e(c->>'after_cta'), 15, '#3E3E38') else '' end
  || marketing.tl_promise(c, promise_bg, promise_fg, promise_accent) $$;

create or replace function marketing.tl_render_email(c jsonb, design int, subject text) returns text language plpgsql immutable as $$
declare head text; inner_html text; strip text; tiles text;
begin
  if design = 1 then
    head := format('<tr><td style="padding:26px 32px 6px 32px;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:20px;color:#5A5A52;">%s</td></tr><tr><td style="padding:0 32px 18px 32px;font-family:Arial, Helvetica, sans-serif;font-size:28px;line-height:34px;color:#141414;font-weight:bold;">%s</td></tr>', marketing.tl_e(c->>'program_name'), marketing.tl_e(c->>'headline'));
    return marketing.tl_shell(c, subject, head || marketing.tl_body(c, '#141414', 10) || marketing.tl_signoff(c) || marketing.tl_footer(c), '#DCE3DF', '#F7F8F6', 18, 'border:1px solid #FFFFFF;box-shadow:0 18px 50px rgba(22,37,28,0.14);', '40px 12px');
  elsif design = 2 then
    head := format('<tr><td style="padding:28px 32px 4px 32px;font-family:Arial, Helvetica, sans-serif;font-size:13px;line-height:18px;color:#1F6B45;font-weight:bold;">%s</td></tr><tr><td style="padding:0 32px 18px 32px;font-family:Arial, Helvetica, sans-serif;font-size:24px;line-height:30px;color:#141414;font-weight:bold;">%s</td></tr>', marketing.tl_e(c->>'program_name'), marketing.tl_e(c->>'headline'));
    return marketing.tl_shell(c, subject, head || marketing.tl_body(c, '#141414', 8, 'bullets', '#F2EBD8', '#141414', '#1F6B45') || marketing.tl_signoff(c) || marketing.tl_footer(c, '#ECECEC'), '#ECECEC', '#FBFBFA', 12, 'border:1px solid #E2E2E2;');
  elsif design = 3 then
    head := format('<tr><td style="padding:26px 32px 4px 32px;font-family:Arial, Helvetica, sans-serif;font-size:13px;line-height:18px;color:#1F6B45;font-weight:bold;">%s</td></tr><tr><td style="padding:0 32px 18px 32px;font-family:Arial, Helvetica, sans-serif;font-size:26px;line-height:32px;color:#141414;font-weight:bold;">%s</td></tr>', marketing.tl_e(c->>'program_name'), marketing.tl_e(c->>'headline'));
    inner_html := marketing.tl_p(c->>'hello')
      || coalesce((select string_agg(marketing.tl_p(marketing.tl_e(x)), '' order by n) from jsonb_array_elements_text(c->'paras') with ordinality t(x, n)), '')
      || case when (c->>'details')::boolean then marketing.tl_details() else '' end
      || case when jsonb_array_length(coalesce(c->'items', '[]')) > 0 then marketing.tl_bullets(c->>'list_title', c->'items') else '' end
      || case when (c->>'proof')::boolean then marketing.tl_proof() else '' end
      || case when coalesce(c->>'after_cta', '') <> '' then marketing.tl_p(marketing.tl_e(c->>'after_cta'), 15, '#3E3E38') else '' end;
    strip := format('<tr><td style="padding:20px 32px 6px 32px;font-family:Arial, Helvetica, sans-serif;font-size:20px;line-height:28px;color:#FAF6EC;font-weight:bold;">%s.</td></tr>', marketing.tl_e(c->>'promise'))
      || case when jsonb_typeof(c->'cta') = 'array' then marketing.tl_button(c->'cta'->>0, c->'cta'->>1, '#FAF6EC', '#16251C', '10px 32px 24px 32px', 8)
              else marketing.tl_p('Reply to this email and we will take it from there.', 15, '#CFE1D4', '4px 32px 24px 32px') end;
    return marketing.tl_shell(c, subject,
      '<tr><td style="padding:10px 10px 0 10px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FAF6EC;border-radius:12px;">' || head || inner_html || marketing.tl_signoff(c) || '</table></td></tr>' || strip
      || format('<tr><td style="padding:14px 32px 20px 32px;border-top:1px solid #2C4434;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:18px;color:#A9C2B1;">%s, Goregaon East, Mumbai. You are getting this because you asked to hear from us. If you would rather not get these emails, just reply and tell us.</td></tr>', marketing.tl_e(c->>'team')),
      '#E9E6DE', '#16251C', 18, '');
  elsif design = 4 then
    head := format('<tr><td style="padding:22px 32px 14px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:#FFFFFF;border:1px solid #E6E2D6;border-radius:10px;"><tr><td style="padding:11px 14px;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:20px;color:#9A9A90;">%s &middot; for {{first_name|you}}</td><td align="right" style="padding:8px 10px;">%s</td></tr></table></td></tr><tr><td style="padding:2px 32px 16px 32px;font-family:Arial, Helvetica, sans-serif;font-size:24px;line-height:30px;color:#141414;font-weight:bold;">%s</td></tr>',
      marketing.tl_e(c->>'program_name'), marketing.tl_pill(c->>'hours', '#FBF3DA', '#8A6A0E'), marketing.tl_e(c->>'headline'));
    return marketing.tl_shell(c, subject, head || marketing.tl_body(c, '#141414', 8, 'rows') || marketing.tl_signoff(c) || marketing.tl_footer(c), '#EDEDEA', '#F7F7F4', 14, 'border:1px solid #E2E2DC;');
  else
    tiles := (select string_agg(format('<tr><td style="padding:0 0 8px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:#FFFFFF;border-radius:10px;"><tr><td style="padding:10px 14px;font-family:Arial, Helvetica, sans-serif;font-size:18px;line-height:22px;color:#141414;font-weight:bold;">%s<br><span style="font-size:12px;line-height:16px;color:#5A5A52;font-weight:normal;">%s</span></td></tr></table></td></tr>', marketing.tl_e(s->>0), marketing.tl_e(s->>1)), '' order by n) from jsonb_array_elements(c->'stats') with ordinality t(s, n));
    head := format('<tr><td style="padding:0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background:#DCEBDF;"><tr><td style="padding:18px 24px 0 24px;font-family:Arial, Helvetica, sans-serif;font-size:13px;line-height:18px;color:#1F6B45;font-weight:bold;" colspan="2">%s</td></tr><tr><td valign="middle" style="padding:10px 12px 22px 24px;font-family:Arial, Helvetica, sans-serif;font-size:26px;line-height:32px;color:#141414;font-weight:bold;">%s</td><td valign="middle" width="170" style="padding:10px 24px 14px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%">%s</table></td></tr><tr><td colspan="2" style="background:#1F6B45;height:6px;line-height:6px;font-size:0;">&nbsp;</td></tr></table></td></tr><tr><td style="height:22px;line-height:22px;font-size:0;">&nbsp;</td></tr>',
      marketing.tl_e(c->>'program_name'), marketing.tl_e(c->>'headline'), tiles);
    return marketing.tl_shell(c, subject, head || marketing.tl_body(c, '#1F6B45', 8) || marketing.tl_signoff(c) || marketing.tl_footer(c), '#EEF1EC', '#FFFFFF', 16, 'border:1px solid #E1E6DF;');
  end if;
end $$;
