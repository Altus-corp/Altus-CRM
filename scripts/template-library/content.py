# Copy for the Productivity Shastra (PSO) and Business Scale-Up Shastra (BSS) orientation emails and WhatsApp
# templates. Built on Manan sir's feedback (WhatsApp, Dec 24): no "by Altus Corp" at the end; say what is in it
# for the reader and why they should give the time; end with the bold promise. Lines on objections and value come
# from the "FAQ and Objections for PSO" doc (LBA / RBA answers) and the one-liners sheet.

PROMISE = "Double your Business without Investing any more Time or Money or without taking any more Stress or Risk"

PROGRAMS = {
    "PSO": dict(
        name="Productivity Shastra", short="Productivity Shastra", event="Productivity Shastra Orientation",
        hours="3.5 hours", hours_word="three and a half hours", team="Team Productivity Shastra",
        wiifm=[
            "A full proof method to get tangible results in your business in a time-bound manner, as a habit",
            "Where your hours really go, and the 2 to 3 hours a day you can win back",
            "Why your team waits for you on every decision, and the system that fixes it",
            "A written action plan for your own business, not notes and not motivation",
        ],
        proof_stat="19,500+ people coached across 160+ kinds of business",
        stats=[("19,500+", "people coached"), ("160+", "kinds of business"), ("3.5 hrs", "free, live")],
        kind="free, live, online session with Manan Vasa",
    ),
    "BSS": dict(
        name="Business Scale-Up Shastra", short="Business Scale-Up Shastra", event="Business Scale-Up Shastra Live Orientation",
        hours="3 hours", hours_word="three hours", team="Team Business Scale-Up Shastra",
        wiifm=[
            "How to scale nine functions of your business: strategy, decisions, sales, finance, HR, marketing, ops, production and MIS",
            "Where your business depends on you today, and how to take yourself out of the bottleneck",
            "How founders like you grew revenue with no added working capital",
            "A clear first step for your own business, decided before you leave",
        ],
        proof_stat="1,500+ founders advised across 200+ industries",
        stats=[("1,500+", "founders advised"), ("200+", "industries"), ("3 hrs", "free, live")],
        kind="free, live orientation with Manan Vasa",
    ),
}

STAGES = ["invite", "registered", "three_days", "one_day", "no_show", "attended"]
STAGE_LABEL = {
    "invite": "General invite (no dates)",
    "registered": "Thank you for registering",
    "three_days": "3 days before",
    "one_day": "1 day before",
    "no_show": "Registered but did not attend",
    "attended": "Attended but did not buy",
}


def email_copy(prog: str, stage: str) -> dict:
    P = PROGRAMS[prog]
    n, ev, hrs = P["name"], P["event"], P["hours"]
    c: dict = dict(details=False, cta=None, proof=True, list_title="What you walk away with", items=P["wiifm"])
    if stage == "invite":
        c.update(
            subjects=[
                f"{hrs} that can double your business",
                f"An invite to {n}, free and live",
                "Is your business still waiting for you on every decision?",
                f"What would 2 extra hours a day do for your business?",
                f"Your seat at {n} is open",
            ],
            preheader=f"A {P['kind']}. Here is what is in it for you.",
            headline=f"Give us {hrs}. Walk away with a business that runs without chasing you.",
            paras=[
                f"You are invited to {ev}, a {P['kind']}.",
                "Most founders we speak to work all day, answer every call, and still see the month end below target. The reason is almost never sales or competition. It is the absence of systems. This session gives that problem a name and a fix.",
            ],
            cta=("Pick your date", "{{Register_Link}}"),
            after_cta="It is completely free. Choose the date that suits you and we will send your joining details.",
        )
    elif stage == "registered":
        c.update(
            subjects=[
                "You are in. Here is what the next " + hrs + " will give you",
                f"Your {n} seat is confirmed",
                f"Confirmed: {{{{Date}}}} at {{{{Time}}}}",
                "Block these " + hrs + ". Here is why it is worth it",
                f"Registration confirmed for {n}",
            ],
            preheader="Your joining details are inside, plus what you will take back to your business.",
            headline="Your seat is confirmed.",
            paras=[
                f"Thank you for registering for {ev}. Your seat is confirmed.",
                f"We promise this will be worth your {hrs}. You will not leave with notes and motivation. You will leave with a plan for your own business.",
            ],
            details=True, cta=("Join on Zoom", "{{Zoom_Link}}"),
            after_cta=f"Please block the full {hrs} and keep your camera on. The founders who get the most out of it come with their biggest business problem in mind.",
        )
    elif stage == "three_days":
        c.update(
            subjects=[
                f"3 days to go: what {hrs} will give you",
                f"3 days to your {n}",
                "Bring your biggest business problem on {{Date}}",
                "Your business in 3 days from now",
                f"Reminder: {n} on {{{{Date}}}}",
            ],
            preheader=f"{{{{Date}}}} at {{{{Time}}}}. Free, live, {hrs}.",
            headline="3 days to go.",
            paras=[
                f"A reminder that your {ev} is on {{{{Date}}}} at {{{{Time}}}}. It is free, live and runs for {hrs}.",
                "Here is a small task before you come: write down the one problem in your business that keeps you up at night. Bring it. Watch what the framework does to it.",
            ],
            details=True, cta=("Save the joining link", "{{Zoom_Link}}"),
            after_cta="Almost every founder says the same thing after the session: it felt like one hour.",
        )
    elif stage == "one_day":
        c.update(
            subjects=[
                "Tomorrow: the " + hrs + " that change how your business runs",
                f"Tomorrow at {{{{Time}}}}: {n}",
                "See you tomorrow. Here is your link",
                "Your seat is ready for tomorrow",
                f"1 day to your {n}",
            ],
            preheader="Your Zoom link and passcode are inside.",
            headline="See you tomorrow.",
            paras=[
                f"Your {ev} is tomorrow, {{{{Date}}}} at {{{{Time}}}}.",
                f"Please join 10 minutes early from a laptop, keep your camera on, and keep a notebook ready. The {hrs} build on each other: first the business diagnosis, then the system frameworks, then your own action plan.",
            ],
            details=True, cta=("Join on Zoom", "{{Zoom_Link}}"),
            after_cta="If something comes up, just reply and we will move you to the next date.",
        )
    elif stage == "no_show":
        c.update(
            subjects=[
                "We missed you. Your seat for the next date is open",
                "Something came up? Here is the next date",
                f"You missed {n}, but not the chance",
                "The founders who almost did not come",
                "One reply and your next seat is held",
            ],
            preheader="The next session is on {{Next_Date}}. Reply and we hold your seat.",
            headline="We missed you.",
            paras=[
                f"We saved a seat for you at {ev}, and we understand: the business always needs you.",
                "That is exactly what this session fixes. Almost every founder who came through it will tell you they nearly did not come that day. Then they came, and things changed.",
                "The next session is on {{Next_Date}}. Just reply to this email with YES and we will hold your seat.",
            ],
            list_title="What you will still get",
            after_cta=None,
        )
    elif stage == "attended":
        c.update(
            subjects=[
                f"Thank you for your {hrs}. Here is your next step",
                "From learning to results",
                "You saw what is possible. Now make it real",
                f"What happens after {n}",
                "Your next step, when you are ready",
            ],
            preheader="What implementation can look like for your business.",
            headline="Thank you for your time.",
            paras=[
                f"Thank you, on behalf of Manan Vasa, for giving us {hrs} of your time. We hope you now see what is possible for your business.",
                "Most sessions give you energy on the day and nothing on Monday morning. Ours is built for implementation. We stay with you until the systems are actually running in your business.",
                "If you are thinking of taking the Leap of Faith and joining our 45-Day Implementation Engagement, call {{Executive_Name}} on {{Executive_Phone}}, or just reply to this email.",
            ],
            list_title="What implementation gives you",
            items=[
                "Revenue that becomes predictable, quarter after quarter",
                "Your own working hours cut, with 2 to 3 hours a day back",
                "A team that decides on its own, with clear roles and KPIs",
                "Someone behind you until the work is actually done",
            ],
            after_cta="Know someone who would benefit? Our next session is on {{Next_Date}}. Reply with their name and number.",
        )
    c["promise"] = PROMISE
    c["hello"] = "Hello {{first_name|there}},"
    c["team"] = P["team"]
    c["program_name"] = n
    c["stats"] = P["stats"]
    c["proof_stat"] = P["proof_stat"]
    c["hours"] = hrs
    return c


# WhatsApp templates in Meta's format: name lowercase with underscores; body <= 1024 characters with {{1}}..{{n}}
# in order, not at the very start or end; footer <= 60 characters, no variables; header text <= 60 characters.
# Categories: UTILITY only for factual updates about a seat the person booked; anything that persuades is MARKETING.
def whatsapp(prog: str) -> list[dict]:
    P = PROGRAMS[prog]
    n, ev, hrs, code = P["name"], P["event"], P["hours"], prog.lower()
    W = []
    def t(stage, v, cat, header, body, examples, buttons, footer="Reply STOP to stop these messages"):
        W.append(dict(stage=stage, variant=v, name=f"{code}_{stage}_v{v}", category=cat, language="en",
                      header_type="TEXT" if header else "NONE", header_text=header, body=body, footer=footer,
                      buttons=buttons, examples=examples))
    # The invite opens the program's own sign-up page (a fixed link). Zoom buttons carry the meeting number as the
    # one variable Meta allows at the end of a URL button.
    def url_btn(text, ex):
        if ex == "register":
            return {"type": "URL", "text": text, "url": "https://productivityshastra.com/register" if prog == "PSO" else "https://businessscaleupshastra.com"}
        return {"type": "URL", "text": text, "url": "https://zoom.us/j/{{1}}", "example": ["https://zoom.us/j/81234567890"]}
    t("invite", 1, "MARKETING", f"Free invite: {n}",
      f"Hello {{{{1}}}},\n\nYou are invited to {ev}, a {P['kind']}.\n\nIn {hrs} you get a proven method to get results in your business on time, every time, and a written plan for your own business.\n\nThe promise: *{PROMISE}*.\n\nTap below to pick a date that suits you.",
      ["Rahul"], [url_btn("Pick your date", "register")])
    t("invite", 2, "MARKETING", None,
      f"Hello {{{{1}}}}, are you still the person your team calls for every decision?\n\n{ev} shows you the systems that take you out of the bottleneck. Free, live, {hrs}.\n\n*{PROMISE}*.\n\nReply YES and we will send you the next dates.",
      ["Rahul"], [{"type": "QUICK_REPLY", "text": "YES, send dates"}, {"type": "QUICK_REPLY", "text": "Not now"}])
    t("registered", 1, "UTILITY", "Your seat is confirmed",
      f"Hello {{{{1}}}}, your seat for {ev} is confirmed.\n\nDate: {{{{2}}}}\nTime: {{{{3}}}}\nMeeting ID: {{{{4}}}}\nPasscode: {{{{5}}}}\n\nPlease block the full {hrs} and join from a laptop with your camera on.",
      ["Rahul", "Saturday, 10 January", "4:00 PM", "812 3456 7890", "PS2026"], [url_btn("Join on Zoom", "join")], footer="Reply to this message if you need to move your date")
    t("registered", 2, "MARKETING", "You are in",
      f"Hello {{{{1}}}}, thank you for registering for {ev} on {{{{2}}}} at {{{{3}}}}.\n\nCome with your biggest business problem. In {hrs} you will see what is holding it back and leave with a plan for your own business.\n\n*{PROMISE}*.",
      ["Rahul", "Saturday, 10 January", "4:00 PM"], [{"type": "QUICK_REPLY", "text": "I will be there"}, {"type": "QUICK_REPLY", "text": "Change my date"}])
    t("three_days", 1, "UTILITY", "3 days to go",
      f"Hello {{{{1}}}}, a reminder that your {ev} is on {{{{2}}}} at {{{{3}}}}. It runs for {hrs}.\n\nYour Meeting ID is {{{{4}}}} and the passcode is {{{{5}}}}.",
      ["Rahul", "Saturday, 10 January", "4:00 PM", "812 3456 7890", "PS2026"], [url_btn("Save the link", "join")], footer="Reply to this message if you need to move your date")
    t("three_days", 2, "MARKETING", None,
      f"Hello {{{{1}}}}, 3 days to your {ev} on {{{{2}}}}.\n\nOne small task before you come: write down the one problem in your business that keeps you up at night. Bring it, and watch what the framework does to it.\n\n*{PROMISE}*.",
      ["Rahul", "Saturday, 10 January"], [{"type": "QUICK_REPLY", "text": "Done, see you"}])
    t("one_day", 1, "UTILITY", "See you tomorrow",
      f"Hello {{{{1}}}}, your {ev} is tomorrow, {{{{2}}}} at {{{{3}}}}.\n\nMeeting ID: {{{{4}}}}\nPasscode: {{{{5}}}}\n\nPlease join 10 minutes early and keep your camera on.",
      ["Rahul", "Saturday, 10 January", "4:00 PM", "812 3456 7890", "PS2026"], [url_btn("Join on Zoom", "join")], footer="Reply to this message if you need to move your date")
    t("one_day", 2, "MARKETING", None,
      f"Hello {{{{1}}}}, tomorrow at {{{{2}}}} is your {ev}.\n\nKeep a notebook ready. Founders tell us the {hrs} felt like one hour, because they were busy writing down what to fix first.\n\n*{PROMISE}*.",
      ["Rahul", "4:00 PM"], [{"type": "QUICK_REPLY", "text": "I am ready"}, {"type": "QUICK_REPLY", "text": "Move my date"}])
    t("no_show", 1, "MARKETING", "We missed you",
      f"Hello {{{{1}}}}, we missed you at {ev}. We understand, the business always needs you.\n\nThat is exactly what this session fixes. The next one is on {{{{2}}}}.\n\n*{PROMISE}*.\n\nReply YES and we will hold your seat.",
      ["Rahul", "Saturday, 17 January"], [{"type": "QUICK_REPLY", "text": "YES, hold my seat"}, {"type": "QUICK_REPLY", "text": "Another date"}])
    t("no_show", 2, "MARKETING", None,
      f"Hello {{{{1}}}}, almost every founder who came to {n} says they nearly did not come that day. Then they came, and things changed.\n\nYour seat for {{{{2}}}} is open. Reply YES and it is yours.",
      ["Rahul", "Saturday, 17 January"], [{"type": "QUICK_REPLY", "text": "YES"}])
    t("attended", 1, "MARKETING", "Thank you for your time",
      f"Hello {{{{1}}}}, thank you for giving us {hrs} at {n}. We hope you now see what is possible for your business.\n\nIf you are ready to make it real with our 45-Day Implementation Engagement, call {{{{2}}}} on {{{{3}}}}.\n\n*{PROMISE}*.",
      ["Rahul", "Priya", "+91 98200 00000"], [{"type": "QUICK_REPLY", "text": "Call me"}, {"type": "QUICK_REPLY", "text": "Send details"}])
    t("attended", 2, "MARKETING", None,
      f"Hello {{{{1}}}}, most sessions give you energy on the day and nothing on Monday. Ours is built for implementation: we stay with you until the systems actually run in your business.\n\nReply CALL and {{{{2}}}} from our team will call you.",
      ["Rahul", "Priya"], [{"type": "QUICK_REPLY", "text": "CALL"}])
    return W
