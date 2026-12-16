"""One normalized per-step format for Python Tutor, the own oracle and Stepscope.

    from normalize import from_pt, from_oracle, from_stepscope
    steps = from_pt(json.load(open("pt.json")))          # pt_trace.py output
    steps = from_oracle(json.load(open("oracle.json")))  # oracle.py output
    steps = from_stepscope(json.load(open("trappole.json")))  # a fixture of scripts/gen_fixtures.py

A step: {event, line, stack: [{name, vars: {name: value}}], heap: {id: object}, ret, exc, stdout}
  event   call | line | return | exception | uncaught (PT: step_line is line, uncaught_exception is uncaught)
  value   {"p": repr} for None, bool, int, float, str; {"r": id} for everything else
  object  {type, items | entries | attrs, extra}
    list / tuple / set / frozenset  items: [value]; extra.cls when a subclass, extra.len when cut by a preview
    dict      entries: [[key value, value]]
    instance  attrs: {name: value}; extra.cls
    class     attrs: {name: value}; extra.name, extra.bases
    function  extra.name, extra.params, extra.defaults {param: value}, extra.cells {free variable: value}
    generator extra.name, extra.state (created | running | suspended | finished)
    other     extra.type, extra.repr (range, bytes, complex, modules, library objects, ...)
    missing   a reference to an object that is not in the source heap
Ids are canonical: numbered in first-reach order, breadth first from the stack (outermost frame first,
variables in order, then the return value); children in the order of the object (attrs, defaults and cells
by name, set members: primitives by repr, then references). Two isomorphic graphs get the same ids.
Dunder names (variables, attributes), hidden variables such as the `.0` of a genexpr, modules and `at 0x...` in reprs are dropped.
Known limits of the sources: PT rounds floats to 4 digits, has no module call step, shows frozenset, deque,
generators and library objects as instances, and has no closure cell for a module-level free variable.
"""
import collections
import json
import os
import re
import sys
import symtable

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
ADDR = re.compile(r" at 0x[0-9a-fA-F]+")


def dunder(name):
    return name.startswith("__") and name.endswith("__")


# ---- canonical form --------------------------------------------------------

def canon_step(step):
    """step: the raw shape (same as the normalized one, any ids) -> the normalized step."""
    src = {str(k): v for k, v in step["heap"].items()}
    ids = {}
    queue = collections.deque()
    out = {}

    def ref(v):
        if "p" in v:
            return v
        k = str(v["r"])
        if k not in ids:
            ids[k] = len(ids) + 1
            queue.append(k)
        return {"r": ids[k]}

    def keep(v, first):
        if "p" in v:
            return True
        o = src.get(str(v["r"]), {})
        return not (first and o.get("type") == "other" and o["extra"].get("type") in ("module", "builtin_function_or_method"))

    stack = []
    for first, frame in zip([True] + [False] * len(step["stack"]), step["stack"]):
        stack.append({"name": frame["name"],
                      "vars": {k: ref(v) for k, v in frame["vars"].items()
                               if not dunder(k) and k.isidentifier() and keep(v, first)}})
    ret = ref(step["ret"]) if step.get("ret") is not None else None

    def by_name(d, skip=False):
        return {k: ref(d[k]) for k in sorted(d) if not (skip and dunder(k))}

    while queue:
        k = queue.popleft()
        o = src.get(k)
        n = ids[k]
        if o is None:
            out[n] = {"type": "missing", "extra": {}}
            continue
        extra = json.loads(json.dumps(o.get("extra", {})))
        new = {"type": o["type"]}
        if "items" in o:
            items = o["items"]
            if o["type"] in ("set", "frozenset"):
                items = sorted((v for v in items if "p" in v), key=lambda v: v["p"]) + [v for v in items if "r" in v]
            new["items"] = [ref(v) for v in items]
        if "entries" in o:
            new["entries"] = [[ref(a), ref(b)] for a, b in o["entries"]]
        if "attrs" in o:
            new["attrs"] = by_name(o["attrs"], skip=True)
        if o["type"] == "function":
            extra["defaults"] = by_name(extra.get("defaults", {}))
            extra["cells"] = by_name(extra.get("cells", {}))
        if "repr" in extra:
            extra["repr"] = ADDR.sub("", extra["repr"])
        new["extra"] = extra
        out[n] = new
    return {"event": step["event"], "line": step["line"], "stack": stack,
            "heap": {str(n): out[n] for n in sorted(out)}, "ret": ret, "exc": step.get("exc"),
            "stdout": step.get("stdout", "")}


# ---- oracle ------------------------------------------------------------------

def from_oracle(trace):
    return [canon_step(s) for s in (trace["steps"] if isinstance(trace, dict) else trace)]


# ---- Stepscope ---------------------------------------------------------------

EVENTS = {0: "call", 1: "line", 2: "return", 3: "exception", 4: "uncaught"}


def ss_value(v):
    if "r" in v:
        return {"r": v["r"]}
    if "f" in v:
        return {"p": v["f"]}
    x = v["v"]
    if v.get("t") == "int":
        return {"p": x}
    if v.get("t") == "float":
        x = float(x)
    return {"p": repr(x)}


def ss_object(o):
    k = o["k"]
    cls = {"cls": o["cls"]} if "cls" in o else {}
    if k in ("list", "tuple", "set", "frozenset"):
        items = [ss_value(x) for x in o["items"]]
        extra = dict(cls)
        if o.get("len", len(items)) != len(items):
            extra["len"] = o["len"]
        new = {"type": k, "items": items, "extra": extra}
    elif k == "dict":
        extra = dict(cls)
        if o.get("len", len(o["entries"])) != len(o["entries"]):
            extra["len"] = o["len"]
        new = {"type": "dict", "entries": [[ss_value(a), ss_value(b)] for a, b in o["entries"]], "extra": extra}
    elif k == "instance":
        return {"type": "instance", "attrs": {n: ss_value(x) for n, x in o["attrs"].items()}, "extra": cls}
    elif k == "class":
        return {"type": "class", "attrs": {n: ss_value(x) for n, x in o["attrs"].items()},
                "extra": {"name": o["name"], "bases": o["bases"]}}
    elif k == "function":
        return {"type": "function", "extra": {"name": o["name"], "params": o["params"], "defaults": {}, "cells": {}}}
    elif k == "generator":
        return {"type": "generator", "extra": {"name": o["name"], "state": o["state"]}}
    else:  # range, bytes, opaque, ndarray, ...
        return {"type": "other", "extra": {"type": o.get("type", k), "repr": o.get("repr", "")}}
    if "attrs" in o:
        new["attrs"] = {n: ss_value(x) for n, x in o["attrs"].items()}
    return new


def from_stepscope(fixture, stdout="before"):
    """fixture: dict or path of a scripts/gen_fixtures.py trace. The state of every step is rebuilt from the
    keyframes and deltas with tracer/tests/reconstruct.py.

    stdout "before": what was printed before the step (as PT and the oracle: the line event comes before the
    line runs); "ui": what the UI shows at the step (chunks with step <= the step, so a print is already
    there at the line event of its own line)."""
    sys.path.insert(0, os.path.join(ROOT, "tracer", "tests"))
    from reconstruct import apply_delta
    if isinstance(fixture, str):
        with open(fixture, encoding="utf-8") as f:
            fixture = json.load(f)
    exc = {e["step"]: "%s: %s" % (e["type"], e["message"]) for e in fixture["exceptions"]}
    printed = collections.defaultdict(str)
    for o in fixture["output"]:
        if o["stream"] == 1:
            printed[o["step"]] += o["text"]
    out, so_far = [], ""
    frames_by_fid = stack = heap = None
    for row in fixture["steps"]:
        i, data = row["idx"], row["data"]
        if row["keyframe"]:
            frames_by_fid = {str(f["fid"]): f for f in data["frames"]}
            stack = [f["fid"] for f in data["frames"]]
            heap = dict(data["heap"])
        else:
            stack = apply_delta(frames_by_fid, stack, heap, data)
        text = so_far + printed.get(i, "") if stdout == "ui" else so_far
        so_far += printed.get(i, "")
        frames = [frames_by_fid[str(fid)] for fid in stack]
        last = frames[-1] if frames else {}
        out.append(canon_step({
            "event": EVENTS[row["event"]], "line": row["line"],
            "stack": [{"name": f["name"], "vars": {n: ss_value(v) for n, v in f["vars"].items()}} for f in frames],
            "heap": {k: ss_object(o) for k, o in heap.items()},
            "ret": ss_value(last["ret"]) if "ret" in last else None,
            "exc": exc.get(i), "stdout": text}))
    return out


# ---- Python Tutor ------------------------------------------------------------

PT_EVENTS = {"step_line": "line", "uncaught_exception": "uncaught", "instruction_limit_reached": "limit"}
PT_SPECIAL = {"Infinity": "inf", "-Infinity": "-inf", "NaN": "nan"}
BUILTIN_TYPES = {n for n in dir(__import__("builtins")) if isinstance(getattr(__import__("builtins"), n), type)}
PRETTY = re.compile(r"^(.*?)\((.*)\)( <line \d+>)?$")
LINE_SUFFIX = re.compile(r" <line (\d+)>$")


def free_vars(code):
    """{(function name, def line): free variable names} of every function of the program."""
    out = collections.defaultdict(set)

    def walk(t):
        for c in t.get_children():
            if c.get_type() == "function":
                name = "<lambda>" if c.get_name() == "lambda" else c.get_name()
                out[(name, c.get_lineno())] |= set(c.get_frees())
                out[(name, None)] |= set(c.get_frees())
            walk(c)

    try:
        walk(symtable.symtable(code, "<pt>", "exec"))
    except SyntaxError:
        pass
    return out


def pt_value(v):
    if isinstance(v, list):
        if v[0] == "REF":
            return {"r": v[1]}
        if v[0] == "SPECIAL_FLOAT":
            return {"p": PT_SPECIAL.get(v[1], v[1])}
        return {"p": "<%s>" % v[1]}  # IMPORTED_FAUX_PRIMITIVE
    return {"p": repr(v)}


def pt_object(o, frees, frames_by_id):
    kind = o[0]
    if kind in ("LIST", "TUPLE", "SET"):
        return {"type": kind.lower(), "items": [pt_value(x) for x in o[1:]], "extra": {}}
    if kind == "DICT":
        return {"type": "dict", "entries": [[pt_value(a), pt_value(b)] for a, b in o[1:]], "extra": {}}
    if kind in ("INSTANCE", "INSTANCE_PPRINT"):
        cls, rest = o[1], o[2:]
        if kind == "INSTANCE_PPRINT":
            text, rest = rest[0], rest[1:]
        if cls == "module":
            return {"type": "other", "extra": {"type": "module", "repr": ""}}
        if cls == "generator":
            return {"type": "generator", "extra": {}}
        if cls in BUILTIN_TYPES or cls == "member_descriptor":
            return {"type": "other", "extra": {"type": cls, "repr": text if kind == "INSTANCE_PPRINT" else ""}}
        return {"type": "instance", "attrs": {k: pt_value(v) for k, v in rest}, "extra": {"cls": cls}}
    if kind == "CLASS":
        return {"type": "class", "attrs": {k: pt_value(v) for k, v in o[3:]}, "extra": {"name": o[1], "bases": o[2]}}
    if kind == "FUNCTION":
        m = PRETTY.match(o[1])
        name, args = (m.group(1), m.group(2)) if m else (o[1], "")
        if args == "...":
            return {"type": "other", "extra": {"type": "builtin_function_or_method", "repr": "<built-in function %s>" % name}}
        line = LINE_SUFFIX.search(o[1])
        names = frees.get((name, int(line.group(1)) if line else None)) or frees.get((name, None)) or set()
        parent = frames_by_id.get(o[2]) if o[2] is not None else None
        cells = {}
        if parent is not None:
            cells = {n: pt_value(parent["encoded_locals"][n]) for n in sorted(names) if n in parent["encoded_locals"]}
        return {"type": "function", "extra": {
            "name": name, "params": [a for a in args.split(", ") if a],
            "defaults": {k: pt_value(v) for k, v in (o[3] if len(o) > 3 else [])}, "cells": cells}}
    if kind == "module":
        return {"type": "other", "extra": {"type": "module", "repr": "<module %s>" % o[1]}}
    return {"type": "other", "extra": {"type": kind, "repr": o[1]}}


def drop_slots(heap):
    """PT lists the member descriptors of __slots__ as class attributes; Stepscope and the oracle do not."""
    gone = {k for k, o in heap.items() if o["type"] == "other" and o["extra"]["type"] == "member_descriptor"}
    for o in heap.values():
        if o["type"] == "class":
            o["attrs"] = {n: v for n, v in o["attrs"].items() if not ("r" in v and str(v["r"]) in gone)}
    return heap


def from_pt(trace):
    code = trace["code"]
    frees = free_vars(code)
    out, prev = [], None
    for s in trace["trace"]:
        frames_by_id = {f["frame_id"]: f for f in s["stack_to_render"]}  # zombies too: closures point to them
        mod_vars = {k: pt_value(s["globals"][k]) for k in s["ordered_globals"]
                    if not (isinstance(s["globals"][k], list) and s["globals"][k][0] == "IMPORTED_FAUX_PRIMITIVE")}  # imported classes and functions
        stack = [{"name": "<module>", "vars": mod_vars}]
        ret = None
        for f in s["stack_to_render"]:
            if f["is_zombie"]:
                continue
            loc = {k: pt_value(f["encoded_locals"][k]) for k in f["ordered_varnames"]}
            if "__return__" in loc:
                ret = loc.pop("__return__")
            stack.append({"name": LINE_SUFFIX.sub("", f["func_name"]), "vars": loc})
        if s["event"] == "return" and s["func_name"] == "<module>":
            ret = {"p": "None"}
        if s["event"] == "return" and prev == "exception":  # PT records None for a return by exception
            ret = None
        prev = s["event"]
        out.append(canon_step({
            "event": PT_EVENTS.get(s["event"], s["event"]), "line": s["line"], "stack": stack,
            "heap": drop_slots({k: pt_object(o, frees, frames_by_id) for k, o in s["heap"].items()}),
            "ret": ret, "exc": s.get("exception_msg"), "stdout": s.get("stdout", "")}))
    return out


FROM = {"pt": from_pt, "oracle": from_oracle, "stepscope": from_stepscope}

if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in FROM:
        sys.exit("usage: normalize.py pt|oracle|stepscope <input.json> <out.json>")
    with open(sys.argv[2], encoding="utf-8") as f:
        data = json.load(f)
    steps = FROM[sys.argv[1]](data)
    with open(sys.argv[3], "w", encoding="utf-8") as f:
        json.dump(steps, f)
    print("normalize %s: %d steps" % (sys.argv[1], len(steps)))
