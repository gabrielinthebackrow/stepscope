import json, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "ref"))
from normalize import from_oracle, from_pt, from_stepscope
V = os.path.join(os.path.dirname(__file__), "..", "..")
name = sys.argv[1]
steps = [int(s) for s in sys.argv[2].split(",")] if len(sys.argv) > 2 and sys.argv[2] else None
src = sys.argv[3] if len(sys.argv) > 3 else "both"
ss = from_stepscope(os.path.join(V, "traces", name + ".json"))
orc = from_oracle(json.load(open(os.path.join(V, "out", "raw", name + ".oracle.json"))))
def show(tag, s):
    print(f"  [{tag}] {s['event']} L{s['line']} ret={s.get('ret')} exc={s.get('exc')} out={s.get('stdout')!r}")
    for f in s["stack"]:
        print("     ", f["name"], json.dumps(f["vars"]))
    for k, o in s["heap"].items():
        print("       #", k, json.dumps(o)[:220])
for i in (steps if steps is not None else range(len(ss))):
    print(f"== step {i}")
    if src in ("both", "ss") and i < len(ss): show("ss", ss[i])
    if src in ("both", "orc") and i < len(orc): show("or", orc[i])
