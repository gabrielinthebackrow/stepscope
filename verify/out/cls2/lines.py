import json, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "ref"))
from normalize import from_stepscope
V = os.path.join(os.path.dirname(__file__), "..", "..")
for name in sys.argv[1:]:
    ss = from_stepscope(os.path.join(V, "traces", name + ".json"))
    print("==", name, len(ss))
    print("  ", " ".join(f"{i}:{s['event'][0]}{s['line']}/{len(s['stack'])}" + (f"!{s['exc']}" if s.get('exc') else "") for i, s in enumerate(ss)))
