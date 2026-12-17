import json, importlib.util, os
here = os.path.dirname(os.path.abspath(__file__))
progs = {}
for f in ["p01.py", "p05_13.py", "p17_21.py", "p25_37.py"]:
    spec = importlib.util.spec_from_file_location(f[:-3], os.path.join(here, f)); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    progs.update(m.P)
order = ["01_trappole_gabriele", "05_default_none", "09_lambda_funzione_ciclo", "13_comprehension_annidata", "17_yield_from",
         "21_property", "25_tuple_mutabili", "29_eccezioni_custom_from", "33_is_vs_uguale", "37_ordinamento_key"]
assert set(order) == set(progs), set(order) ^ set(progs)
idx = json.load(open("/root/.cache/stepscope-work/verify/shots/index.json"))["programs"]
for p in order:
    want = [s["step"] for s in idx[p]]; got = [s["step"] for s in progs[p]["shots"]]
    assert want == got, (p, want, got)
    for s in progs[p]["shots"]:
        assert s["new_problems"] is not None and all(n["severity"] in (1, 2, 3) for n in s["new_problems"])
sev = {1: 0, 2: 0, 3: 0}
for p in order:
    for s in progs[p]["shots"]:
        for n in s["new_problems"]: sev[n["severity"]] += 1
out = {
 "note": "Visual review of Stepscope shots (st-step<k>.png, the -full window when needed) next to Python Tutor (pt-step<k>.png), checked against the oracle states in verify/out/raw/*.oracle.json (via out/cls2/show.py). step = 0-based Stepscope step. image paths are relative to /root/.cache/stepscope-work/verify/shots/. severity: 1 wrong state, 2 missing information that hides the point of the program, 3 confusing presentation. new_problems lists per shot what the step diff could not see or what the picture adds; a problem recurring on later shots of the same program is usually listed once.",
 "main_findings": [
  "S1 PEP 709 bug confirmed on screen in 01 (steps 13, 17, 22-45), 09 (32-43), 13 (3-11, 13-20, 22-29): the 'Global frame' holds only the comprehension variables and the heap is empty (13#3: riga points to a floating row, matrice gone).",
  "S1 consequence, now seen on screen (classified-0 predicted it): at the first step after a module comprehension every object that 'comes back' flashes amber as changed (01 steps 16, 20, 46; 09 step 44; 13 steps 12, 30). Unchanged objects are marked as changed.",
  "S2 defaults are missing everywhere: aggiungi target=[] (01), ora x=5/lista=None (05), lambda i=i (01, 09 crea2). In 05 the frozen 5 explains [5] with valore=99, and it is never drawn.",
  "S2 closures: cells are not drawn. In a frame, a free variable looks exactly like a parameter (01 step 34 i=2 vs step 22 i=0; 09 step 15 vs step 32). No frame -> function link shows which of several identical lambda cards is running.",
  "S2 new: exceptions have no representation in the visualizer. A raise/propagation step looks like a normal line step; the only cues are an editor squiggle (hover text) and a red tick on the timeline (21#28/30, 25#4, 29#12/19). The exception in flight (29#19, with its __cause__) disappears from the picture.",
  "S2 new, blind spot of the oracle as well: __init__ (and every dunder) is hidden in class bodies and class cards (21, 29; PT shows __init__); exception instances show only __dict__, so args/message ('manca b') and __cause__ are invisible (29#17 changes nothing on screen).",
  "S2 new: yield events are labelled 'Returns' like a real return (17 steps 8, 9, 13, 14, 20, 23, 25), so in the yield-from program the yield/return difference (the trap) cannot be seen.",
  "S3 high impact: orthogonal routes can share a row with another arrow's entry point. In 29 steps 23-25 the err/causa line runs straight into the arrowhead of the leggi function card before turning down, and reads as 'causa -> leggi'. Arrows also cross unrelated cards (13#30: trasposta cells over the piatta card) and run in near-coincident parallel tracks (21#35, 29#24).",
  "S3 layout: columns are reserved for objects that do not exist yet, so the pane zooms out to 62-71% with only 3-7 cards (13#2 at 62%, 09#7 at 71% with one lambda far right). Card order follows creation, not list order (37#28: the sort result is drawn with crossing arrows).",
  "S3 smaller: step 0 highlights line 1 even when it is a comment (all 10 programs); 'Returns None' on the module frame; class-body return '<cell>' (29#5); getter and setter frames are both titled 'gradi' (21); comprehension variables sit in 'Global frame' with no cue, in fast-locals order (13#22: j before the outer i); the viz quotes strings with \"x\" while the console shows 'x'; long reprs wrap inside a word (25#6); list.sort() empties the list during the sort (true, 37#19) with no explanation.",
  "Correct and clear in the shots: aliasing (05 d1/d3, 33 a/c, 01 r1/r2), mutation flashes (25#4, 37#3), return values, generator delegation result r='fine' (17#19), the free variable i=2 inside fs[0]() (09#15, which PT does not show).",
  "Metadata: shots/index.json labels 05 step 18 as line 12 'd2 = ora()', but the shot and the trace are at line 13."
 ],
 "severity_counts_new_problems": sev,
 "programs": {p: progs[p] for p in order},
}
json.dump(out, open("/root/.cache/stepscope-work/verify/wt/verify/out/visual-0.json", "w"), indent=1, ensure_ascii=False)
print(sev, sum(len(progs[p]["shots"]) for p in order))
