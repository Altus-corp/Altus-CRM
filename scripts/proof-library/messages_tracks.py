# Ready messages for Ambassador leads and consulting leads (Retainer, Altus OS, Keynote; enquiries from
# mananvasa.com and altuscorp.in). 3 email + 3 WhatsApp per moment. Lead with what's in it for the reader.
A = {}  # (track, situation) -> (emails[(name, subject, body)], whatsapps[(name, body)])
SIG = "\n\n{{My_Name}}\n{{My_Phone}}"
A[("ambassador","new_lead")] = ([
 ("Welcome", "{{first_name}}, welcome to the Ambassador program", "Hi {{first_name}},\n\nThank you for your interest in becoming an Ambassador. You already know business owners who are stuck in daily firefighting. As an Ambassador, you help them find a way out and you earn for every business owner you introduce.\n\nHere is what business owners say after they join: {{Proof_Link}}\n\nI will call you to walk you through how it works and answer your questions." + SIG),
 ("How it works", "How the Ambassador program works, {{first_name}}", "Hi {{first_name}},\n\nThe Ambassador program is simple:\n1. You introduce business owners who want to grow without working longer hours.\n2. We take care of the conversations, the sessions and the follow-up.\n3. You earn for every business owner who joins through you.\n\nYou can show them real results from people like them: {{Proof_Link}}\n\nReply with a good time and I will call you." + SIG),
 ("Short", "Your next step as an Ambassador, {{first_name}}", "Hi {{first_name}},\n\nThanks for signing up as an Ambassador. The next step is a short call, so you know exactly how to introduce people and what you earn.\n\nWhen suits you this week?" + SIG),
],[
 ("Welcome", "Hi {{first_name}}, welcome to the Ambassador program! 🙏 You help business owners you know grow without more stress, and you earn for every one who joins through you.\n\nReal results to share with them: {{Proof_Link}}\n\nI will call you shortly. {{My_Name}}"),
 ("How it works", "Hi {{first_name}}, here is how it works: you introduce business owners, we handle the sessions and follow-up, and you earn for every one who joins. When can we do a quick call?"),
 ("Short", "Hi {{first_name}}, thanks for signing up as an Ambassador! When is a good time for a 10-minute call this week?"),
])
A[("ambassador","follow_up")] = ([
 ("As we discussed", "{{first_name}}, as we discussed", "Hi {{first_name}},\n\nThank you for your time on the call. As we discussed, here are real stories you can share with the business owners you introduce: {{Proof_Link}}\n\n{{Proof_Line}}\n\nSend me the first few names whenever you are ready, and I will take it from there." + SIG),
 ("First introductions", "Your first introductions, {{first_name}}", "Hi {{first_name}},\n\nThe easiest way to start is with three business owners you already know well. Share their names and numbers with me, or forward them this page with their stories: {{Proof_Link}}\n\nI will look after the rest." + SIG),
 ("Nudge", "Picking up from our call, {{first_name}}", "Hi {{first_name}},\n\nPicking up from our call. Is there anything you need from me to start introducing people? Happy to share material, videos or a short note you can forward." + SIG),
],[
 ("As we discussed", "Hi {{first_name}}, thank you for the call! Here are real stories you can share with the business owners you introduce: {{Proof_Link}}"),
 ("First names", "Hi {{first_name}}, the easiest start is three business owners you know well. Send me their names and numbers and I will take it from there. 🙂"),
 ("Need anything", "Hi {{first_name}}, anything you need from me to start introducing people? I can share videos or a short note you can forward."),
])
A[("ambassador","no_answer")] = ([
 ("Tried calling", "{{first_name}}, I tried calling you", "Hi {{first_name}},\n\nI tried calling you about the Ambassador program and could not get through. When is a good time for a short call?\n\nMeanwhile, these are the stories you would be sharing: {{Proof_Link}}" + SIG),
 ("Two lines", "Quick one, {{first_name}}", "Hi {{first_name}},\n\nI called earlier and missed you. Reply with a good time and I will call you back." + SIG),
 ("Proof", "{{first_name}}, what you would be sharing", "Hi {{first_name}},\n\nCould not reach you on the phone, so here is what Ambassadors share with business owners: {{Proof_Link}}\n\n{{Proof_Line}}" + SIG),
],[
 ("Tried calling", "Hi {{first_name}}, {{My_Name}} here. I tried calling you about the Ambassador program. When is a good time to talk?"),
 ("Short", "Hi {{first_name}}, missed you on the call. Reply with a good time and I will call you back. 🙂"),
 ("Proof", "Hi {{first_name}}, I tried reaching you. Here is what Ambassadors share with business owners: {{Proof_Link}}"),
])
A[("ambassador","considering")] = ([
 ("Agreement", "{{first_name}}, your Ambassador agreement", "Hi {{first_name}},\n\nThank you for taking this forward. Once your agreement is signed, you can start introducing business owners straight away.\n\nIf anything in it is unclear, reply here or call me and I will explain." + SIG),
 ("Questions", "Any questions, {{first_name}}?", "Hi {{first_name}},\n\nMost Ambassadors ask how introductions work and when they earn. Happy to go through both on a short call whenever suits you.\n\nMeanwhile: {{Proof_Link}}" + SIG),
 ("Next step", "The next step, {{first_name}}", "Hi {{first_name}},\n\nWhenever you are ready, the next step is simple: sign the agreement, and send me your first three names." + SIG),
],[
 ("Agreement", "Hi {{first_name}}, once your Ambassador agreement is signed you can start introducing business owners straight away. Anything unclear, just ask. 🙂"),
 ("Questions", "Hi {{first_name}}, happy to go through how introductions work and when you earn on a quick call. When suits you?"),
 ("Next step", "Hi {{first_name}}, whenever you are ready: sign the agreement and send me your first three names."),
])
A[("ambassador","client")] = ([
 ("Welcome aboard", "Welcome aboard, {{first_name}}", "Hi {{first_name}},\n\nWelcome aboard as an Ambassador. Here is how to make your first introductions count:\n1. Pick business owners who are busy and want to grow.\n2. Share their stories page with them: {{Proof_Link}}\n3. Send me their name and number, and I will take it from there.\n\nThank you for being part of this." + SIG),
 ("Material to share", "Something you can forward, {{first_name}}", "Hi {{first_name}},\n\nHere is a page you can forward to any business owner you know. It has videos and reviews from people in their own industry: {{Proof_Link}}" + SIG),
 ("Thank you", "Thank you, {{first_name}}", "Hi {{first_name}},\n\nThank you for every introduction so far. If there is anyone else you think would benefit, send me their name and number." + SIG),
],[
 ("Welcome aboard", "Hi {{first_name}}, welcome aboard as an Ambassador! 🎉 Share this page with business owners you know: {{Proof_Link}} and send me their name and number."),
 ("Forward this", "Hi {{first_name}}, here is a page you can forward to any business owner you know: {{Proof_Link}}"),
 ("Thank you", "Hi {{first_name}}, thank you for your introductions! 🙏 Anyone else who would benefit? Send me their name and number."),
])
A[("ambassador","reconnect")] = ([
 ("A while", "{{first_name}}, it has been a while", "Hi {{first_name}},\n\nIt has been a while since we spoke. The Ambassador program is still open for you, and business owners keep getting results like this: {{Proof_Line}}\n\nWould you like to pick it up again? Reply and I will call you." + SIG),
 ("Fresh start", "A fresh start, {{first_name}}", "Hi {{first_name}},\n\nIf now is a better time than before, I would be glad to help you make your first introductions. Here is what you can share: {{Proof_Link}}" + SIG),
 ("How are you", "How are things, {{first_name}}?", "Hi {{first_name}},\n\nHow are things? I would love to catch up whenever suits you." + SIG),
],[
 ("A while", "Hi {{first_name}}, it has been a while! The Ambassador program is still open for you. Want to pick it up again?"),
 ("Fresh start", "Hi {{first_name}}, if now is a better time, I would be glad to help with your first introductions: {{Proof_Link}}"),
 ("How are you", "Hi {{first_name}}, how are things? Would love to catch up. 🙂 {{My_Name}}"),
])

C = "Altus"  # consulting: Retainer, Altus OS, Keynote, enquiries from mananvasa.com and altuscorp.in
A[("consulting","new_lead")] = ([
 ("Thank you for reaching out", "{{first_name}}, thank you for reaching out", "Hi {{first_name}},\n\nThank you for reaching out. Whether you want to grow faster, fix how the team runs, or get your own time back, the first step is a short conversation about where your business is today.\n\n{{Proof_Line}} {{Rating_Line}}\n\nSee what business owners like you say: {{Proof_Link}}\n\nI will call you to set up a time that suits you." + SIG),
 ("What happens next", "What happens next, {{first_name}}", "Hi {{first_name}},\n\nThanks for your enquiry. Here is what happens next:\n1. A short call to understand your business and what you want to change.\n2. A clear view of where the time and money are leaking.\n3. A plan, if it is a fit for both of us.\n\nTheir stories: {{Proof_Link}}\n\nReply with a good time for the call." + SIG),
 ("Story first", "{{first_name}}, a business like yours has done this", "Hi {{first_name}},\n\nHere is one result worth two minutes: {{Proof_Line}}\n\nMore stories from your industry: {{Proof_Link}}\n\nWhen would be a good time to talk?" + SIG),
],[
 ("Thank you", "Hi {{first_name}}, thank you for reaching out! 🙏 The first step is a short call about where your business is today. Stories from people like you: {{Proof_Link}}\n\nWhen suits you? {{My_Name}}"),
 ("Next step", "Hi {{first_name}}, thanks for your enquiry. When is a good time for a short call about your business?"),
 ("Story", "Hi {{first_name}}, here is a result from a business like yours: {{Proof_Line}}\n\nMore: {{Proof_Link}}"),
])
A[("consulting","follow_up")] = ([
 ("As we discussed", "{{first_name}}, as we discussed", "Hi {{first_name}},\n\nThank you for your time on the call. As we discussed, here are stories from business owners who were in a similar spot: {{Proof_Link}}\n\n{{Proof_Line}}\n\nI will call you again as we agreed." + SIG),
 ("Results", "The results I mentioned, {{first_name}}", "Hi {{first_name}},\n\nGood speaking with you. You asked what results people actually get, so here they are in their own words: {{Proof_Link}}\n\nHappy to answer anything else." + SIG),
 ("Nudge", "Picking up from our call, {{first_name}}", "Hi {{first_name}},\n\nPicking up from our call. When would be a good time to take the next step?" + SIG),
],[
 ("As we discussed", "Hi {{first_name}}, thank you for the call. As we discussed, stories from business owners in a similar spot: {{Proof_Link}}"),
 ("Results", "Hi {{first_name}}, you asked about results, so here they are in their own words: {{Proof_Link}}"),
 ("Nudge", "Hi {{first_name}}, picking up from our call. When would be a good time for the next step?"),
])
A[("consulting","no_answer")] = ([
 ("Tried calling", "{{first_name}}, I tried calling you", "Hi {{first_name}},\n\nI tried calling you about your enquiry and could not get through. When is a good time for a short call?\n\nMeanwhile: {{Proof_Link}}" + SIG),
 ("Two lines", "Quick one, {{first_name}}", "Hi {{first_name}},\n\nI called earlier and missed you. Reply with a good time and I will call you back." + SIG),
 ("Proof", "{{first_name}}, a story worth two minutes", "Hi {{first_name}},\n\nCould not reach you, so here is something worth two minutes: {{Proof_Line}}\n\n{{Proof_Link}}" + SIG),
],[
 ("Tried calling", "Hi {{first_name}}, {{My_Name}} here. I tried calling about your enquiry. When is a good time to talk?"),
 ("Short", "Hi {{first_name}}, missed you on the call. Reply with a good time and I will call you back. 🙂"),
 ("Proof", "Hi {{first_name}}, I tried reaching you. Meanwhile: {{Proof_Link}}"),
])
A[("consulting","meeting_set")] = ([
 ("Looking forward", "{{first_name}}, looking forward to our meeting", "Hi {{first_name}},\n\nLooking forward to our meeting. To make the most of it, think of the one thing in your business you most want to change.\n\nWhat others got from these conversations: {{Proof_Link}}" + SIG),
 ("Before we meet", "Before we meet, {{first_name}}", "Hi {{first_name}},\n\nBefore we meet, here is one story worth a look: {{Proof_Line}}\n\n{{Proof_Link}}" + SIG),
 ("Confirm", "See you soon, {{first_name}}", "Hi {{first_name}},\n\nJust confirming our meeting. If the time no longer works, reply and I will move it." + SIG),
],[
 ("Looking forward", "Hi {{first_name}}, looking forward to our meeting! Think of the one thing in your business you most want to change. 🙂"),
 ("Before we meet", "Hi {{first_name}}, before we meet, a story worth a look: {{Proof_Link}}"),
 ("Confirm", "Hi {{first_name}}, just confirming our meeting. If the time no longer works, reply here and I will move it."),
])
A[("consulting","considering")] = ([
 ("While you decide", "{{first_name}}, results from people like you", "Hi {{first_name}},\n\nThank you for your time. While you think the proposal over, here are results from business owners who sat where you are now: {{Proof_Link}}\n\n{{Proof_Line}} {{Rating_Line}}\n\nAny question at all, reply or call me." + SIG),
 ("Questions", "Your questions, answered", "Hi {{first_name}},\n\nAt this stage most people ask two things: will it work for my business, and how soon will I see a change. The best answer comes from people who have done it: {{Proof_Link}}\n\nHappy to get on a call whenever suits you." + SIG),
 ("Next step", "The next step, {{first_name}}", "Hi {{first_name}},\n\nWhenever you are ready, reply to this email or call me, and I will set up the next step." + SIG),
],[
 ("Results", "Hi {{first_name}}, while you think it over, here are results from business owners like you: {{Proof_Link}}"),
 ("Questions", "Hi {{first_name}}, will it work for your kind of business? See what people in your industry say: {{Proof_Link}}"),
 ("Next step", "Hi {{first_name}}, whenever you are ready, reply here and I will set up the next step. 🙂"),
])
A[("consulting","client")] = ([
 ("Thank you", "Thank you, {{first_name}}", "Hi {{first_name}},\n\nThank you for trusting us with your business. It means a lot.\n\nIf you know a business owner who would benefit the way you did, I would be glad to talk to them. Just reply with their name and number." + SIG),
 ("Your review", "{{first_name}}, would you share your experience?", "Hi {{first_name}},\n\nYour story could help another business owner take the first step. Would you share your experience in a short Google review?" + SIG),
 ("Next level", "{{first_name}}, ready for the next level?", "Hi {{first_name}},\n\nNow that the foundation is in place, the next level is about scaling what works. Reply and I will share what that could look like for your business." + SIG),
],[
 ("Thank you", "Hi {{first_name}}, thank you for trusting us! 🙏 Know a business owner who would benefit? Send me their name and number."),
 ("Review", "Hi {{first_name}}, your story could help another business owner. Would you share a short Google review? Thank you! 🙏"),
 ("Next level", "Hi {{first_name}}, ready for the next level? Reply here and I will share what scaling could look like for you."),
])
A[("consulting","reconnect")] = ([
 ("A while", "{{first_name}}, it has been a while", "Hi {{first_name}},\n\nIt has been a while since we spoke. Business owners like you have been getting results like this: {{Proof_Line}}\n\nTheir stories: {{Proof_Link}}\n\nIs now a better time to talk?" + SIG),
 ("What is new", "What is new for you, {{first_name}}?", "Hi {{first_name}},\n\nHow is business? I would love to hear what has changed since we last spoke." + SIG),
 ("Short", "{{first_name}}, a quick hello", "Hi {{first_name}},\n\nA quick hello. If growing the business is on your mind this year, I am happy to talk whenever suits you." + SIG),
],[
 ("A while", "Hi {{first_name}}, it has been a while! Business owners like you have been getting results like this: {{Proof_Line}}\n\n{{Proof_Link}}"),
 ("How is business", "Hi {{first_name}}, how is business? Would love to hear what has changed since we last spoke. 🙂"),
 ("Short", "Hi {{first_name}}, a quick hello. Happy to talk whenever growing the business is on your mind."),
])
def esc(s): return s.replace("'", "''")
rows = []
for (tr, sit), (emails, was) in A.items():
    for i, (n, sub, b) in enumerate(emails, 1): rows.append(f"('{tr}','{sit}','email',{i},'{esc(n)}','{esc(sub)}','{esc(b)}')")
    for i, (n, b) in enumerate(was, 1): rows.append(f"('{tr}','{sit}','whatsapp',{i},'{esc(n)}',null,'{esc(b)}')")
print("insert into marketing.quick_messages (track, situation, channel, variant, name, subject, body) values\n" + ",\n".join(rows) +
      "\non conflict (track, situation, channel, variant) do update set name = excluded.name, subject = excluded.subject, body = excluded.body, updated_at = now();")
