"""Sanity check of the pipeline on feedback/trappole.py: a module comprehension must not lose the globals.

    uv run --no-project --python 3.13 python verify/ref/sanity_trappole.py [program.py [stepscope-trace.json]] [--table]

Runs oracle.py and pt_trace.py on the program, normalizes both and the Stepscope trace (the trace is the
fixture of scripts/gen_fixtures.py), aligns the steps one to one (PT has no module call step) and reports,
for each source, the steps where a global of the program (a name the oracle's module frame has at its last
step) is missing from the module frame although the oracle has it at that step, and the steps where the heap
has fewer objects than the oracle's; then how many functions carry defaults and closure cells. --table prints the module variables and heap size of every step.
"""
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from normalize import from_oracle, from_pt, from_stepscope  # noqa: E402

FEEDBACK = "/root/.cache/stepscope-work/feedback"


def run(script, prog, out):
    subprocess.run([sys.executable, os.path.join(HERE, script), prog, out], check=True, stdout=subprocess.DEVNULL)


def main():
    args = [a for a in sys.argv[1:] if a != "--table"]
    prog = args[0] if args else FEEDBACK + "/trappole.py"
    trace = args[1] if len(args) > 1 else FEEDBACK + "/trappole.json"
    with tempfile.TemporaryDirectory() as tmp:
        run("oracle.py", prog, tmp + "/oracle.json")
        run("pt_trace.py", prog, tmp + "/pt.json")
        with open(tmp + "/oracle.json") as f:
            oracle = from_oracle(json.load(f))
        with open(tmp + "/pt.json") as f:
            pt = from_pt(json.load(f))
    stepscope = from_stepscope(trace)
    if "--table" in sys.argv:
        for name, steps in (("oracle", oracle), ("pt", pt), ("stepscope", stepscope)):
            print("\n== %s: %d steps" % (name, len(steps)))
            for i, s in enumerate(steps):
                print("%3d %-9s line %-3d %-22s heap=%-2d module: %s" % (
                    i, s["event"], s["line"], "/".join(f["name"] for f in s["stack"]), len(s["heap"]),
                    ",".join(s["stack"][0]["vars"])))
    globals_ = set(oracle[-1]["stack"][0]["vars"])
    print("globals of the program (oracle, last step): %s" % ", ".join(sorted(globals_)))
    for name, steps in (("pt", pt), ("stepscope", stepscope)):
        # PT has no step for the call of the module
        ref = [s for s in oracle if not (name == "pt" and s["event"] == "call" and len(s["stack"]) == 1)]
        assert len(ref) == len(steps), (name, len(ref), len(steps))
        lost, fewer = [], []
        for i, (a, b) in enumerate(zip(ref, steps)):
            gone = [v for v in a["stack"][0]["vars"] if v in globals_ and v not in b["stack"][0]["vars"]]
            if gone:
                lost.append((i, b["line"], b["event"], gone))
            if len(b["heap"]) < len(a["heap"]):
                fewer.append((i, b["line"], len(b["heap"]), len(a["heap"])))
        print("\n%s: %d steps, module frame misses a global at %d, heap smaller than the oracle's at %d"
              % (name, len(steps), len(lost), len(fewer)))
        for i, line, event, gone in lost[:8]:
            print("   step %2d line %-2d %-6s misses %s" % (i, line, event, ", ".join(gone)))
        if len(lost) > 8:
            print("   ... %d more, steps %s" % (len(lost) - 8, [x[0] for x in lost]))
        for i, line, n, m in fewer[:4]:
            print("   step %2d line %-2d heap has %d objects, oracle %d" % (i, line, n, m))

    print("\nfunctions at the last step (name, params, defaults, cells):")
    for name, steps in (("oracle", oracle), ("pt", pt), ("stepscope", stepscope)):
        fns = [o["extra"] for o in steps[-1]["heap"].values() if o["type"] == "function"]
        print("  %-9s %d with defaults, %d with cells (of %d)" % (
            name, sum(bool(e["defaults"]) for e in fns), sum(bool(e["cells"]) for e in fns), len(fns)))


main()
