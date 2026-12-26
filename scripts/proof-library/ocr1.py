import sys, json
from rapidocr_onnxruntime import RapidOCR
eng = RapidOCR()
for f in sys.argv[1:]:
    res, _ = eng(f)
    print(json.dumps({"f": f, "lines": [r[1] for r in (res or [])]}))
