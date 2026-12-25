insert into marketing.template_library (copy_key, channel, program, stage, stage_label, variant, design, design_note, name, subject, preheader)
select e.program || ':' || e.stage, 'email', e.program, e.stage, s.label, e.variant, d.design, d.note,
       e.program || ' · ' || s.label || ' · ' || d.design, e.subject, c.content->>'preheader'
from (values
('PSO','invite',1,'3.5 hours that can double your business'),
('PSO','invite',2,'An invite to Productivity Shastra, free and live'),
('PSO','invite',3,'Is your business still waiting for you on every decision?'),
('PSO','invite',4,'What would 2 extra hours a day do for your business?'),
('PSO','invite',5,'Your seat at Productivity Shastra is open'),
('PSO','registered',1,'You are in. Here is what the next 3.5 hours will give you'),
('PSO','registered',2,'Your Productivity Shastra seat is confirmed'),
('PSO','registered',3,'Confirmed: {{Date}} at {{Time}}'),
('PSO','registered',4,'Block these 3.5 hours. Here is why it is worth it'),
('PSO','registered',5,'Registration confirmed for Productivity Shastra'),
('PSO','three_days',1,'3 days to go: what 3.5 hours will give you'),
('PSO','three_days',2,'3 days to your Productivity Shastra'),
('PSO','three_days',3,'Bring your biggest business problem on {{Date}}'),
('PSO','three_days',4,'Your business in 3 days from now'),
('PSO','three_days',5,'Reminder: Productivity Shastra on {{Date}}'),
('PSO','one_day',1,'Tomorrow: the 3.5 hours that change how your business runs'),
('PSO','one_day',2,'Tomorrow at {{Time}}: Productivity Shastra'),
('PSO','one_day',3,'See you tomorrow. Here is your link'),
('PSO','one_day',4,'Your seat is ready for tomorrow'),
('PSO','one_day',5,'1 day to your Productivity Shastra'),
('PSO','no_show',1,'We missed you. Your seat for the next date is open'),
('PSO','no_show',2,'Something came up? Here is the next date'),
('PSO','no_show',3,'You missed Productivity Shastra, but not the chance'),
('PSO','no_show',4,'The founders who almost did not come'),
('PSO','no_show',5,'One reply and your next seat is held'),
('PSO','attended',1,'Thank you for your 3.5 hours. Here is your next step'),
('PSO','attended',2,'From learning to results'),
('PSO','attended',3,'You saw what is possible. Now make it real'),
('PSO','attended',4,'What happens after Productivity Shastra'),
('PSO','attended',5,'Your next step, when you are ready'),
('BSS','invite',1,'3 hours that can double your business'),
('BSS','invite',2,'An invite to Business Scale-Up Shastra, free and live'),
('BSS','invite',3,'Is your business still waiting for you on every decision?'),
('BSS','invite',4,'What would 2 extra hours a day do for your business?'),
('BSS','invite',5,'Your seat at Business Scale-Up Shastra is open'),
('BSS','registered',1,'You are in. Here is what the next 3 hours will give you'),
('BSS','registered',2,'Your Business Scale-Up Shastra seat is confirmed'),
('BSS','registered',3,'Confirmed: {{Date}} at {{Time}}'),
('BSS','registered',4,'Block these 3 hours. Here is why it is worth it'),
('BSS','registered',5,'Registration confirmed for Business Scale-Up Shastra'),
('BSS','three_days',1,'3 days to go: what 3 hours will give you'),
('BSS','three_days',2,'3 days to your Business Scale-Up Shastra'),
('BSS','three_days',3,'Bring your biggest business problem on {{Date}}'),
('BSS','three_days',4,'Your business in 3 days from now'),
('BSS','three_days',5,'Reminder: Business Scale-Up Shastra on {{Date}}'),
('BSS','one_day',1,'Tomorrow: the 3 hours that change how your business runs'),
('BSS','one_day',2,'Tomorrow at {{Time}}: Business Scale-Up Shastra'),
('BSS','one_day',3,'See you tomorrow. Here is your link'),
('BSS','one_day',4,'Your seat is ready for tomorrow'),
('BSS','one_day',5,'1 day to your Business Scale-Up Shastra'),
('BSS','no_show',1,'We missed you. Your seat for the next date is open'),
('BSS','no_show',2,'Something came up? Here is the next date'),
('BSS','no_show',3,'You missed Business Scale-Up Shastra, but not the chance'),
('BSS','no_show',4,'The founders who almost did not come'),
('BSS','no_show',5,'One reply and your next seat is held'),
('BSS','attended',1,'Thank you for your 3 hours. Here is your next step'),
('BSS','attended',2,'From learning to results'),
('BSS','attended',3,'You saw what is possible. Now make it real'),
('BSS','attended',4,'What happens after Business Scale-Up Shastra'),
('BSS','attended',5,'Your next step, when you are ready')
) as e(program, stage, variant, subject)
join (values (1,'Frosted','Soft misty canvas with a frosted card, after the first compose screenshot'),(2,'Clean card','Light grey canvas, plain white card, quiet type, after the second screenshot'),(3,'Forest frame','Card set in a deep green frame with a light button, after the third screenshot'),(4,'Inbox list','Points laid out as rows with small labels, after the inbox screenshot'),(5,'Recap banner','Mint banner with a big headline and three number tiles, after the Gmail screenshot')) as d(variant, design, note) using (variant)
join (values ('invite','General invite (no dates)'),('registered','Thank you for registering'),('three_days','3 days before'),('one_day','1 day before'),('no_show','Registered but did not attend'),('attended','Attended but did not buy')) as s(stage, label) using (stage)
join marketing.template_copy c on c.copy_key = e.program || ':' || e.stage
on conflict (channel, name) do nothing;

-- Build each design's HTML (functions in _0_render) and put it in Marketing Manager's own templates table.
with lib as (
  select l.id lib_id, gen_random_uuid() tid, l.name, l.subject, marketing.tl_render_email(c.content, l.variant, l.subject) html
  from marketing.template_library l join marketing.template_copy c using (copy_key)
  where l.channel = 'email' and l.email_template_id is null
), ins as (
  insert into marketing.email_templates (id, name, subject, mode, blocks, html, created_at, updated_at)
  select tid, name, subject, 'html', '[]'::jsonb, html, now(), now() from lib returning id
)
update marketing.template_library l set email_template_id = lib.tid from lib where l.id = lib.lib_id;
