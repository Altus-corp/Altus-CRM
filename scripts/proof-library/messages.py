# Ready messages for "what to send next": 3 email and 3 WhatsApp versions per situation.
# Manan sir's rules: lead with what's in it for the reader; never "by Altus Corp"; whenever the 3.5 hours
# is mentioned, end on the promise. **text** is bold in email, *text* in WhatsApp.
PROMISE_E = "**Double your Business without Investing any more Time or Money or without taking any more Stress or Risk.**"
PROMISE_W = "*Double your Business without Investing any more Time or Money or without taking any more Stress or Risk.*"

M = {}  # situation -> (email list of (name, subject, body), whatsapp list of (name, body))

M["new_lead"] = ([
 ("Warm thank you", "{{first_name}}, here is what the next 3.5 hours can do for you",
  "Hi {{first_name}},\n\nThank you for reaching out. You took the first step towards a business that runs on clear priorities instead of daily firefighting.\n\n{{Proof_Line}} {{Rating_Line}}\n\nIn {{Program}}, you get 3.5 hours that show you exactly where your time and money are leaking, and what to fix first. {{Session_Line}}\n\n" + PROMISE_E + "\n\nReserve your seat here: {{Register_Link}}\n\nI will call you shortly to answer any questions.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Short and direct", "Your seat for {{Program}}, {{first_name}}",
  "Hi {{first_name}},\n\nThanks for your interest. Here is the short version of what you get: a clear plan to grow your business without working longer hours.\n\n{{Proof_Line}}\n\nSee what other business owners say: {{Proof_Link}}\n\nIt takes 3.5 hours. " + PROMISE_E + "\n\nPick your date here: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Story first", "{{first_name}}, a business like yours has already done this",
  "Hi {{first_name}},\n\nBefore anything else, here is one result that matters: {{Proof_Line}}\n\nThey started exactly where you are today, with a lot on their plate and not enough hours in the day. {{Rating_Line}}\n\nIn 3.5 hours of {{Program}} you will see the same system they used. " + PROMISE_E + "\n\nChoose the date that suits you: {{Register_Link}}\n\nWarm regards,\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Warm thank you", "Hi {{first_name}}, thank you for reaching out! 🙏\n\nIn 3.5 hours of {{Program}} you will see where your time and money are leaking and what to fix first.\n\n" + PROMISE_W + "\n\nSee what business owners like you say: {{Proof_Link}}\n\nReserve your seat: {{Register_Link}}\n\n{{My_Name}}"),
 ("Short", "Hi {{first_name}}, {{My_Name}} here. Thanks for your interest in {{Program}}.\n\n{{Proof_Line}}\n\nPick your date here: {{Register_Link}}\nTheir stories: {{Proof_Link}}"),
 ("Question", "Hi {{first_name}}, thank you for registering your interest! Quick question: what is the one thing in your business you would like to fix first? Reply here and I will show you how {{Program}} helps with exactly that.\n\nStories from people like you: {{Proof_Link}}"),
])

M["registered"] = ([
 ("Excellent choice", "{{first_name}}, you have made an excellent choice",
  "Hi {{first_name}},\n\nYou have made an excellent choice. The next 3.5 hours can change how your business runs. {{Session_Line}}\n\nHere is what comes next:\n1. Keep the time free and join from a laptop if you can.\n2. Bring one problem in your business you want solved.\n3. Keep a notebook ready. You will want to write things down.\n\n" + PROMISE_E + "\n\nWhile you wait, see what others got from it: {{Proof_Link}}\n\nSee you there,\n{{My_Name}}\n{{My_Phone}}"),
 ("What to expect", "What you will walk away with, {{first_name}}",
  "Hi {{first_name}},\n\nYour seat is confirmed. {{Session_Line}}\n\nYou will walk away knowing which three things to stop, which to delegate, and which one thing will grow your business fastest.\n\n{{Proof_Line}} {{Rating_Line}}\n\n" + PROMISE_E + "\n\nSee their stories: {{Proof_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Bring a friend", "{{first_name}}, one small thing before your session",
  "Hi {{first_name}},\n\nThank you for registering. {{Session_Line}}\n\nOne small thing: business owners get the most out of it when their partner or a key person in the team joins too. You are welcome to bring them along.\n\nIn 3.5 hours, " + PROMISE_E + "\n\nWhat others say: {{Proof_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Excellent choice", "Hi {{first_name}}, you have made an excellent choice! 🎉 {{Session_Line}}\n\nBring one problem in your business you want solved, and a notebook.\n\n" + PROMISE_W + "\n\nWhat others got from it: {{Proof_Link}}"),
 ("Reminder style", "Hi {{first_name}}, your seat for {{Program}} is confirmed. {{Session_Line}}\n\nSave this number so you get the joining details on time. See you there!\n\n{{My_Name}}"),
 ("Bring a partner", "Hi {{first_name}}, thank you for registering! You are welcome to bring your partner or a key team member along. Business owners get the most out of it that way.\n\nTheir stories: {{Proof_Link}}"),
])

M["follow_up"] = ([
 ("As we discussed", "{{first_name}}, as we discussed",
  "Hi {{first_name}},\n\nThank you for your time on the call. As we discussed, here are a few stories from business owners who were in a similar spot.\n\n{{Proof_Line}} {{Rating_Line}}\n\nSee them here: {{Proof_Link}}\n\nWhen you are ready, you can pick your date here: {{Register_Link}}\n\nI will call you again as we agreed.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Proof first", "The results I mentioned, {{first_name}}",
  "Hi {{first_name}},\n\nGood speaking with you. You asked what results people actually get, so here they are in their own words: {{Proof_Link}}\n\n{{Proof_Line}}\n\nIt takes 3.5 hours. " + PROMISE_E + "\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Gentle nudge", "Picking up from our call, {{first_name}}",
  "Hi {{first_name}},\n\nPicking up from our call. I know how busy things get, so I will keep this short.\n\nThe next {{Program}} date is open. {{Session_Line}} You can reserve your seat here: {{Register_Link}}\n\nIf you have any question, just reply to this email.\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("As we discussed", "Hi {{first_name}}, thank you for your time on the call. As we discussed, here are stories from business owners in a similar spot: {{Proof_Link}}\n\nWhen you are ready: {{Register_Link}}\n\n{{My_Name}}"),
 ("Results", "Hi {{first_name}}, good speaking with you. You asked about results, so here they are in their own words: {{Proof_Link}}\n\n{{Proof_Line}}"),
 ("Short nudge", "Hi {{first_name}}, picking up from our call. The next {{Program}} date is open. {{Session_Line}}\n\nReserve your seat: {{Register_Link}}"),
])

M["no_answer"] = ([
 ("Tried calling", "{{first_name}}, I tried calling you",
  "Hi {{first_name}},\n\nI tried calling you about {{Program}} and could not get through. No problem at all.\n\nHere is the short version: in 3.5 hours you get a clear plan for your business. " + PROMISE_E + "\n\n{{Proof_Line}}\n\nPick a date here: {{Register_Link}}, or reply with a good time to call.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Two lines", "Quick one, {{first_name}}",
  "Hi {{first_name}},\n\nI called earlier and missed you. When is a good time for a two-minute call?\n\nMeanwhile, this is what business owners like you say: {{Proof_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Proof", "{{first_name}}, a story worth two minutes",
  "Hi {{first_name}},\n\nI could not reach you on the phone, so here is something worth two minutes: {{Proof_Line}} {{Rating_Line}}\n\nSee their stories: {{Proof_Link}}\n\nReply with a good time and I will call you.\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Tried calling", "Hi {{first_name}}, {{My_Name}} here. I tried calling you about {{Program}}. When is a good time for a quick call?"),
 ("With proof", "Hi {{first_name}}, I tried reaching you. Meanwhile, see what business owners like you got from {{Program}}: {{Proof_Link}}"),
 ("Short", "Hi {{first_name}}, missed you on the call. Reply with a good time and I will call you back. 🙂"),
])

M["missed_session"] = ([
 ("We missed you", "{{first_name}}, we missed you",
  "Hi {{first_name}},\n\nWe missed you at {{Program}}. Things come up, and that is completely fine.\n\nThe good news: you can join the next one. {{Session_Line}}\n\nIn 3.5 hours, " + PROMISE_E + "\n\nPick your new date: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("What you missed", "Here is what you missed, {{first_name}}",
  "Hi {{first_name}},\n\nHere is what you missed: {{Proof_Line}}\n\nThat is the kind of change people make after these 3.5 hours. See more stories: {{Proof_Link}}\n\nThe next date is open: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Saved a seat", "{{first_name}}, I saved you a seat",
  "Hi {{first_name}},\n\nI noticed you could not make it, so I have kept a seat for you in the next {{Program}}. {{Session_Line}}\n\nJust confirm here: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("We missed you", "Hi {{first_name}}, we missed you at {{Program}}! The next date is open. {{Session_Line}}\n\nPick your date: {{Register_Link}}"),
 ("What you missed", "Hi {{first_name}}, here is what you missed: {{Proof_Line}}\n\nNext date: {{Register_Link}}"),
 ("Saved a seat", "Hi {{first_name}}, I have kept a seat for you in the next {{Program}}. Just confirm here: {{Register_Link}} 🙂"),
])

M["considering"] = ([
 ("Results from people like you", "{{first_name}}, what business owners like you achieved",
  "Hi {{first_name}},\n\nThank you for your time. While you think it over, here are results from business owners who sat where you are now.\n\n{{Proof_Line}} {{Rating_Line}}\n\nTheir stories, in their own words: {{Proof_Link}}\n\nAny question at all, just reply or call me.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Answering questions", "Your questions, answered",
  "Hi {{first_name}},\n\nMost people ask the same two things at this stage: will it work for my kind of business, and how soon will I see a change.\n\nThe best answer comes from people who have done it: {{Proof_Link}}\n\n{{Proof_Line}}\n\nHappy to get on a call whenever suits you.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Next step", "The next step, {{first_name}}",
  "Hi {{first_name}},\n\nWhenever you are ready, the next step is simple. Reply to this email or call me, and I will set it up for you.\n\nMeanwhile: {{Proof_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Results", "Hi {{first_name}}, thank you for your time. While you think it over, here are results from business owners like you: {{Proof_Link}}"),
 ("Questions", "Hi {{first_name}}, will it work for your kind of business? See what people in your industry say: {{Proof_Link}}\n\nHappy to talk anytime. {{My_Name}}"),
 ("Next step", "Hi {{first_name}}, whenever you are ready, just reply here and I will set up the next step for you. 🙂"),
])

M["meeting_set"] = ([
 ("Looking forward", "{{first_name}}, looking forward to our meeting",
  "Hi {{first_name}},\n\nLooking forward to our meeting. To make the most of it, think of the one thing in your business you most want to change.\n\nHere is what others got from these conversations: {{Proof_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Before we meet", "Before we meet, {{first_name}}",
  "Hi {{first_name}},\n\nBefore we meet, here is one story worth a look: {{Proof_Line}}\n\nMore stories: {{Proof_Link}}\n\nSee you soon,\n{{My_Name}}\n{{My_Phone}}"),
 ("Short confirm", "See you soon, {{first_name}}",
  "Hi {{first_name}},\n\nJust confirming our meeting. If the time no longer works, reply and I will move it.\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Looking forward", "Hi {{first_name}}, looking forward to our meeting! Think of the one thing in your business you most want to change. 🙂"),
 ("Before we meet", "Hi {{first_name}}, before we meet, here is a story worth a look: {{Proof_Link}}"),
 ("Confirm", "Hi {{first_name}}, just confirming our meeting. If the time no longer works, reply here and I will move it."),
])

M["reconnect"] = ([
 ("It has been a while", "{{first_name}}, it has been a while",
  "Hi {{first_name}},\n\nIt has been a while since we spoke. A lot has happened since, and business owners like you have been getting results like this: {{Proof_Line}}\n\nSee their stories: {{Proof_Link}}\n\nThe next {{Program}} is open. In 3.5 hours, " + PROMISE_E + "\n\nPick a date: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
 ("What is new", "What is new for you, {{first_name}}?",
  "Hi {{first_name}},\n\nHow is business? I would love to hear what has changed since we last spoke.\n\nMeanwhile, here is what others have achieved: {{Proof_Link}}\n\nReply anytime.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Fresh date", "{{first_name}}, a fresh date for you",
  "Hi {{first_name}},\n\nWe have a fresh {{Program}} date coming up. {{Session_Line}}\n\nIf now is a better time than before, your seat is here: {{Register_Link}}\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("A while", "Hi {{first_name}}, it has been a while! Business owners like you have been getting results like this: {{Proof_Line}}\n\nStories: {{Proof_Link}}"),
 ("How is business", "Hi {{first_name}}, how is business? Would love to hear what has changed since we last spoke. 🙂 {{My_Name}}"),
 ("Fresh date", "Hi {{first_name}}, a fresh {{Program}} date is coming up. {{Session_Line}}\n\nYour seat: {{Register_Link}}"),
])

M["client"] = ([
 ("Thank you", "Thank you, {{first_name}}",
  "Hi {{first_name}},\n\nThank you for trusting us. It means a lot.\n\nIf you know a business owner who would benefit the way you did, I would be glad to invite them as your guest. Just reply with their name and number.\n\n{{My_Name}}\n{{My_Phone}}"),
 ("Your review", "{{first_name}}, would you share your experience?",
  "Hi {{first_name}},\n\nYour story could help another business owner take the first step. Would you share your experience in a short Google review?\n\nThese are a few from others: {{Proof_Link}}\n\nThank you,\n{{My_Name}}"),
 ("Next level", "{{first_name}}, ready for the next level?",
  "Hi {{first_name}},\n\nNow that you have the foundation, the next level is about scaling what works. Reply and I will share what that looks like for your business.\n\n{{My_Name}}\n{{My_Phone}}"),
],[
 ("Thank you", "Hi {{first_name}}, thank you for trusting us! 🙏 If you know a business owner who would benefit, send me their name and number and I will invite them as your guest."),
 ("Review", "Hi {{first_name}}, your story could help another business owner. Would you share a short Google review? Thank you! 🙏"),
 ("Next level", "Hi {{first_name}}, ready for the next level? Reply here and I will share what scaling looks like for your business."),
])

def esc(s): return s.replace("'", "''")
rows = []
for sit, (emails, was) in M.items():
    for i, (name, subj, body) in enumerate(emails, 1):
        rows.append(f"('{sit}','email',{i},'{esc(name)}','{esc(subj)}','{esc(body)}')")
    for i, (name, body) in enumerate(was, 1):
        rows.append(f"('{sit}','whatsapp',{i},'{esc(name)}',null,'{esc(body)}')")
print("insert into marketing.quick_messages (situation, channel, variant, name, subject, body) values\n" + ",\n".join(rows) +
      "\non conflict (situation, channel, variant) do update set name = excluded.name, subject = excluded.subject, body = excluded.body, updated_at = now();")
