import json, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
from content import PROGRAMS, STAGES, STAGE_LABEL, email_copy, whatsapp
from render import DESIGNS, RENDER, text_version

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
emails, was, copies = [], [], []
for prog in PROGRAMS:
    for stage in STAGES:
        c = email_copy(prog, stage)
        for v in range(1, 6):
            subject = c["subjects"][v - 1]
            html = RENDER[v](c, subject)
            text = text_version(c)
            tags = sorted(set(re.findall(r"\{\{([A-Za-z_]+)(?:\|[^}]*)?\}\}", html + subject + text)))
            emails.append(dict(channel="email", program=prog, stage=stage, stage_label=STAGE_LABEL[stage], variant=v,
                               design=DESIGNS[v][0], design_note=DESIGNS[v][1],
                               name=f"{prog} · {STAGE_LABEL[stage]} · {DESIGNS[v][0]}", subject=subject,
                               preheader=c["preheader"], html=None, text_body=None, merge_tags=tags, copy_key=f"{prog}:{stage}", _html=html))
        copies.append((f"{prog}:{stage}", prog, stage, {k: v for k, v in c.items() if k != "subjects"}))
    base = "https://productivityshastra.com/" if prog == "PSO" else "https://businessscaleupshastra.com/"
    for w in whatsapp(prog):
        body = w["body"]
        assert len(body) <= 1024, (w["name"], len(body))
        assert len(w["footer"] or "") <= 60, w["name"]
        assert not w["header_text"] or len(w["header_text"]) <= 60, w["name"]
        nums = [int(x) for x in re.findall(r"\{\{(\d+)\}\}", body)]
        assert nums == sorted(set(nums)) and nums == list(range(1, len(nums) + 1)), (w["name"], nums)
        assert len(w["examples"]) == len(nums), w["name"]
        assert not body.strip().startswith("{{") and not body.strip().endswith("}}"), w["name"]
        assert re.fullmatch(r"[a-z0-9_]{1,512}", w["name"]), w["name"]
        for b in w["buttons"]:
            assert len(b["text"]) <= 25, (w["name"], b["text"])
        was.append(dict(channel="whatsapp", program=prog, stage=w["stage"], stage_label=STAGE_LABEL[w["stage"]], variant=w["variant"],
                        design=w["category"].title(), design_note=None, name=w["name"], subject=None, preheader=None, html=None,
                        text_body=body, wa_category=w["category"], wa_language=w["language"], wa_header_type=w["header_type"],
                        wa_header_text=w["header_text"], wa_body=body, wa_footer=w["footer"], wa_buttons=w["buttons"], wa_examples=w["examples"],
                        merge_tags=[f"{{{{{i}}}}}" for i in nums]))
niches = json.load(open(os.path.join(os.path.dirname(__file__), "niches.json")))

def q(v):
    if v is None:
        return "null"
    if isinstance(v, (list, dict)):
        return "'" + json.dumps(v, ensure_ascii=False).replace("'", "''") + "'::jsonb"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"

def arr(v):
    return "array[" + ",".join(q(x) for x in v) + "]::text[]" if v else "'{}'::text[]"

cols = ["copy_key", "channel", "program", "stage", "stage_label", "variant", "design", "design_note", "name", "subject", "preheader", "html", "text_body",
        "wa_category", "wa_language", "wa_header_type", "wa_header_text", "wa_body", "wa_footer", "wa_buttons", "wa_examples"]
chunks = []
for r in emails + was:
    vals = ",".join(q(r.get(k)) for k in cols) + "," + arr(r["merge_tags"])
    chunks.append(f"({vals})")
seed_c = ("insert into marketing.template_copy (copy_key, program, stage, content) values\n" +
          ",\n".join(f"({q(k)},{q(pg)},{q(st)},{q(ct)})" for k, pg, st, ct in copies) + "\non conflict (copy_key) do nothing;\n")
open(os.path.join(OUT, "seed_copy.sql"), "w").write(seed_c)
seed_t = ("insert into marketing.template_library (" + ",".join(cols) + ",merge_tags) values\n" + ",\n".join(chunks) +
          "\non conflict (channel, name) do nothing;\n")
ncols = ["lookup_by", "value", "usual_category", "match_words", "pso_line", "pso_link", "pso_proof_id", "bss_line", "bss_link", "bss_proof_id", "video_name", "video_link", "video_thumb", "video_proof_id"]
seed_n = ("insert into marketing.template_niche_proof (" + ",".join(ncols) + ",position) values\n" +
          ",\n".join("(" + ",".join(q(n.get(k)) for k in ncols) + f",{i})" for i, n in enumerate(niches)) + "\non conflict (lookup_by, value) do nothing;\n")
open(os.path.join(OUT, "seed_templates.sql"), "w").write(seed_t)
open(os.path.join(OUT, "seed_niches.sql"), "w").write(seed_n)
json.dump(dict(emails=len(emails), whatsapp=len(was), niches=len(niches)), sys.stdout)
# Gallery for a quick look
os.makedirs(os.path.join(OUT, "html"), exist_ok=True)
for r in emails:
    fn = f'{r["program"].lower()}-{r["stage"]}-{r["variant"]}-{r["design"].lower().replace(" ", "-")}.html'
    open(os.path.join(OUT, "html", fn), "w").write(r["_html"])
json.dump(dict(copies=copies, emails=[{k: v for k, v in e.items() if k != "_html"} for e in emails], whatsapp=was), open(os.path.join(OUT, "templates.json"), "w"), ensure_ascii=False)
