import json, re, os, sys, hashlib
from PIL import Image
sys.path.insert(0, "/tmp/proofwork")
from niches import N, CAT_VIDEOS, CAT_PEOPLE
OUT = "/home/claude/altus-crm/public/proof"
for d in ("google", "google/t", "linkedin", "linkedin/t"): os.makedirs(f"{OUT}/{d}", exist_ok=True)
GENERIC_IN_PRAISE = {"Coaching, Wellness & Fitness","Consulting & Advisory","Education & Training","Marketing, Media & Creative","IT, Software & Tech Services","Travel, Events & Hospitality"}
def pats(words):
    out=[]
    for w in [x.strip().lower() for x in words.split(",") if x.strip()]:
        out.append(re.compile(r"\b"+re.escape(w)+(r"\b" if len(w)<=3 else ""), re.I))
    return out
NP = [(v, pats(w)) for v,w,_,_ in N]
def tag(text, strict):
    t = text or ""
    found=[]
    for v,ps in NP:
        if strict and v in GENERIC_IN_PRAISE: continue
        if any(p.search(t) for p in ps): found.append(v)
    return found
def slug(s): return re.sub(r"[^a-z0-9]+","-",s.lower()).strip("-")[:60]
def person_from(fname):
    n=os.path.splitext(os.path.basename(fname))[0]
    n=re.sub(r"^copy of\s+","",n,flags=re.I); n=re.sub(r"^\d+\.?\s*","",n); n=re.sub(r"\s*-\s*linkedin template.*$","",n,flags=re.I)
    n=n.strip(" .-_")
    return " ".join(w if (w.isupper() and len(w)<=3) else w.capitalize() if (w.isupper() or w.islower()) else w for w in n.split())
video_people = {vn.lower(): v for v,_,vn,_ in N}
rows=[]; seen=set()
for line in open("/tmp/proofwork/ocr_clean.jsonl"):
    j=json.loads(line); f=j["f"]; L=j["lines"]
    if "/thumbs/" in f: continue
    person=person_from(f)
    if "google review" in f:
        # review text: after the "N reviews"/"N review" line that follows the reviewer, before "Like"
        try:
            k=max(i for i,x in enumerate(L) if re.search(r"\b(ago|ayearago|years?ago|monthsago)\b", x.replace(" ",""), re.I) or re.search(r"ago$", x.replace(" ",""), re.I))
        except ValueError:
            k=next((i for i,x in enumerate(L) if re.search(r"\d+\s*reviews?$",x) and i>6), 6)
        body=" ".join(x for x in L[k+1:] if x.strip().lower() not in ("like","share")).strip()
        body=re.sub(r"\s+"," ",body)
        key=("g", re.sub(r"\W+","",body.lower())[:160] or person.lower())
        if key in seen: continue
        seen.add(key)
        stars = 5
        src=f; base=f"{slug(person)}-{hashlib.md5(body.encode()).hexdigest()[:6]}"
        im=Image.open(src).convert("RGB")
        im.quantize(64).save(f"{OUT}/google/{base}.png", optimize=True)
        t=im.copy(); t.thumbnail((460,460)); t.save(f"{OUT}/google/t/{base}.jpg","JPEG",quality=78,optimize=True,progressive=True)
        inds=tag(body, True)
        if person.lower() in video_people: inds=list(dict.fromkeys(inds+[video_people[person.lower()]]))
        q=min(100, 30+len(body)//6)
        rows.append(dict(kind="google_review", person=person, headline=None, body=body, rating=stars, image_path=f"/proof/google/{base}.png", thumb_path=f"/proof/google/t/{base}.jpg", industries=inds, quality=q, source_file="google/"+os.path.basename(f)))
    else:
        # LinkedIn template: name, then title / company lines under it, then the LinkedIn post
        try: i=L.index(next(x for x in L if x.strip().lower()==person.lower() or x.strip().lower().startswith(person.lower().split()[0])))
        except StopIteration: i=1
        head=[x for x in L[i+1:i+4] if x and "manan" not in x.lower() and "gain" not in x.lower()][:2]
        try: m=max(k for k,x in enumerate(L) if "members" in x.lower() or "manan's client" in x.lower() or "was manan" in x.lower())
        except ValueError: m=12
        body=re.sub(r"\s+"," "," ".join(L[m+1:])).strip()
        headline=re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=,)(?=\S)", " ", ", ".join(head))
        body=re.sub(r"^On\s+","",body)
        key=("l", person.lower())
        if key in seen: continue
        seen.add(key)
        base=slug(person)
        im=Image.open(f).convert("RGB")
        im.save(f"{OUT}/linkedin/{base}.jpg","JPEG",quality=80,optimize=True,progressive=True)
        t=im.copy(); t.thumbnail((460,460)); t.save(f"{OUT}/linkedin/t/{base}.jpg","JPEG",quality=78,optimize=True,progressive=True)
        inds=tag(headline, False) or tag(body, True)
        CATS={"msme":"MSME","manufactur":"Manufacturer","b2b trad":"B2B Trader","service provider":"Service Provider","professional":"Professional","corporate":"Corporate","start up":"Start Up","startup":"Start Up","retail":"Retailer","agency":"Agency Business","solopreneur":"Solopreneur","freelanc":"Freelancer"}
        for k,v in CATS.items():
            if k in headline.lower() and v not in inds: inds.append(v)
        if person.lower() in video_people: inds=list(dict.fromkeys(inds+[video_people[person.lower()]]))
        q=min(100, 55+len(body)//10)
        rows.append(dict(kind="linkedin_review", person=person, headline=headline or None, body=body, rating=None, image_path=f"/proof/linkedin/{base}.jpg", thumb_path=f"/proof/linkedin/t/{base}.jpg", industries=inds, quality=q, source_file="linkedin/"+os.path.basename(f)))
# videos: one per distinct link, carrying every niche that uses it
vids={}
for v,_,vn,vl in N: vids.setdefault(vl, {"person":vn,"inds":[]})["inds"].append(v)
for cat,vl in CAT_VIDEOS.items(): vids.setdefault(vl, {"person":CAT_PEOPLE[vl],"inds":[]})["inds"].append(cat)
for vl,d in vids.items():
    rows.append(dict(kind="video", person=d["person"], headline=", ".join(d["inds"]), body=None, rating=None, image_path=None, thumb_path=None, video_link=vl, industries=d["inds"], quality=80, source_file="video/"+vl.split("/")[-1].split("=")[-1]))
json.dump(rows, open("/tmp/proofwork/assets.json","w"), indent=1)
from collections import Counter
print(Counter(r["kind"] for r in rows)); print("tagged", Counter(r["kind"] for r in rows if r["industries"]))
