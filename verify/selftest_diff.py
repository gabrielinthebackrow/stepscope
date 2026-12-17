"""Mutation test of the comparison engine of diff.py: a state compared with a mutated copy of itself must report
exactly the injected difference (and a state with itself, even with different ids, none).

    uv run --no-project --python 3.13 python verify/selftest_diff.py
"""
import copy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "ref"))
import diff  # noqa: E402
from normalize import from_oracle, from_stepscope  # noqa: E402


def load(name):
    with open(os.path.join(HERE, "out", "raw", name + ".oracle.json")) as f:
        return from_oracle(json.load(f))


def run(a, b):
    return [(k, w) for k, loc, w, x, y in diff.Cmp(a, b).run()]


def last_with(steps, pred):
    return next(s for s in reversed(steps) if pred(s))


def main():
    fails = []

    def expect(label, got, want):
        ok = sorted(got) == sorted(want)
        print("%-44s %s %s" % (label, "ok  " if ok else "FAIL", "" if ok else "got %s want %s" % (got, want)))
        if not ok:
            fails.append(label)

    grid = load("24_lista_per_n")
    s = last_with(grid, lambda s: "griglia" in s["stack"][0]["vars"])
    expect("identical", run(s, copy.deepcopy(s)), [])
    # same graph, other ids (reverse numbering) must be isomorphic
    raw = copy.deepcopy(s)
    n = len(raw["heap"])
    remap = {str(i): str(n + 1 - i) for i in range(1, n + 1)}

    def rm(v):
        return {"r": int(remap[str(v["r"])])} if "r" in v else v

    for fr in raw["stack"]:
        fr["vars"] = {k: rm(v) for k, v in fr["vars"].items()}
    heap = {}
    for k, o in raw["heap"].items():
        o = copy.deepcopy(o)
        if "items" in o:
            o["items"] = [rm(v) for v in o["items"]]
        heap[remap[k]] = o
    raw["heap"] = heap
    expect("isomorphic, renumbered ids", run(s, raw), [])

    # unshare the three rows of [[0]*3]*3 (the trap): Stepscope-like state with three distinct rows
    g = copy.deepcopy(s)
    outer = g["heap"][str(g["stack"][0]["vars"]["griglia"]["r"])]
    rows = [v["r"] for v in outer["items"]]
    assert len(set(rows)) == 1, rows
    nid = max(int(k) for k in g["heap"])
    for i in (1, 2):
        nid += 1
        g["heap"][str(nid)] = copy.deepcopy(g["heap"][str(rows[0])])
        outer["items"][i] = {"r": nid}
    expect("alias split (3 rows -> 3 lists)", [x for x in run(g, s)], [("graph", "alias"), ("graph", "alias")])
    expect("alias merge (reverse direction)", [x for x in run(s, g)], [("graph", "alias"), ("graph", "alias")])

    m = copy.deepcopy(s)
    m["heap"][str(rows[0])]["items"][1] = {"p": "7"}
    expect("primitive changed in a shared list", run(m, s), [("content", "value")])
    m = copy.deepcopy(s)
    m["stack"][0]["vars"].pop("griglia")
    expect("variable missing", run(m, s), [("var", "presence")])
    m = copy.deepcopy(s)
    m["stack"][0]["vars"]["extra"] = {"p": "1"}
    expect("variable extra", run(m, s), [("var", "presence")])
    m = copy.deepcopy(s)
    m["stack"][0]["vars"]["griglia"] = {"p": "None"}
    expect("object replaced by a primitive", run(m, s), [("var", "kind")])
    m = copy.deepcopy(s)
    m["stdout"] += "x"
    expect("stdout", run(m, s), [("stdout", "text")])
    m = copy.deepcopy(s)
    m["stack"][0]["name"] = "zz"
    expect("frame name", run(m, s), [("frame", "frames")])
    m = copy.deepcopy(s)
    m["heap"][str(rows[0])]["items"].pop()
    expect("list shorter", run(m, s), [("content", "len")])
    m = copy.deepcopy(s)
    m["heap"][str(rows[0])]["type"] = "tuple"
    expect("list vs tuple", run(m, s), [("content", "type")])

    # functions: defaults and cells, instance attrs, dict entries, ret
    f = load("01_trappole_gabriele")
    t = last_with(f, lambda s: any(o["type"] == "function" and o["extra"]["defaults"] for o in s["heap"].values()))
    m = copy.deepcopy(t)
    for o in m["heap"].values():
        if o["type"] == "function":
            o["extra"]["defaults"] = {}
    n_def = sum(len(o["extra"]["defaults"]) for o in t["heap"].values() if o["type"] == "function")
    expect("function defaults dropped", run(m, t), [("content", "presence")] * n_def)
    t2 = last_with(f, lambda s: any(o["type"] == "function" and o["extra"]["cells"] for o in s["heap"].values()))
    m = copy.deepcopy(t2)
    for o in m["heap"].values():
        if o["type"] == "function":
            o["extra"]["cells"] = {}
    n_cells = sum(len(o["extra"]["cells"]) for o in t2["heap"].values() if o["type"] == "function")
    expect("closure cells dropped", run(m, t2), [("content", "presence")] * n_cells)

    h = load("19_classe_vs_istanza")
    t3 = last_with(h, lambda s: any(o["type"] == "instance" and o["attrs"] for o in s["heap"].values()))
    m = copy.deepcopy(t3)
    inst = next(o for o in m["heap"].values() if o["type"] == "instance" and o["attrs"])
    name = next(iter(inst["attrs"]))
    inst["attrs"][name] = {"p": "'zz'"}
    expect("instance attribute value", run(m, t3), [("content", "value")])
    inst["attrs"].pop(name)
    expect("instance attribute missing", run(m, t3), [("content", "presence")])

    r = load("30_ricorsione_fib")
    t4 = last_with(r, lambda s: s["event"] == "return" and s["ret"] is not None)
    m = copy.deepcopy(t4)
    m["ret"] = {"p": "-1"}
    expect("return value", run(m, t4), [("ret", "value")])
    m = copy.deepcopy(t4)
    m["ret"] = None
    expect("return value missing", run(m, t4), [("ret", "presence")])

    # module comprehension bug: the stepscope trace of trappole against the oracle
    sys.path.insert(0, HERE)
    ss = from_stepscope("/root/.cache/stepscope-work/feedback/trappole.json")
    orc = load("sanity_trappole")
    bad = [i for i, (a, b) in enumerate(zip(ss, orc)) if any(k == "var" and w == "presence" for k, w in run(a, b))]
    expect("trappole: steps losing a global (known 30)", [len(bad)], [30])

    print("FAILED: %s" % fails if fails else "all ok")
    sys.exit(1 if fails else 0)


main()
