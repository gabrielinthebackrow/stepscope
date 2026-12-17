"""Key steps of the 38 programs + the PT step aligned to each (same alignment as verify/diff.py).
uv run --no-project --python 3.13 python verify/shotscript/plan.py  -> verify/shotscript/plan.json"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); V = os.path.dirname(HERE)
sys.path.insert(0, V); sys.path.insert(0, os.path.join(V, "ref"))
import diff
from normalize import from_pt, from_stepscope

plan = {}
for i in range(4):
    d = json.load(open(f"{V}/out/classified-{i}.json"))
    for p in (d if isinstance(d, list) else d["programs"]):
        n = p["program"]
        classes = sorted({it["class"] for it in p["items"]})
        raw = json.load(open(f"{V}/out/raw/{n}.pt.json"))
        ss = from_stepscope(f"{V}/traces/{n}.json", stdout="before")
        pt = from_pt(raw)
        m = dict(diff.align(ss, pt))
        steps = []
        for k in p["key_steps"]:
            s = k["step"]
            steps.append(dict(step=s, why=k["why"], pt_step=m.get(s)))
        plan[n] = dict(classes=classes, steps_total=len(ss), pt_total=len(pt), want_pt=bool({"a", "b"} & set(classes)),
                       pt_event_line=[(s["event"], s["line"], len(s["stack"])) for s in pt], steps=steps)
json.dump(plan, open(f"{HERE}/plan.json", "w"), indent=1)
print(len(plan), sum(len(p["steps"]) for p in plan.values()),
      sum(1 for p in plan.values() if p["want_pt"]),
      sum(1 for p in plan.values() if p["want_pt"] for s in p["steps"] if s["pt_step"] is not None),
      sum(1 for p in plan.values() if p["want_pt"] for s in p["steps"] if s["pt_step"] is None))
for n, p in plan.items():
    if p["want_pt"]:
        un = [s["step"] for s in p["steps"] if s["pt_step"] is None]
        if un: print(n, "no PT step for", un)
