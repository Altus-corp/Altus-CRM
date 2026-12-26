# Five email designs, each built from the styles in the shared screenshots, in Marketing Manager's colours
# (cream, green, gold; no red). Every design is table-based with inline styles so it holds up in Gmail, Outlook
# and phone mail apps. One link at most (the CTA, plus the proof video), because many links push mail to spam.
import html as H

CREAM, CANVAS, INK, GREEN, GOLD, MUTED, LINE, FOREST, MINT, PAPER = "#FAF6EC", "#E7E5DF", "#141414", "#1F6B45", "#C9A227", "#5A5A52", "#E4DBC3", "#16251C", "#DCEBDF", "#FFFFFF"
F = "Arial, Helvetica, sans-serif"

DESIGNS = {
    1: ("Frosted", "Soft misty canvas with a frosted card, after the first compose screenshot"),
    2: ("Clean card", "Light grey canvas, plain white card, quiet type, after the second screenshot"),
    3: ("Forest frame", "Card set in a deep green frame with a light button, after the third screenshot"),
    4: ("Inbox list", "Points laid out as rows with small labels, after the inbox screenshot"),
    5: ("Recap banner", "Mint banner with a big headline and three number tiles, after the Gmail screenshot"),
}


def e(s: str) -> str:
    # Escape, but keep merge tags as they are.
    return H.escape(s, quote=False)


def p(text, size=16, color=INK, pad="0 32px 16px 32px", bold=False, extra=""):
    w = "font-weight:bold;" if bold else ""
    return f'<tr><td style="padding:{pad};font-family:{F};font-size:{size}px;line-height:{int(size*1.5)}px;color:{color};{w}{extra}">{text}</td></tr>'


def button(label, href, bg=GREEN, fg="#FFFFFF", pad="4px 32px 22px 32px", radius=8, border=""):
    return (f'<tr><td align="left" style="padding:{pad};"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
            f'<td align="center" bgcolor="{bg}" style="border-radius:{radius}px;{border}"><a href="{href}" style="display:inline-block;padding:13px 26px;font-family:{F};'
            f'font-size:16px;font-weight:bold;color:{fg};text-decoration:none;border-radius:{radius}px;">{e(label)}</a></td></tr></table></td></tr>')


def details_table(bg=PAPER, line=LINE, label=MUTED):
    rows = [("Date", "{{Date}}"), ("Time", "{{Time}}"), ("Meeting ID", "{{Meeting_ID}}"), ("Passcode", "{{Passcode}}")]
    cells = "".join(
        f'<tr><td style="padding:9px 14px;font-family:{F};font-size:14px;line-height:20px;color:{label};width:110px;border-bottom:1px solid {line};">{a}</td>'
        f'<td style="padding:9px 14px;font-family:{F};font-size:15px;line-height:20px;color:{INK};font-weight:bold;border-bottom:1px solid {line};">{b}</td></tr>' for a, b in rows)
    return f'<tr><td style="padding:0 32px 20px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{bg};border:1px solid {line};border-radius:10px;">{cells}</table></td></tr>'


def bullets(title, items, dot=GREEN, title_color=GREEN):
    li = "".join(f'<tr><td valign="top" style="padding:0 10px 10px 0;font-family:{F};font-size:16px;line-height:24px;color:{dot};">&#9679;</td>'
                 f'<td style="padding:0 0 10px 0;font-family:{F};font-size:16px;line-height:24px;color:{INK};">{e(i)}</td></tr>' for i in items)
    return (f'<tr><td style="padding:4px 32px 6px 32px;font-family:{F};font-size:13px;line-height:18px;color:{title_color};font-weight:bold;letter-spacing:0.4px;text-transform:uppercase;">{e(title)}</td></tr>'
            f'<tr><td style="padding:6px 32px 14px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0">{li}</table></td></tr>')


def proof_block(bg="#F2EBD8", bar=GOLD, label="A business like yours has already done this"):
    return (f'<tr><td style="padding:0 32px 20px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{bg};border-left:4px solid {bar};border-radius:0 8px 8px 0;">'
            f'<tr><td style="padding:14px 18px 4px 18px;font-family:{F};font-size:12px;line-height:16px;color:{GREEN};font-weight:bold;letter-spacing:0.3px;">{label}</td></tr>'
            f'<tr><td style="padding:0 18px 10px 18px;font-family:{F};font-size:16px;line-height:24px;color:{INK};">{{{{Industry_Proof_Line}}}}</td></tr>'
            f'<tr><td style="padding:2px 18px 10px 18px;"><a href="{{{{Proof_Video_Link}}}}" style="display:block;text-decoration:none;"><img src="{{{{Proof_Video_Thumb}}}}" width="500" alt="Play the video: {{{{Proof_Video_Name}}}} shares their story" style="display:block;width:100%;max-width:500px;height:auto;border:0;border-radius:10px;"></a></td></tr>'
            f'<tr><td style="padding:0 18px 14px 18px;font-family:{F};font-size:14px;line-height:20px;"><a href="{{{{Proof_Video_Link}}}}" style="color:{GREEN};font-weight:bold;text-decoration:none;">&#9654; Watch {{{{Proof_Video_Name}}}} share their story</a></td></tr></table></td></tr>')


def promise_block(c, bg=FOREST, fg=CREAM, accent=GOLD):
    return (f'<tr><td style="padding:6px 32px 22px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{bg};border-radius:12px;">'
            f'<tr><td style="padding:18px 22px 4px 22px;font-family:{F};font-size:12px;line-height:16px;color:{accent};font-weight:bold;letter-spacing:0.6px;text-transform:uppercase;">What the {e(c["hours"])} give you</td></tr>'
            f'<tr><td style="padding:2px 22px 20px 22px;font-family:{F};font-size:20px;line-height:28px;color:{fg};font-weight:bold;">{e(c["promise"])}.</td></tr></table></td></tr>')


def signoff(c, color=INK):
    return p(f'Regards,<br>{e(c["team"])}<br><span style="color:#8A6A0E;font-weight:bold;">#NoGyaanOnlyGain</span>', color=color, pad="4px 32px 26px 32px")


def footer(c, line=LINE, color="#6B6B62"):
    return (f'<tr><td style="padding:16px 32px 20px 32px;border-top:1px solid {line};font-family:{F};font-size:12px;line-height:18px;color:{color};">'
            f'{e(c["team"])}, Goregaon East, Mumbai. You are getting this because you asked to hear from us. If you would rather not get these emails, just reply and tell us.</td></tr>')


def shell(c, subject, inner, page_bg, card_bg, radius=14, card_style="", outer_pad="28px 12px"):
    pre = e(c["preheader"])
    return (f'<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<meta name="x-apple-disable-message-reformatting"><title>{e(subject)}</title></head>\n'
            f'<body style="margin:0;padding:0;background:{page_bg};">\n<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{pre}</div>\n'
            f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{page_bg};"><tr><td align="center" style="padding:{outer_pad};">\n'
            f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background:{card_bg};border-radius:{radius}px;overflow:hidden;{card_style}">\n'
            f'{inner}\n</table></td></tr></table></body></html>')


def body_common(c, *, bullets_fn=bullets, proof_fn=proof_block, button_fn=button, details_fn=details_table, promise_fn=promise_block):
    out = [p(c["hello"])]
    out += [p(e(x)) for x in c["paras"]]
    if c["details"]:
        out.append(details_fn())
    if c["cta"]:
        out.append(button_fn(*c["cta"]))
    if c["items"]:
        out.append(bullets_fn(c["list_title"], c["items"]))
    if c["proof"]:
        out.append(proof_fn())
    if c.get("after_cta"):
        out.append(p(e(c["after_cta"]), size=15, color="#3E3E38"))
    out.append(promise_fn(c))
    return out


def d1_frosted(c, subject):
    # Misty grey-green canvas, frosted white card, title row like "New email", soft shadows.
    head = (f'<tr><td style="padding:26px 32px 6px 32px;font-family:{F};font-size:14px;line-height:20px;color:{MUTED};">{e(c["program_name"])}</td></tr>'
            f'<tr><td style="padding:0 32px 18px 32px;font-family:{F};font-size:28px;line-height:34px;color:{INK};font-weight:bold;">{e(c["headline"])}</td></tr>')
    inner = head + "".join(body_common(c, button_fn=lambda l, h: button(l, h, bg=INK, radius=10))) + signoff(c) + footer(c)
    return shell(c, subject, inner, "#DCE3DF", "#F7F8F6", radius=18, card_style="border:1px solid #FFFFFF;box-shadow:0 18px 50px rgba(22,37,28,0.14);", outer_pad="40px 12px")


def d2_clean(c, subject):
    head = (f'<tr><td style="padding:28px 32px 4px 32px;font-family:{F};font-size:13px;line-height:18px;color:{GREEN};font-weight:bold;">{e(c["program_name"])}</td></tr>'
            f'<tr><td style="padding:0 32px 18px 32px;font-family:{F};font-size:24px;line-height:30px;color:{INK};font-weight:bold;">{e(c["headline"])}</td></tr>')
    inner = head + "".join(body_common(c, button_fn=lambda l, h: button(l, h, bg=INK, radius=8),
                                       promise_fn=lambda cc: promise_block(cc, bg="#F2EBD8", fg=INK, accent=GREEN))) + signoff(c) + footer(c, line="#ECECEC")
    return shell(c, subject, inner, "#ECECEC", "#FBFBFA", radius=12, card_style="border:1px solid #E2E2E2;")


def d3_forest(c, subject):
    # The card sits inside a deep green frame; the bottom strip is green with a light button, like the third screenshot.
    head = (f'<tr><td style="padding:26px 32px 4px 32px;font-family:{F};font-size:13px;line-height:18px;color:{GREEN};font-weight:bold;">{e(c["program_name"])}</td></tr>'
            f'<tr><td style="padding:0 32px 18px 32px;font-family:{F};font-size:26px;line-height:32px;color:{INK};font-weight:bold;">{e(c["headline"])}</td></tr>')
    rows = [p(c["hello"])] + [p(e(x)) for x in c["paras"]]
    if c["details"]:
        rows.append(details_table())
    if c["items"]:
        rows.append(bullets(c["list_title"], c["items"]))
    if c["proof"]:
        rows.append(proof_block())
    if c.get("after_cta"):
        rows.append(p(e(c["after_cta"]), size=15, color="#3E3E38"))
    card = (f'<tr><td style="padding:10px 10px 0 10px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{CREAM};border-radius:12px;">'
            f'{head}{"".join(rows)}{signoff(c)}</table></td></tr>')
    strip = (f'<tr><td style="padding:20px 32px 6px 32px;font-family:{F};font-size:20px;line-height:28px;color:{CREAM};font-weight:bold;">{e(c["promise"])}.</td></tr>')
    if c["cta"]:
        strip += button(c["cta"][0], c["cta"][1], bg=CREAM, fg=FOREST, pad="10px 32px 24px 32px", radius=8)
    else:
        strip += p("Reply to this email and we will take it from there.", size=15, color="#CFE1D4", pad="4px 32px 24px 32px")
    foot = (f'<tr><td style="padding:14px 32px 20px 32px;border-top:1px solid #2C4434;font-family:{F};font-size:12px;line-height:18px;color:#A9C2B1;">'
            f'{e(c["team"])}, Goregaon East, Mumbai. You are getting this because you asked to hear from us. If you would rather not get these emails, just reply and tell us.</td></tr>')
    return shell(c, subject, card + strip + foot, "#E9E6DE", FOREST, radius=18)


def d4_inbox(c, subject):
    # Rows like an inbox list: a label pill, a bold line and a quiet note on each row.
    def pill(t, bg, fg):
        return f'<span style="display:inline-block;padding:3px 10px;border:1px solid {fg};border-radius:12px;background:{bg};color:{fg};font-family:{F};font-size:12px;line-height:16px;font-weight:bold;">{e(t)}</span>'
    def rows_fn(title, items):
        tags = ["Clarity", "Time", "Team", "Plan", "Growth"]
        rr = "".join(f'<tr><td style="padding:12px 14px;border-bottom:1px solid #EEE9DC;width:96px;" valign="top">{pill(tags[i % len(tags)], "#EEF5F0", GREEN)}</td>'
                     f'<td style="padding:12px 14px 12px 0;border-bottom:1px solid #EEE9DC;font-family:{F};font-size:15px;line-height:22px;color:{INK};">{e(it)}</td></tr>' for i, it in enumerate(items))
        return (f'<tr><td style="padding:0 32px 8px 32px;font-family:{F};font-size:15px;line-height:20px;color:{INK};font-weight:bold;">&#9993;&nbsp; {e(title)} <span style="color:#9A9A90;font-weight:normal;">{len(items)}</span></td></tr>'
                f'<tr><td style="padding:0 32px 18px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FFFFFF;border:1px solid #EEE9DC;border-radius:10px;">{rr}</table></td></tr>')
    top = (f'<tr><td style="padding:22px 32px 14px 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FFFFFF;border:1px solid #E6E2D6;border-radius:10px;">'
           f'<tr><td style="padding:11px 14px;font-family:{F};font-size:14px;line-height:20px;color:#9A9A90;">{e(c["program_name"])} &middot; for {{{{first_name|you}}}}</td>'
           f'<td align="right" style="padding:8px 10px;">{pill(c["hours"], "#FBF3DA", "#8A6A0E")}</td></tr></table></td></tr>'
           f'<tr><td style="padding:2px 32px 16px 32px;font-family:{F};font-size:24px;line-height:30px;color:{INK};font-weight:bold;">{e(c["headline"])}</td></tr>')
    inner = top + "".join(body_common(c, bullets_fn=rows_fn, button_fn=lambda l, h: button(l, h, bg=INK, radius=8))) + signoff(c) + footer(c)
    return shell(c, subject, inner, "#EDEDEA", "#F7F7F4", radius=14, card_style="border:1px solid #E2E2DC;")


def d5_recap(c, subject):
    # A mint banner with a big headline on the left and three number tiles on the right, like the recap email
    # in the Gmail screenshot. Tiles stack under the headline on a phone.
    tiles = "".join(f'<tr><td style="padding:0 0 8px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FFFFFF;border-radius:10px;">'
                    f'<tr><td style="padding:10px 14px;font-family:{F};font-size:18px;line-height:22px;color:{INK};font-weight:bold;">{e(a)}<br><span style="font-size:12px;line-height:16px;color:{MUTED};font-weight:normal;">{e(b)}</span></td></tr></table></td></tr>' for a, b in c["stats"])
    banner = (f'<tr><td style="padding:0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{MINT};">'
              f'<tr><td style="padding:18px 24px 0 24px;font-family:{F};font-size:13px;line-height:18px;color:{GREEN};font-weight:bold;" colspan="2">{e(c["program_name"])}</td></tr>'
              f'<tr><td valign="middle" style="padding:10px 12px 22px 24px;font-family:{F};font-size:26px;line-height:32px;color:{INK};font-weight:bold;">{e(c["headline"])}</td>'
              f'<td valign="middle" width="170" style="padding:10px 24px 14px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">{tiles}</table></td></tr>'
              f'<tr><td colspan="2" style="background:{GREEN};height:6px;line-height:6px;font-size:0;">&nbsp;</td></tr></table></td></tr>'
              f'<tr><td style="height:22px;line-height:22px;font-size:0;">&nbsp;</td></tr>')
    inner = banner + "".join(body_common(c)) + signoff(c) + footer(c)
    return shell(c, subject, inner, "#EEF1EC", "#FFFFFF", radius=16, card_style="border:1px solid #E1E6DF;")


RENDER = {1: d1_frosted, 2: d2_clean, 3: d3_forest, 4: d4_inbox, 5: d5_recap}


def text_version(c):
    out = [c["hello"], ""] + [x + "\n" for x in c["paras"]]
    if c["details"]:
        out += ["Date: {{Date}}", "Time: {{Time}}", "Meeting ID: {{Meeting_ID}}", "Passcode: {{Passcode}}", ""]
    if c["cta"]:
        out += [f'{c["cta"][0]}: {c["cta"][1]}', ""]
    if c["items"]:
        out += [c["list_title"] + ":"] + ["- " + i for i in c["items"]] + [""]
    if c["proof"]:
        out += ["A business like yours has already done this:", "{{Industry_Proof_Line}}", ""]
    if c.get("after_cta"):
        out += [c["after_cta"], ""]
    out += [f'What the {c["hours"]} give you: {c["promise"]}.', "", "Regards,", c["team"], "#NoGyaanOnlyGain"]
    return "\n".join(out)
