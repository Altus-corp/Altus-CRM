-- Ready messages for Ambassador leads and consulting leads (Retainer, Altus OS, Keynote), by track.
alter table marketing.quick_messages add column if not exists track text not null default 'session';
alter table marketing.quick_messages drop constraint if exists quick_messages_situation_channel_variant_key;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'quick_messages_track_uniq') then
    create unique index if not exists quick_messages_track_key on marketing.quick_messages (track, situation, channel, variant);
    alter table marketing.quick_messages add constraint quick_messages_track_uniq unique using index quick_messages_track_key;
  end if;
end $$;
insert into marketing.quick_messages (track, situation, channel, variant, name, subject, body) values
('ambassador','new_lead','email',1,'Welcome','{{first_name}}, welcome to the Ambassador program','Hi {{first_name}},

Thank you for your interest in becoming an Ambassador. You already know business owners who are stuck in daily firefighting. As an Ambassador, you help them find a way out and you earn for every business owner you introduce.

Here is what business owners say after they join: {{Proof_Link}}

I will call you to walk you through how it works and answer your questions.

{{My_Name}}
{{My_Phone}}'),
('ambassador','new_lead','email',2,'How it works','How the Ambassador program works, {{first_name}}','Hi {{first_name}},

The Ambassador program is simple:
1. You introduce business owners who want to grow without working longer hours.
2. We take care of the conversations, the sessions and the follow-up.
3. You earn for every business owner who joins through you.

You can show them real results from people like them: {{Proof_Link}}

Reply with a good time and I will call you.

{{My_Name}}
{{My_Phone}}'),
('ambassador','new_lead','email',3,'Short','Your next step as an Ambassador, {{first_name}}','Hi {{first_name}},

Thanks for signing up as an Ambassador. The next step is a short call, so you know exactly how to introduce people and what you earn.

When suits you this week?

{{My_Name}}
{{My_Phone}}'),
('ambassador','new_lead','whatsapp',1,'Welcome',null,'Hi {{first_name}}, welcome to the Ambassador program! 🙏 You help business owners you know grow without more stress, and you earn for every one who joins through you.

Real results to share with them: {{Proof_Link}}

I will call you shortly. {{My_Name}}'),
('ambassador','new_lead','whatsapp',2,'How it works',null,'Hi {{first_name}}, here is how it works: you introduce business owners, we handle the sessions and follow-up, and you earn for every one who joins. When can we do a quick call?'),
('ambassador','new_lead','whatsapp',3,'Short',null,'Hi {{first_name}}, thanks for signing up as an Ambassador! When is a good time for a 10-minute call this week?'),
('ambassador','follow_up','email',1,'As we discussed','{{first_name}}, as we discussed','Hi {{first_name}},

Thank you for your time on the call. As we discussed, here are real stories you can share with the business owners you introduce: {{Proof_Link}}

{{Proof_Line}}

Send me the first few names whenever you are ready, and I will take it from there.

{{My_Name}}
{{My_Phone}}'),
('ambassador','follow_up','email',2,'First introductions','Your first introductions, {{first_name}}','Hi {{first_name}},

The easiest way to start is with three business owners you already know well. Share their names and numbers with me, or forward them this page with their stories: {{Proof_Link}}

I will look after the rest.

{{My_Name}}
{{My_Phone}}'),
('ambassador','follow_up','email',3,'Nudge','Picking up from our call, {{first_name}}','Hi {{first_name}},

Picking up from our call. Is there anything you need from me to start introducing people? Happy to share material, videos or a short note you can forward.

{{My_Name}}
{{My_Phone}}'),
('ambassador','follow_up','whatsapp',1,'As we discussed',null,'Hi {{first_name}}, thank you for the call! Here are real stories you can share with the business owners you introduce: {{Proof_Link}}'),
('ambassador','follow_up','whatsapp',2,'First names',null,'Hi {{first_name}}, the easiest start is three business owners you know well. Send me their names and numbers and I will take it from there. 🙂'),
('ambassador','follow_up','whatsapp',3,'Need anything',null,'Hi {{first_name}}, anything you need from me to start introducing people? I can share videos or a short note you can forward.'),
('ambassador','no_answer','email',1,'Tried calling','{{first_name}}, I tried calling you','Hi {{first_name}},

I tried calling you about the Ambassador program and could not get through. When is a good time for a short call?

Meanwhile, these are the stories you would be sharing: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('ambassador','no_answer','email',2,'Two lines','Quick one, {{first_name}}','Hi {{first_name}},

I called earlier and missed you. Reply with a good time and I will call you back.

{{My_Name}}
{{My_Phone}}'),
('ambassador','no_answer','email',3,'Proof','{{first_name}}, what you would be sharing','Hi {{first_name}},

Could not reach you on the phone, so here is what Ambassadors share with business owners: {{Proof_Link}}

{{Proof_Line}}

{{My_Name}}
{{My_Phone}}'),
('ambassador','no_answer','whatsapp',1,'Tried calling',null,'Hi {{first_name}}, {{My_Name}} here. I tried calling you about the Ambassador program. When is a good time to talk?'),
('ambassador','no_answer','whatsapp',2,'Short',null,'Hi {{first_name}}, missed you on the call. Reply with a good time and I will call you back. 🙂'),
('ambassador','no_answer','whatsapp',3,'Proof',null,'Hi {{first_name}}, I tried reaching you. Here is what Ambassadors share with business owners: {{Proof_Link}}'),
('ambassador','considering','email',1,'Agreement','{{first_name}}, your Ambassador agreement','Hi {{first_name}},

Thank you for taking this forward. Once your agreement is signed, you can start introducing business owners straight away.

If anything in it is unclear, reply here or call me and I will explain.

{{My_Name}}
{{My_Phone}}'),
('ambassador','considering','email',2,'Questions','Any questions, {{first_name}}?','Hi {{first_name}},

Most Ambassadors ask how introductions work and when they earn. Happy to go through both on a short call whenever suits you.

Meanwhile: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('ambassador','considering','email',3,'Next step','The next step, {{first_name}}','Hi {{first_name}},

Whenever you are ready, the next step is simple: sign the agreement, and send me your first three names.

{{My_Name}}
{{My_Phone}}'),
('ambassador','considering','whatsapp',1,'Agreement',null,'Hi {{first_name}}, once your Ambassador agreement is signed you can start introducing business owners straight away. Anything unclear, just ask. 🙂'),
('ambassador','considering','whatsapp',2,'Questions',null,'Hi {{first_name}}, happy to go through how introductions work and when you earn on a quick call. When suits you?'),
('ambassador','considering','whatsapp',3,'Next step',null,'Hi {{first_name}}, whenever you are ready: sign the agreement and send me your first three names.'),
('ambassador','client','email',1,'Welcome aboard','Welcome aboard, {{first_name}}','Hi {{first_name}},

Welcome aboard as an Ambassador. Here is how to make your first introductions count:
1. Pick business owners who are busy and want to grow.
2. Share their stories page with them: {{Proof_Link}}
3. Send me their name and number, and I will take it from there.

Thank you for being part of this.

{{My_Name}}
{{My_Phone}}'),
('ambassador','client','email',2,'Material to share','Something you can forward, {{first_name}}','Hi {{first_name}},

Here is a page you can forward to any business owner you know. It has videos and reviews from people in their own industry: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('ambassador','client','email',3,'Thank you','Thank you, {{first_name}}','Hi {{first_name}},

Thank you for every introduction so far. If there is anyone else you think would benefit, send me their name and number.

{{My_Name}}
{{My_Phone}}'),
('ambassador','client','whatsapp',1,'Welcome aboard',null,'Hi {{first_name}}, welcome aboard as an Ambassador! 🎉 Share this page with business owners you know: {{Proof_Link}} and send me their name and number.'),
('ambassador','client','whatsapp',2,'Forward this',null,'Hi {{first_name}}, here is a page you can forward to any business owner you know: {{Proof_Link}}'),
('ambassador','client','whatsapp',3,'Thank you',null,'Hi {{first_name}}, thank you for your introductions! 🙏 Anyone else who would benefit? Send me their name and number.'),
('ambassador','reconnect','email',1,'A while','{{first_name}}, it has been a while','Hi {{first_name}},

It has been a while since we spoke. The Ambassador program is still open for you, and business owners keep getting results like this: {{Proof_Line}}

Would you like to pick it up again? Reply and I will call you.

{{My_Name}}
{{My_Phone}}'),
('ambassador','reconnect','email',2,'Fresh start','A fresh start, {{first_name}}','Hi {{first_name}},

If now is a better time than before, I would be glad to help you make your first introductions. Here is what you can share: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('ambassador','reconnect','email',3,'How are you','How are things, {{first_name}}?','Hi {{first_name}},

How are things? I would love to catch up whenever suits you.

{{My_Name}}
{{My_Phone}}'),
('ambassador','reconnect','whatsapp',1,'A while',null,'Hi {{first_name}}, it has been a while! The Ambassador program is still open for you. Want to pick it up again?'),
('ambassador','reconnect','whatsapp',2,'Fresh start',null,'Hi {{first_name}}, if now is a better time, I would be glad to help with your first introductions: {{Proof_Link}}'),
('ambassador','reconnect','whatsapp',3,'How are you',null,'Hi {{first_name}}, how are things? Would love to catch up. 🙂 {{My_Name}}'),
('consulting','new_lead','email',1,'Thank you for reaching out','{{first_name}}, thank you for reaching out','Hi {{first_name}},

Thank you for reaching out. Whether you want to grow faster, fix how the team runs, or get your own time back, the first step is a short conversation about where your business is today.

{{Proof_Line}} {{Rating_Line}}

See what business owners like you say: {{Proof_Link}}

I will call you to set up a time that suits you.

{{My_Name}}
{{My_Phone}}'),
('consulting','new_lead','email',2,'What happens next','What happens next, {{first_name}}','Hi {{first_name}},

Thanks for your enquiry. Here is what happens next:
1. A short call to understand your business and what you want to change.
2. A clear view of where the time and money are leaking.
3. A plan, if it is a fit for both of us.

Their stories: {{Proof_Link}}

Reply with a good time for the call.

{{My_Name}}
{{My_Phone}}'),
('consulting','new_lead','email',3,'Story first','{{first_name}}, a business like yours has done this','Hi {{first_name}},

Here is one result worth two minutes: {{Proof_Line}}

More stories from your industry: {{Proof_Link}}

When would be a good time to talk?

{{My_Name}}
{{My_Phone}}'),
('consulting','new_lead','whatsapp',1,'Thank you',null,'Hi {{first_name}}, thank you for reaching out! 🙏 The first step is a short call about where your business is today. Stories from people like you: {{Proof_Link}}

When suits you? {{My_Name}}'),
('consulting','new_lead','whatsapp',2,'Next step',null,'Hi {{first_name}}, thanks for your enquiry. When is a good time for a short call about your business?'),
('consulting','new_lead','whatsapp',3,'Story',null,'Hi {{first_name}}, here is a result from a business like yours: {{Proof_Line}}

More: {{Proof_Link}}'),
('consulting','follow_up','email',1,'As we discussed','{{first_name}}, as we discussed','Hi {{first_name}},

Thank you for your time on the call. As we discussed, here are stories from business owners who were in a similar spot: {{Proof_Link}}

{{Proof_Line}}

I will call you again as we agreed.

{{My_Name}}
{{My_Phone}}'),
('consulting','follow_up','email',2,'Results','The results I mentioned, {{first_name}}','Hi {{first_name}},

Good speaking with you. You asked what results people actually get, so here they are in their own words: {{Proof_Link}}

Happy to answer anything else.

{{My_Name}}
{{My_Phone}}'),
('consulting','follow_up','email',3,'Nudge','Picking up from our call, {{first_name}}','Hi {{first_name}},

Picking up from our call. When would be a good time to take the next step?

{{My_Name}}
{{My_Phone}}'),
('consulting','follow_up','whatsapp',1,'As we discussed',null,'Hi {{first_name}}, thank you for the call. As we discussed, stories from business owners in a similar spot: {{Proof_Link}}'),
('consulting','follow_up','whatsapp',2,'Results',null,'Hi {{first_name}}, you asked about results, so here they are in their own words: {{Proof_Link}}'),
('consulting','follow_up','whatsapp',3,'Nudge',null,'Hi {{first_name}}, picking up from our call. When would be a good time for the next step?'),
('consulting','no_answer','email',1,'Tried calling','{{first_name}}, I tried calling you','Hi {{first_name}},

I tried calling you about your enquiry and could not get through. When is a good time for a short call?

Meanwhile: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('consulting','no_answer','email',2,'Two lines','Quick one, {{first_name}}','Hi {{first_name}},

I called earlier and missed you. Reply with a good time and I will call you back.

{{My_Name}}
{{My_Phone}}'),
('consulting','no_answer','email',3,'Proof','{{first_name}}, a story worth two minutes','Hi {{first_name}},

Could not reach you, so here is something worth two minutes: {{Proof_Line}}

{{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('consulting','no_answer','whatsapp',1,'Tried calling',null,'Hi {{first_name}}, {{My_Name}} here. I tried calling about your enquiry. When is a good time to talk?'),
('consulting','no_answer','whatsapp',2,'Short',null,'Hi {{first_name}}, missed you on the call. Reply with a good time and I will call you back. 🙂'),
('consulting','no_answer','whatsapp',3,'Proof',null,'Hi {{first_name}}, I tried reaching you. Meanwhile: {{Proof_Link}}'),
('consulting','meeting_set','email',1,'Looking forward','{{first_name}}, looking forward to our meeting','Hi {{first_name}},

Looking forward to our meeting. To make the most of it, think of the one thing in your business you most want to change.

What others got from these conversations: {{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('consulting','meeting_set','email',2,'Before we meet','Before we meet, {{first_name}}','Hi {{first_name}},

Before we meet, here is one story worth a look: {{Proof_Line}}

{{Proof_Link}}

{{My_Name}}
{{My_Phone}}'),
('consulting','meeting_set','email',3,'Confirm','See you soon, {{first_name}}','Hi {{first_name}},

Just confirming our meeting. If the time no longer works, reply and I will move it.

{{My_Name}}
{{My_Phone}}'),
('consulting','meeting_set','whatsapp',1,'Looking forward',null,'Hi {{first_name}}, looking forward to our meeting! Think of the one thing in your business you most want to change. 🙂'),
('consulting','meeting_set','whatsapp',2,'Before we meet',null,'Hi {{first_name}}, before we meet, a story worth a look: {{Proof_Link}}'),
('consulting','meeting_set','whatsapp',3,'Confirm',null,'Hi {{first_name}}, just confirming our meeting. If the time no longer works, reply here and I will move it.'),
('consulting','considering','email',1,'While you decide','{{first_name}}, results from people like you','Hi {{first_name}},

Thank you for your time. While you think the proposal over, here are results from business owners who sat where you are now: {{Proof_Link}}

{{Proof_Line}} {{Rating_Line}}

Any question at all, reply or call me.

{{My_Name}}
{{My_Phone}}'),
('consulting','considering','email',2,'Questions','Your questions, answered','Hi {{first_name}},

At this stage most people ask two things: will it work for my business, and how soon will I see a change. The best answer comes from people who have done it: {{Proof_Link}}

Happy to get on a call whenever suits you.

{{My_Name}}
{{My_Phone}}'),
('consulting','considering','email',3,'Next step','The next step, {{first_name}}','Hi {{first_name}},

Whenever you are ready, reply to this email or call me, and I will set up the next step.

{{My_Name}}
{{My_Phone}}'),
('consulting','considering','whatsapp',1,'Results',null,'Hi {{first_name}}, while you think it over, here are results from business owners like you: {{Proof_Link}}'),
('consulting','considering','whatsapp',2,'Questions',null,'Hi {{first_name}}, will it work for your kind of business? See what people in your industry say: {{Proof_Link}}'),
('consulting','considering','whatsapp',3,'Next step',null,'Hi {{first_name}}, whenever you are ready, reply here and I will set up the next step. 🙂'),
('consulting','client','email',1,'Thank you','Thank you, {{first_name}}','Hi {{first_name}},

Thank you for trusting us with your business. It means a lot.

If you know a business owner who would benefit the way you did, I would be glad to talk to them. Just reply with their name and number.

{{My_Name}}
{{My_Phone}}'),
('consulting','client','email',2,'Your review','{{first_name}}, would you share your experience?','Hi {{first_name}},

Your story could help another business owner take the first step. Would you share your experience in a short Google review?

{{My_Name}}
{{My_Phone}}'),
('consulting','client','email',3,'Next level','{{first_name}}, ready for the next level?','Hi {{first_name}},

Now that the foundation is in place, the next level is about scaling what works. Reply and I will share what that could look like for your business.

{{My_Name}}
{{My_Phone}}'),
('consulting','client','whatsapp',1,'Thank you',null,'Hi {{first_name}}, thank you for trusting us! 🙏 Know a business owner who would benefit? Send me their name and number.'),
('consulting','client','whatsapp',2,'Review',null,'Hi {{first_name}}, your story could help another business owner. Would you share a short Google review? Thank you! 🙏'),
('consulting','client','whatsapp',3,'Next level',null,'Hi {{first_name}}, ready for the next level? Reply here and I will share what scaling could look like for you.'),
('consulting','reconnect','email',1,'A while','{{first_name}}, it has been a while','Hi {{first_name}},

It has been a while since we spoke. Business owners like you have been getting results like this: {{Proof_Line}}

Their stories: {{Proof_Link}}

Is now a better time to talk?

{{My_Name}}
{{My_Phone}}'),
('consulting','reconnect','email',2,'What is new','What is new for you, {{first_name}}?','Hi {{first_name}},

How is business? I would love to hear what has changed since we last spoke.

{{My_Name}}
{{My_Phone}}'),
('consulting','reconnect','email',3,'Short','{{first_name}}, a quick hello','Hi {{first_name}},

A quick hello. If growing the business is on your mind this year, I am happy to talk whenever suits you.

{{My_Name}}
{{My_Phone}}'),
('consulting','reconnect','whatsapp',1,'A while',null,'Hi {{first_name}}, it has been a while! Business owners like you have been getting results like this: {{Proof_Line}}

{{Proof_Link}}'),
('consulting','reconnect','whatsapp',2,'How is business',null,'Hi {{first_name}}, how is business? Would love to hear what has changed since we last spoke. 🙂'),
('consulting','reconnect','whatsapp',3,'Short',null,'Hi {{first_name}}, a quick hello. Happy to talk whenever growing the business is on your mind.')
on conflict (track, situation, channel, variant) do update set name = excluded.name, subject = excluded.subject, body = excluded.body, updated_at = now();
