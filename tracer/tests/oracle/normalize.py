"""One normalized per-step format for the oracle and for Stepscope (TDD section 8, oracle test).

A step: {event, line, stack: [{name, vars: {name: value}}], heap: {id: object}, ret, exc, stdout}
  event   call | line | return | exception | uncaught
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
Dunder names (variables, attributes), hidden variables such as the `.0` of a genexpr, modules and `at 0x...`
in reprs are dropped.
"""
import collections
import json
import re

from reconstruct import apply_delta

ADDR = re.compile(r" at 0x[0-9a-fA-F]+")
EVENTS = {0: "call", 1: "line", 2: "return", 3: "exception", 4: "uncaught"}


def dunder(name):
    return name.startswith("__") and name.endswith("__")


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
        hidden = ("module", "builtin_function_or_method")
        return not (first and o.get("type") == "other" and o["extra"].get("type") in hidden)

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


def from_oracle(steps):
    return [canon_step(s) for s in steps]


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


def from_stepscope(trace):
    """trace: a reconstruct.Trace. The state of every step is rebuilt from the keyframes and deltas the way
    the frontend does. stdout is what was printed before the step (the line event comes before the line runs)."""
    exc = {e["step"]: "%s: %s" % (e["type"], e["message"]) for e in trace.exceptions()}
    printed = collections.defaultdict(str)
    for step, stream, text in trace.output():
        if stream == 1:
            printed[step] += text
    out, so_far = [], ""
    frames_by_fid = stack = heap = None
    for row in trace.rows():
        i, data = row["idx"], trace.data(row["idx"])
        if row["keyframe"]:
            frames_by_fid = {str(f["fid"]): f for f in data["frames"]}
            stack = [f["fid"] for f in data["frames"]]
            heap = dict(data["heap"])
        else:
            stack = apply_delta(frames_by_fid, stack, heap, data)
        frames = [frames_by_fid[str(fid)] for fid in stack]
        last = frames[-1] if frames else {}
        out.append(canon_step({
            "event": EVENTS[row["event"]], "line": row["line"],
            # C1: a comprehension variable is the key comp:<name>; f_locals shows it under its plain name
            "stack": [{"name": f["name"], "vars": {n.removeprefix("comp:"): ss_value(v) for n, v in f["vars"].items()}}
                      for f in frames],
            "heap": {k: ss_object(o) for k, o in heap.items()},
            "ret": ss_value(last["ret"]) if "ret" in last else None,
            "exc": exc.get(i), "stdout": so_far}))
        so_far += printed.get(i, "")
    return out
