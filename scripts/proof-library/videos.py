# Adds every YouTube testimonial (proof-library/youtube.tsv: kind, video id, title) to the proof assets, with
# the person's role, company and industry from proof-library/video.tsv, so each lead gets a video from their niche.
import csv, json, re, sys
sys.path.insert(0, "/home/claude/altus-crm/scripts/proof-library")
from niches import N, CAT_VIDEOS, CAT_PEOPLE
SRC = "/mnt/project-files/proof-library"
seed_path = "/home/claude/altus-crm/app/lib/proof/assets-seed.json"
seed = json.load(open(seed_path))
assets = [a for a in seed["assets"] if a["kind"] != "video"]

def pats(words):
    return [re.compile(r"\b" + re.escape(w) + (r"\b" if len(w) <= 3 else ""), re.I) for w in [x.strip().lower() for x in words.split(",") if x.strip()]]
NP = [(v, pats(w)) for v, w, _, _ in N]
def tag(t): return [v for v, ps in NP if any(p.search(t or "") for p in ps)]
CATS = {"manufactur": "Manufacturer", "professional": "Professional", "service": "Service Provider", "trader": "B2B Trader", "trading": "B2B Trader",
        "retail": "Retailer", "corporate": "Corporate", "msme": "MSME", "start": "Start Up", "agency": "Agency Business", "solopreneur": "Solopreneur", "freelanc": "Freelancer"}
key = lambda s: re.sub(r"[^a-z]", "", (s or "").lower())

people = {}
for r in csv.reader(open(f"{SRC}/video.tsv"), delimiter="\t"):
    if len(r) < 6: continue
    name, role, company, business, category, topics = [x.strip() for x in r[:6]]
    people[key(name)] = dict(name=name, role=role, company=company, business=business, category=category, topics=topics)
def find(name):
    k = key(name)
    if k in people: return people[k]
    toks = [t for t in re.split(r"\s+", name.lower()) if len(t) > 2]
    for pk, p in people.items():
        pt = [t for t in re.split(r"\s+", p["name"].lower()) if len(t) > 2]
        if toks and pt and toks[0][:4] == pt[0][:4] and toks[-1][:4] == pt[-1][:4]: return p
    return None

SKIP = re.compile(r"^lv \d|ends in \d+ days|^productivity shastra orientation|diwali rush|#shorts", re.I)
niche_by_link = {}
for v, _, vn, vl in N: niche_by_link.setdefault(vl.split("=")[-1].split("/")[-1], []).append(v)
for cat, vl in CAT_VIDEOS.items(): niche_by_link.setdefault(vl.split("=")[-1], []).append(cat)

videos, seen = [], set()
for r in csv.reader(open(f"{SRC}/youtube.tsv"), delimiter="\t"):
    if len(r) < 3: continue
    kind, vid, title = r[0].strip(), r[1].strip(), r[2].strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid) or vid in seen or SKIP.search(title): continue
    seen.add(vid)
    long_ = bool(re.search(r"long", title, re.I)); conclave = bool(re.search(r"conclave", title, re.I))
    n = re.sub(r"(?i)how productivity shastra( helped( in| the)?)?", "", title)
    n = n.split("|")[-1] if "|" in n else n
    n = re.sub(r"(?i)\(?\s*(long|short)\s+v[ie]d(e)?o\s+te[a-z]*\s*\d*\)?", "", n)
    n = re.sub(r"(?i)\b(testimonia\w*|video|ps|conclave( interview)?|interview)\b", "", n)
    n = n.split("/")[-1] if "/" in n and n.split("/")[-1].strip() else n.split("/")[0]
    n = re.sub(r"(?i)^(owner|director|partner|co-founders|head of department|marketing i|jewellery manufacture|the orthopaedic surgeon & director|proprietor)\s*", "", n.strip())
    n = re.sub(r"^(CA|Dr|Mr)\.?\s+", "", n.strip(" -|/").strip())
    n = re.sub(r"\s+", " ", n).strip(" -|/")
    if not n or len(n) < 3: continue
    name = " ".join(w if any(c.isupper() for c in w[1:]) else w.capitalize() for w in n.split())
    p = find(name)
    text = " ".join([p["company"], p["business"], p["category"]]) if p else ""
    inds = list(dict.fromkeys(tag(text) + niche_by_link.get(vid, [])))
    if p:
        for k2, v2 in CATS.items():
            if k2 in p["category"].lower() and v2 not in inds: inds.append(v2)
    head = ", ".join(x for x in [p["role"] if p else "", p["company"] if p else ""] if x)
    label = "Conclave interview" if conclave else ("Long video" if long_ else "Short video")
    videos.append(dict(kind="video", person=p["name"] if p else name, headline=" · ".join(x for x in [head, label] if x),
        body=(f"{p['business']}. Talks about: {p['topics']}." if p and (p['business'] or p['topics']) else None), rating=None,
        image_path=None, thumb_path=None, video_link=f"https://www.youtube.com/watch?v={vid}", industries=inds,
        quality=(90 if vid in niche_by_link else 82 if long_ else 74 if not conclave else 60), source_file=f"video/{vid}"))

all_assets = assets + videos
for i, a in enumerate(all_assets): a["position"] = i
import hashlib
s = json.dumps(all_assets, ensure_ascii=False, separators=(",", ":"))
seed = {"version": hashlib.sha256(s.encode()).hexdigest()[:12], "assets": all_assets}
json.dump(seed, open(seed_path, "w"), ensure_ascii=False, separators=(",", ":"))
from collections import Counter
print(len(videos), "videos;", sum(1 for v in videos if v["industries"]), "tagged;", sum(1 for v in videos if v["headline"] and "," in v["headline"]), "with company")
for v in videos[:6] + videos[-6:]: print(v["person"], "|", v["headline"], "|", v["industries"])
