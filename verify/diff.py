"""Step-by-step diff of Stepscope against Python Tutor (PT) and the own oracle, over the whole corpus.

    uv run --no-project --python 3.13 python verify/diff.py [name ...] [--no-run]

Inputs (per program <name> of verify/corpus):
  verify/traces/<name>.json            Stepscope trace (verify/st_trace.py), normalized by ref/normalize.from_stepscope
  verify/out/raw/<name>.oracle.json    ref/oracle.py output          (made here when missing, or always without --no-run)
  verify/out/raw/<name>.pt.json        ref/pt_trace.py output        (idem)
Outputs: verify/out/diffs.json, verify/out/diffs-summary.md

Method
  1. Alignment: Stepscope steps against the steps of each reference, by a weighted LCS on (event, line, depth)
     (depth = frames on the stack). A pair with the same line and depth but another event counts as a weak match
     (kept aligned, reported as a "step" difference). Ties are decided by state (same printed output, same
     variable names): the weights add a bonus for those, so repeated (event, line, depth) keys line up by state.
  2. At every aligned pair: frames (names, order), variables per frame (names, order, primitive values), the
     reference graph up to isomorphism (a joint breadth first walk pairs the objects; a bijection violation is an
     aliasing difference, ids are never compared), object contents (type, extra, items, entries, attributes,
     function defaults and closure cells), return value, exception, printed output so far ("before the step").
  3. The differences found against the oracle and against PT are merged by location (kind, loc, what) per
     Stepscope step, then grouped over consecutive Stepscope steps when identical.
  4. Suggested class: a stepscope bug, b intended design difference (TDD/PRD cited), c PT limitation or bug (oracle
     agrees with Stepscope), d unclear. The oracle decides between PT and Stepscope.
"""
import collections
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "ref"))
from normalize import from_oracle, from_pt, from_stepscope  # noqa: E402

CORPUS = os.path.join(HERE, "corpus")
TRACES = os.path.join(HERE, "traces")
RAW = os.path.join(HERE, "out", "raw")
OUT = os.path.join(HERE, "out")
FEEDBACK = "/root/.cache/stepscope-work/feedback"
KINDS = ["frame", "var", "graph", "content", "ret", "exc", "stdout", "step"]
CLASSES = ["a", "b", "c", "d"]
MAXTXT = 90


# ---- text rendering ----------------------------------------------------------

def cut(s, n=MAXTXT):
    return s if len(s) <= n else s[:n - 3] + "..."


def tag(o):
    t, ex = o["type"], o.get("extra", {})
    if t == "instance":
        return ex.get("cls", "instance")
    if t == "class":
        return "class " + str(ex.get("name"))
    if t == "function":
        return "function " + str(ex.get("name"))
    if t == "generator":
        return "generator " + str(ex.get("name", ""))
    if t == "other":
        return str(ex.get("type"))
    return ex.get("cls") or t


def vtxt(heap, v, depth=1):
    if v is None:
        return "<none>"
    if "p" in v:
        return v["p"]
    return otxt(heap, str(v["r"]), depth)


def otxt(heap, k, depth=1):
    o = heap.get(k)
    if o is None:
        return "<missing>"
    t, ex = o["type"], o.get("extra", {})

    def sub(x):
        if "p" in x or depth > 0:
            return vtxt(heap, x, depth - 1)
        return "<%s>" % tag(heap.get(str(x["r"]), {"type": "missing"}))

    def seq(items, op, cl):
        s = ", ".join(sub(x) for x in items[:8]) + (", ...(%d)" % len(items) if len(items) > 8 else "")
        return op + s + cl

    if t == "list":
        s = seq(o["items"], "[", "]")
    elif t == "tuple":
        s = seq(o["items"], "(", ")")
    elif t == "set":
        s = seq(o["items"], "{", "}") if o["items"] else "set()"
    elif t == "frozenset":
        s = "frozenset(%s)" % seq(o["items"], "{", "}")
    elif t == "dict":
        s = "{" + ", ".join("%s: %s" % (sub(a), sub(b)) for a, b in o["entries"][:6]) + (", ..." if len(o["entries"]) > 6 else "") + "}"
    elif t == "instance":
        s = "%s(%s)" % (tag(o), ", ".join("%s=%s" % (n, sub(x)) for n, x in list(o["attrs"].items())[:6]))
    elif t == "class":
        s = "class %s(%s)" % (ex.get("name"), ", ".join(map(str, ex.get("bases", []))))
        if depth > 0 and o["attrs"]:
            s += " {%s}" % ", ".join("%s=%s" % (n, sub(x)) for n, x in list(o["attrs"].items())[:6])
    elif t == "function":
        s = "function %s(%s)" % (ex.get("name"), ", ".join(map(str, ex.get("params", []))))
        if ex.get("defaults"):
            s += " defaults{%s}" % ", ".join("%s=%s" % (n, sub(x)) for n, x in ex["defaults"].items())
        if ex.get("cells"):
            s += " cells{%s}" % ", ".join("%s=%s" % (n, sub(x)) for n, x in ex["cells"].items())
    elif t == "generator":
        s = "generator %s %s" % (ex.get("name", ""), ex.get("state", ""))
    elif t == "other":
        s = "%s %s" % (ex.get("type"), ex.get("repr", ""))
    else:
        s = t
    return cut(s)


# ---- comparison of two states ------------------------------------------------

class Cmp:
    """Compare state A (Stepscope) with state B (a reference); self.diffs = [(kind, loc, what, a_text, b_text)]."""

    def __init__(self, a, b):
        self.A, self.B = a, b
        self.mab, self.mba, self.pa, self.pb = {}, {}, {}, {}
        self.q = collections.deque()
        self.diffs = []

    def d(self, kind, loc, what, a, b):
        self.diffs.append((kind, loc, what, a, b))

    def run(self):
        A, B = self.A, self.B
        for key in ("stack",):
            na, nb = [f["name"] for f in A[key]], [f["name"] for f in B[key]]
            if na != nb:
                self.d("frame", "stack", "frames", " > ".join(na), " > ".join(nb))
        labels = []
        for i, (fa, fb) in enumerate(zip(A["stack"], B["stack"])):
            if fa["name"] != fb["name"]:
                labels.append(None)
                continue
            label = fa["name"] if i == 0 else "%s@%d" % (fa["name"], i)
            labels.append(label)
            self.frame_vars(label, fa["vars"], fb["vars"])
        if (A["ret"] is None) != (B["ret"] is None):
            self.d("ret", "return value", "presence", vtxt(self.A["heap"], A["ret"]) if A["ret"] else "none",
                   vtxt(self.B["heap"], B["ret"]) if B["ret"] else "none")
        elif A["ret"] is not None:
            self.val("ret", "return value", A["ret"], B["ret"])
        while self.q:
            a, b, path = self.q.popleft()
            self.content(a, b, path)
        if (A.get("exc") or None) != (B.get("exc") or None):
            self.d("exc", "exception", "message", A.get("exc") or "none", B.get("exc") or "none")
        sa, sb = A.get("stdout", ""), B.get("stdout", "")
        if sa != sb:
            k = next((i for i in range(min(len(sa), len(sb))) if sa[i] != sb[i]), min(len(sa), len(sb)))
            self.d("stdout", "stdout", "text", "len %d, from offset %d: %r" % (len(sa), k, sa[k:k + 24]),
                   "len %d, from offset %d: %r" % (len(sb), k, sb[k:k + 24]))
        return self.diffs

    def frame_vars(self, label, va, vb):
        ca = [n for n in va if n in vb]
        cb = [n for n in vb if n in va]
        for n in vb:
            if n not in va:
                self.d("var", "%s.%s" % (label, n), "presence", "absent", vtxt(self.B["heap"], vb[n]))
        for n in va:
            if n not in vb:
                self.d("var", "%s.%s" % (label, n), "presence", vtxt(self.A["heap"], va[n]), "absent")
        if ca != cb:
            self.d("var", label, "order", ", ".join(ca), ", ".join(cb))
        for n in ca:
            self.val("var", "%s.%s" % (label, n), va[n], vb[n])

    def val(self, kind, loc, x, y):
        if x is None or y is None:
            return
        px, py = "p" in x, "p" in y
        if px and py:
            if x["p"] != y["p"]:
                self.d(kind, loc, "value", x["p"], y["p"])
        elif px != py:
            self.d(kind, loc, "kind", vtxt(self.A["heap"], x), vtxt(self.B["heap"], y))
        else:
            a, b = str(x["r"]), str(y["r"])
            ma, mb = self.mab.get(a), self.mba.get(b)
            if ma is None and mb is None:
                self.mab[a], self.mba[b] = b, a
                self.pa[a] = self.pb[b] = loc
                self.q.append((a, b, loc))
            elif ma == b:
                return
            else:
                ta = ("same object as " + self.pa[a]) if ma is not None else "a different object"
                tb = ("same object as " + self.pb[b]) if mb is not None else "a different object"
                if ma is None:
                    ta += " than " + self.pb[b]
                if mb is None:
                    tb += " than " + self.pa[a]
                self.d("graph", loc, "alias", ta + " (" + otxt(self.A["heap"], a, 0) + ")",
                       tb + " (" + otxt(self.B["heap"], b, 0) + ")")

    def named(self, path, what, ma, mb):
        """children by name (attrs, defaults, cells); ma/mb dicts name -> value"""
        for n in mb:
            if n not in ma:
                self.d("content", "%s.%s" % (path, n) if what == "attrs" else "%s.<%s>.%s" % (path, what, n),
                       "presence", "absent", vtxt(self.B["heap"], mb[n]))
        for n in ma:
            if n not in mb:
                self.d("content", "%s.%s" % (path, n) if what == "attrs" else "%s.<%s>.%s" % (path, what, n),
                       "presence", vtxt(self.A["heap"], ma[n]), "absent")
        for n in ma:
            if n in mb:
                self.val("content", "%s.%s" % (path, n) if what == "attrs" else "%s.<%s>.%s" % (path, what, n), ma[n], mb[n])

    def content(self, a, b, path):
        oa, ob = self.A["heap"].get(a), self.B["heap"].get(b)
        if oa is None or ob is None:
            if (oa is None) != (ob is None):
                self.d("content", path, "type", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            return
        if oa["type"] != ob["type"]:
            self.d("content", path, "type", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            return
        t = oa["type"]
        ea = {k: v for k, v in oa.get("extra", {}).items() if k not in ("defaults", "cells")}
        eb = {k: v for k, v in ob.get("extra", {}).items() if k not in ("defaults", "cells")}
        for k in sorted(set(ea) | set(eb)):
            if ea.get(k) != eb.get(k):
                self.d("content", path, "extra." + k, cut(str(ea.get(k, "absent"))), cut(str(eb.get(k, "absent"))))
        if "items" in oa or "items" in ob:
            ia, ib = oa.get("items", []), ob.get("items", [])
            if len(ia) != len(ib):
                self.d("content", path, "len", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            for i in range(min(len(ia), len(ib))):
                self.val("content", "%s[%d]" % (path, i) if t != "set" and t != "frozenset" else "%s{%d}" % (path, i), ia[i], ib[i])
        if "entries" in oa or "entries" in ob:
            ea_, eb_ = oa.get("entries", []), ob.get("entries", [])
            if len(ea_) != len(eb_):
                self.d("content", path, "len", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            for i in range(min(len(ea_), len(eb_))):
                (ka, va), (kb, vb) = ea_[i], eb_[i]
                self.val("content", "%s.key[%d]" % (path, i), ka, kb)
                kl = "%s[%s]" % (path, ka["p"]) if "p" in ka else "%s.val[%d]" % (path, i)
                self.val("content", kl, va, vb)
        if "attrs" in oa or "attrs" in ob:
            self.named(path, "attrs", oa.get("attrs", {}), ob.get("attrs", {}))
        if t == "function":
            self.named(path, "defaults", oa["extra"].get("defaults", {}), ob["extra"].get("defaults", {}))
            self.named(path, "cells", oa["extra"].get("cells", {}), ob["extra"].get("cells", {}))


# ---- alignment ---------------------------------------------------------------

def skey(s):
    return (s["event"], s["line"], len(s["stack"]))


def sim(a, b):
    if a["line"] != b["line"] or len(a["stack"]) != len(b["stack"]):
        return 0
    score = 10 if a["event"] == b["event"] else 4
    if a["stdout"] == b["stdout"]:
        score += 2
    if list(a["stack"][-1]["vars"]) == list(b["stack"][-1]["vars"]):
        score += 1
    if list(a["stack"][0]["vars"]) == list(b["stack"][0]["vars"]):
        score += 1
    return score


def align(ss, ref):
    """-> (pairs [(i, j)], ss->ref map, ref->ss map) by weighted LCS."""
    n, m = len(ss), len(ref)
    W = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            s = sim(ss[i], ref[j])
            best = max(W[i + 1][j], W[i][j + 1])
            if s:
                best = max(best, s + W[i + 1][j + 1])
            W[i][j] = best
    pairs, i, j = [], 0, 0
    while i < n and j < m:
        s = sim(ss[i], ref[j])
        if s and W[i][j] == s + W[i + 1][j + 1]:
            pairs.append((i, j))
            i += 1
            j += 1
        elif W[i][j] == W[i + 1][j]:
            i += 1
        else:
            j += 1
    return pairs


# ---- merge, group, classify --------------------------------------------------

def ktxt(s):
    return "%s L%d depth %d" % (s["event"], s["line"], len(s["stack"]))


def rng(lst):
    return [lst[0], lst[-1]] if lst else None


def classify(rec, ctx):
    """-> (class, note)"""
    kind, loc, what = rec["kind"], rec["loc"], rec["what"]
    o_diff, p_diff = rec["_o"], rec["_p"]
    if kind == "step":
        if rec["_side"] == "pt":
            return "c", "PT has no step for the call of the module and does not step class bodies (README)"
        if rec["_side"] == "oracle":
            if rec.get("_exc", "").startswith("StopIteration"):
                return "b", ("Stepscope skips the synthetic StopIteration that completes a yield from/await delegation "
                             "(tracer ends_iteration/_on_exception; docs/plan-next-steps.md, 'StopIteration ... delegation')")
            return "d", "step present only in one of Stepscope and the oracle"
        return "d", "unaligned step"
    if not o_diff:  # only PT disagrees; the oracle agrees with Stepscope
        note = "oracle agrees with Stepscope"
        if kind == "var" and what == "presence" and rec["pt"] == "absent":
            if loc.startswith("<module>."):
                note += "; PT shows only f_globals, never the inlined comprehension variable (README)"
            else:
                note += "; PT frames of closures do not show the free variables (README)"
        if what == "value" and rec["pt"] != rec["stepscope"]:
            try:
                if round(float(rec["stepscope"]), 4) == float(rec["pt"]):
                    note += "; PT rounds floats to 4 digits"
            except ValueError:
                pass
        if what == "type" or what.startswith("extra"):
            note += "; PT shows frozenset, deque, generators, library objects as instances and exceptions/library objects with str() (README)"
        return "c", note
    # the oracle disagrees with Stepscope
    if ".<defaults>." in loc or ".<cells>." in loc:
        note = ("function default values / closure cells absent from the state (Gabriele's report); the TDD 4.4 "
                "'function' row lists only name, params, qualname, so the spec has the same gap")
        if ".<cells>." in loc and rec["pt"] == "absent":
            note += "; PT has no cell for a module-level free variable either (README)"
        return "a", note
    if kind == "var" and what == "presence" and rec["stepscope"] == "absent":
        if ctx.get("comprehension_step"):
            return "a", ("variable dropped from the frame while a module-level comprehension (inlined, PEP 709) runs: the "
                         "frame shows only the comprehension variable; TDD 4.4 'Frame globale' and PRD F24/F25 want every user variable")
        return "a", "variable the oracle has is missing in Stepscope"
    if kind == "var" and what == "presence":
        return "d", "variable Stepscope has and the oracle does not"
    if kind == "content" and what == "extra.repr":
        return "b", "library object repr/preview: TDD 4.4 'Oggetti di libreria' (repr only for verified exact types, cut at 200 chars)"
    if kind == "content" and what == "type" and not p_diff:
        return "d", "PT agrees with Stepscope; the oracle encodes this object differently (exception instance as other+repr)"
    if kind == "content" and what == "type":
        return "b", "object kind encoding: TDD 4.4 'Tipi di HeapObject' table (range/bytes/opaque, no code run on encoding)"
    if kind == "content" and what == "extra.len":
        return "b", "container preview cut: TDD 4.4 'Contenitori' / PRD F30"
    if kind == "content" and what == "value" and ("truncated" in rec["stepscope"] or "..." in rec["stepscope"]):
        return "b", "string over 1000 characters truncated: TDD 4.4 'Primitivi in linea'"
    if kind == "stdout":
        return "a", "printed output so far differs"
    if kind in ("graph", "var", "frame", "ret", "content", "exc"):
        return "a", "state differs from the oracle" + ("" if not p_diff else " (PT differs too)")
    return "d", ""


def comprehension_steps(prog_src, ss):
    """Stepscope steps that run while a comprehension of the module (or of a class body) is executing: the
    module line being executed (the last step at depth 1, inherited by the calls it makes) lies inside a
    list/set/dict comprehension that is not inside a function or lambda (PEP 709 inlines those)."""
    import ast
    lines = set()

    def walk(node, in_fn):
        for ch in ast.iter_child_nodes(node):
            fn = in_fn or isinstance(ch, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda))
            if not in_fn and isinstance(ch, (ast.ListComp, ast.SetComp, ast.DictComp)):
                lines.update(range(ch.lineno, ch.end_lineno + 1))
            walk(ch, fn)

    try:
        walk(ast.parse(prog_src), False)
    except SyntaxError:
        return set()
    out, cur = set(), None
    for i, s in enumerate(ss):
        if len(s["stack"]) <= 1:
            cur = s["line"]
        if cur in lines:
            out.add(i)
    return out


def diff_program(name, ss, orc, pt, src):
    pairs_o = align(ss, orc)
    pairs_p = align(ss, pt)
    mo = dict(pairs_o)
    mp = dict(pairs_p)
    ro = {j: i for i, j in pairs_o}
    rp = {j: i for i, j in pairs_p}
    comp = comprehension_steps(src, ss)
    per_step = []  # per Stepscope step: {key: rec}
    identical = {"oracle": 0, "pt": 0}
    for i, s in enumerate(ss):
        recs = {}
        do, dp = {}, {}
        if i in mo:
            for k, loc, w, a, b in Cmp(s, orc[mo[i]]).run():
                do[(k, loc, w)] = (a, b)
            if not do and skey(s) == skey(orc[mo[i]]):
                identical["oracle"] += 1
            if skey(s) != skey(orc[mo[i]]):
                do[("step", "event", "event")] = (s["event"], orc[mo[i]]["event"])
        if i in mp:
            for k, loc, w, a, b in Cmp(s, pt[mp[i]]).run():
                dp[(k, loc, w)] = (a, b)
            if not dp and skey(s) == skey(pt[mp[i]]):
                identical["pt"] += 1
            if skey(s) != skey(pt[mp[i]]):
                dp[("step", "event", "event")] = (s["event"], pt[mp[i]]["event"])
        for key in list(do) + [k for k in dp if k not in do]:
            a = do[key][0] if key in do else dp[key][0]
            rec = dict(kind=key[0], loc=key[1], what=key[2], stepscope=a,
                       pt=dp[key][1] if key in dp else (a if i in mp else "n/a (step not aligned)"),
                       oracle=do[key][1] if key in do else (a if i in mo else "n/a (step not aligned)"),
                       _o=key in do, _p=key in dp, _side="")
            recs[key] = rec
        for ref, m, nm in ((orc, mo, "oracle"), (pt, mp, "pt")):
            if i not in m:
                key = ("step", ktxt(s), "presence")
                rec = recs.setdefault(key, dict(kind="step", loc=ktxt(s), what="presence", stepscope="present",
                                                pt="present" if i in mp else "absent",
                                                oracle="present" if i in mo else "absent", _o=False, _p=False, _side=""))
                rec["_side"] = "pt" if i in mo else ("oracle" if i in mp else "both")
        per_step.append(recs)
    # steps only in a reference
    only = []
    for nm, ref, back in (("oracle", orc, ro), ("pt", pt, rp)):
        for j, r in enumerate(ref):
            if j not in back:
                only.append((nm, j, r))
    # group consecutive Stepscope steps
    groups, open_ = [], {}
    for i, recs in enumerate(per_step):
        for key, rec in recs.items():
            if rec["what"] == "presence" and rec["kind"] != "step":  # the value of a missing item may change: same difference
                sig = (rec["kind"], rec["loc"], rec["what"]) + tuple("absent" if rec[k] == "absent" else "<value>"
                                                                      for k in ("stepscope", "pt", "oracle"))
            else:
                sig = (rec["kind"], rec["loc"], rec["what"], rec["stepscope"], rec["pt"], rec["oracle"])
            g = open_.get(sig)
            if g is not None and g["_last"] == i - 1:
                g["_ss"].append(i)
                ex = (rec["stepscope"], rec["pt"], rec["oracle"])
                if ex not in g["_ex"] and len(g["_ex"]) < 4:
                    g["_ex"].append(ex)
            else:
                g = dict(rec, _ss=[i], _sig=sig, _ex=[(rec["stepscope"], rec["pt"], rec["oracle"])])
                groups.append(g)
            g["_last"] = i
            open_[sig] = g
            g.setdefault("_o_steps", []).append(mo.get(i))
            g.setdefault("_p_steps", []).append(mp.get(i))
    # reference-only steps, grouped by consecutive reference index
    og = {}
    for nm, j, r in only:
        sig = (nm, ktxt(r))
        g = og.get(sig)
        if g is not None and g["_last"] == j - 1:
            g["_ref"].append(j)
        else:
            g = dict(kind="step", loc=ktxt(r), what="presence", stepscope="absent",
                     pt="present" if nm == "pt" else "absent", oracle="present" if nm == "oracle" else "absent",
                     _o=False, _p=False, _side=nm, _ss=[], _ref=[j], _sig=sig, _line=r["line"], _exc=r.get("exc") or "")
            og[sig] = g
            groups.append(g)
        g["_last"] = j
    out = []
    for g in groups:
        ssl = g["_ss"]
        ctx = {"comprehension_step": bool(ssl) and any(i in comp for i in ssl)}
        cls, note = classify(g, ctx)
        if ssl:
            lines = sorted({ss[i]["line"] for i in ssl})
            o_steps = [x for x in g.get("_o_steps", []) if x is not None]
            p_steps = [x for x in g.get("_p_steps", []) if x is not None]
        else:
            lines = [g["_line"]]
            o_steps = g["_ref"] if g["_side"] == "oracle" else []
            p_steps = g["_ref"] if g["_side"] == "pt" else []
        out.append(dict(kind=g["kind"], loc=g["loc"], what=g["what"], stepscope_steps=rng(ssl), stepscope_count=len(ssl),
                        pt_steps=rng(p_steps), oracle_steps=rng(o_steps), line=lines[0], lines=lines,
                        pt=g["pt"], oracle=g["oracle"], stepscope=g["stepscope"], cls=cls, note=note))
        if len(g.get("_ex", [])) > 1:
            out[-1]["other_values"] = [dict(stepscope=a, pt=b, oracle=c) for a, b, c in g["_ex"][1:]]
    out.sort(key=lambda r: ((r["stepscope_steps"] or [10 ** 9])[0], KINDS.index(r["kind"]), r["loc"]))
    for n, r in enumerate(out):
        r["id"] = "%s#%d" % (name[:2], n + 1)
    import re
    classes = set(re.findall(r"^\s*class (\w+)", src, re.M))
    unexplained = [i for i in range(len(ss)) if i not in mp and i != 0
                   and not any(fr["name"] in classes for fr in ss[i]["stack"])]  # PT misses only the module call and class bodies
    stats = dict(steps_stepscope=len(ss), unaligned_pt_unexplained=len(unexplained), steps_oracle=len(orc), steps_pt=len(pt),
                 aligned_oracle=len(pairs_o), aligned_pt=len(pairs_p),
                 aligned_oracle_exact_key=sum(skey(ss[i]) == skey(orc[j]) for i, j in pairs_o),
                 aligned_pt_exact_key=sum(skey(ss[i]) == skey(pt[j]) for i, j in pairs_p),
                 unaligned_stepscope_vs_oracle=len(ss) - len(pairs_o), unaligned_stepscope_vs_pt=len(ss) - len(pairs_p),
                 unaligned_oracle=len(orc) - len(pairs_o), unaligned_pt=len(pt) - len(pairs_p),
                 identical_steps_oracle=identical["oracle"], identical_steps_pt=identical["pt"],
                 steps_with_diff_oracle=sum(1 for i, rc in enumerate(per_step) if i in mo and any(r["_o"] for r in rc.values())),
                 steps_with_diff_pt=sum(1 for i, rc in enumerate(per_step) if i in mp and any(r["_p"] for r in rc.values())))
    return out, stats


# ---- driver ------------------------------------------------------------------

def run_ref(script, prog, out):
    subprocess.run([sys.executable, os.path.join(HERE, "ref", script), prog, out], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def one(name, prog, trace, rawname, run):
    orc_p, pt_p = os.path.join(RAW, rawname + ".oracle.json"), os.path.join(RAW, rawname + ".pt.json")
    if run or not os.path.exists(orc_p):
        run_ref("oracle.py", prog, orc_p)
    if run or not os.path.exists(pt_p):
        run_ref("pt_trace.py", prog, pt_p)
    with open(prog, encoding="utf-8") as f:
        src = f.read()
    ss = from_stepscope(trace, stdout="before")
    orc = from_oracle(load(orc_p))
    pt = from_pt(load(pt_p))
    recs, stats = diff_program(name, ss, orc, pt, src)
    ui = from_stepscope(trace, stdout="ui")
    stats["steps_ui_stdout_differs_from_before"] = sum(a["stdout"] != b["stdout"] for a, b in zip(ss, ui))
    return recs, stats


def table(rows, header):
    w = [max(len(str(r[i])) for r in [header] + rows) for i in range(len(header))]
    f = lambda r: "| " + " | ".join(str(c).ljust(w[i]) for i, c in enumerate(r)) + " |"  # noqa: E731
    return "\n".join([f(header), "|" + "|".join("-" * (x + 2) for x in w) + "|"] + [f(r) for r in rows])


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    run = "--no-run" not in sys.argv
    os.makedirs(RAW, exist_ok=True)
    names = args or sorted(f[:-3] for f in os.listdir(CORPUS) if f.endswith(".py"))
    result, stats = {}, {}
    for n in names:
        result[n], stats[n] = one(n, os.path.join(CORPUS, n + ".py"), os.path.join(TRACES, n + ".json"), n, run)
        print("%-34s steps ss/orc/pt %3d/%3d/%3d  diffs %3d" % (n, stats[n]["steps_stepscope"], stats[n]["steps_oracle"],
                                                              stats[n]["steps_pt"], len(result[n])), flush=True)
    sanity = None
    if not args and os.path.exists(FEEDBACK + "/trappole.py"):
        recs, st = one("sanity_trappole", FEEDBACK + "/trappole.py", FEEDBACK + "/trappole.json", "sanity_trappole", run)
        gone = sorted({i for r in recs if r["kind"] == "var" and r["what"] == "presence" and r["stepscope"] == "absent"
                       and r["loc"].startswith("<module>.") and r["oracle"] != "absent"
                       for i in range(r["stepscope_steps"][0], r["stepscope_steps"][1] + 1)})
        sanity = dict(stats=st, steps_missing_a_global=gone, differences=len(recs),
                      expected="steps 13-15, 17-19 and 22-45 miss a global (README)",
                      ok=gone == [13, 14, 15, 17, 18, 19] + list(range(22, 46)))
        result["_sanity_trappole(feedback/trappole.py)"] = recs
        stats["_sanity_trappole(feedback/trappole.py)"] = st
        print("sanity: %d steps miss a global, ok=%s" % (len(gone), sanity["ok"]))
    with open(os.path.join(OUT, "diffs.json"), "w", encoding="utf-8") as f:
        json.dump(dict(
            note=("Per program: differences between Stepscope and the references. Steps are 0-based indices into each "
                  "normalized trace; [a, b] is a range of consecutive Stepscope steps (stepscope_count of them), "
                  "pt_steps/oracle_steps the first and last aligned step of that reference (null = unaligned or "
                  "reference-only step). stepscope/pt/oracle are what each source has; for a difference found "
                  "against only one reference the other one holds the Stepscope text (it agrees). cls: a Stepscope "
                  "bug, b intended design difference, c PT limitation, d unclear. kind exc is an addition to the "
                  "requested kinds (exception message)."),
            stats=stats, sanity=sanity, programs=result), f, indent=1, ensure_ascii=False)
    summary(names, result, stats, sanity)


def summary(names, result, stats, sanity):
    L = ["# Stepscope against Python Tutor and the oracle: step diff", "",
         "Generated by `verify/diff.py`; details in `verify/out/diffs.json`. Differences are grouped over consecutive "
         "Stepscope steps, so a count is the number of grouped differences, not of steps. "
         "Stepscope stdout is compared as 'before the step' (what PT and the oracle give); the UI shows chunks with "
         "`step <=` the current step (TDD 4.6, PRD F36), i.e. a print is visible at the line event of its own line.", ""]
    allrecs = [(n, r) for n in result for r in result[n] if not n.startswith("_")]
    tot = collections.Counter(r["kind"] for _, r in allrecs)
    L += ["## Totals (grouped differences, %d programs)" % len(names), ""]
    rows = []
    for k in KINDS:
        rows.append([k, tot[k]] + [sum(1 for _, r in allrecs if r["kind"] == k and r["cls"] == c) for c in CLASSES])
    rows.append(["all", len(allrecs)] + [sum(1 for _, r in allrecs if r["cls"] == c) for c in CLASSES])
    L += [table(rows, ["kind", "n", "a bug", "b design", "c PT", "d unclear"]), ""]
    L += ["Differences that concern the oracle only (the oracle disagrees with Stepscope): "
          "%d; PT only: %d; both: %d." % (
              sum(1 for _, r in allrecs if r["oracle"] != r["stepscope"] and r["pt"] == r["stepscope"] and r["kind"] != "step"),
              sum(1 for _, r in allrecs if r["pt"] != r["stepscope"] and r["oracle"] == r["stepscope"] and r["kind"] != "step"),
              sum(1 for _, r in allrecs if r["pt"] != r["stepscope"] and r["oracle"] != r["stepscope"] and r["kind"] != "step")), ""]
    L += ["## Per program", "",
          "ss/orc/pt = steps; al.o / al.p = Stepscope steps aligned with the oracle / PT; diff steps o/p = aligned "
          "steps that have at least one real difference against the oracle / PT; the kind columns count grouped "
          "differences (all classes).", ""]
    rows = []
    for n in names:
        s, rs = stats[n], result[n]
        c = collections.Counter(r["kind"] for r in rs)
        rows.append([n, "%d/%d/%d" % (s["steps_stepscope"], s["steps_oracle"], s["steps_pt"]), s["aligned_oracle"],
                     s["aligned_pt"], "%d/%d" % (s["steps_with_diff_oracle"], s["steps_with_diff_pt"])] +
                    [c[k] for k in KINDS] + [len(rs), sum(r["cls"] == "a" for r in rs)])
    L += [table(rows, ["program", "ss/orc/pt", "al.o", "al.p", "diff steps o/p"] + KINDS + ["total", "a"]), ""]
    L += ["Alignment: Stepscope steps without a PT step that are neither the module call nor inside a class body: %d. "
          "Steps without an oracle step: %d. Weak matches (same line and depth, other event): %d. "
          "Steps where the UI's stdout (chunks with `step <=`) differs from the compared 'before the step' stdout: %d "
          "(intended, TDD 4.6 / PRD F36)." % (
              sum(stats[n]["unaligned_pt_unexplained"] for n in names), sum(stats[n]["unaligned_stepscope_vs_oracle"] for n in names),
              sum(stats[n]["aligned_oracle"] - stats[n]["aligned_oracle_exact_key"] + stats[n]["aligned_pt"] - stats[n]["aligned_pt_exact_key"] for n in names),
              sum(stats[n]["steps_ui_stdout_differs_from_before"] for n in names)), ""]
    L += ["## Programs with most differences (class a, then all)", ""]
    rank = sorted(names, key=lambda n: (-sum(r["cls"] == "a" for r in result[n]), -len(result[n])))
    L += [table([[n, sum(r["cls"] == "a" for r in result[n]), len(result[n]),
                  stats[n]["steps_with_diff_oracle"], stats[n]["steps_stepscope"]] for n in rank[:10]],
                ["program", "a (bug)", "all", "steps differing from oracle", "steps"]), ""]
    clean = [n for n in names if not any(r["cls"] == "a" for r in result[n])]
    L += ["Programs with no class a difference: %s." % (", ".join(clean) or "none"), ""]
    # most frequent class a patterns
    pat = collections.Counter()
    for n, r in allrecs:
        if r["cls"] == "a":
            loc = r["loc"]
            kindloc = "function defaults" if ".<defaults>." in loc else "closure cells" if ".<cells>." in loc else \
                "%s %s" % (r["kind"], r["what"])
            pat[kindloc] += 1
    L += ["## Class a by pattern", "", table([[k, v] for k, v in pat.most_common()], ["pattern", "n"]), ""]
    if sanity:
        L += ["## Sanity: feedback/trappole.py", "",
              "Steps where Stepscope's module frame misses a global the oracle has: %d (%s). Expected by the README: "
              "13-15, 17-19, 22-45. Match: **%s**." % (len(sanity["steps_missing_a_global"]),
                                                       ",".join(map(str, sanity["steps_missing_a_global"])), sanity["ok"]), ""]
    with open(os.path.join(OUT, "diffs-summary.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L) + "\n")


if __name__ == "__main__":
    main()
