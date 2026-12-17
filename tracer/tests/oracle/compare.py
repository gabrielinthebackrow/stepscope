"""Step-by-step comparison of two normalized traces (oracle/normalize.py): Stepscope against the oracle.

At every aligned pair of steps it compares the frames (names, order), the variables of each frame (names, order,
primitive values), the reference graph up to isomorphism (a joint breadth first walk pairs the objects; a
bijection violation is an aliasing difference, ids are never compared), the contents of the objects (type, extra,
items, entries, attributes, function defaults and closure cells), the return value, the exception and the
printed output so far.

A difference is a Diff(step, line, kind, loc, what, stepscope, oracle):
  step      index of the Stepscope step (of the oracle step for a step only the oracle has)
  kind      frame | var | graph | content | ret | exc | stdout | step
  loc       where: "<module>.x", "f@2.n" (frame 2), "<module>.x[0].attr", "<module>.f.<defaults>.k", ...
  what      presence | value | kind | type | len | alias | order | extra.<key> | event | frames | text | message
  stepscope, oracle   the two sides as text
"""
import collections

MAXTXT = 90
EXTRA_NAMED = ("defaults", "cells", "locals")


class Diff(collections.namedtuple("Diff", "step line kind loc what stepscope oracle")):
    def __str__(self):
        return "step %d, line %d: %s %s (%s)\n    oracle:    %s\n    stepscope: %s" % (
            self.step, self.line, self.kind, self.loc, self.what, self.oracle, self.stepscope)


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
        s = "{" + ", ".join("%s: %s" % (sub(a), sub(b)) for a, b in o["entries"][:6])
        s += (", ..." if len(o["entries"]) > 6 else "") + "}"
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
    elif t == "cell":
        s = "cell(%s)" % (sub(o["attrs"]["value"]) if "value" in o["attrs"] else "empty")
    elif t == "other":
        s = "%s %s" % (ex.get("type"), ex.get("repr", ""))
    else:
        s = t
    return cut(s)


class Cmp:
    """Compare a Stepscope state (A) with an oracle state (B): self.diffs = [(kind, loc, what, a, b)]."""

    def __init__(self, a, b):
        self.A, self.B = a, b
        self.mab, self.mba, self.pa, self.pb = {}, {}, {}, {}
        self.q = collections.deque()
        self.diffs = []

    def d(self, kind, loc, what, a, b):
        self.diffs.append((kind, loc, what, a, b))

    def run(self):
        A, B = self.A, self.B
        na, nb = [f["name"] for f in A["stack"]], [f["name"] for f in B["stack"]]
        if na != nb:
            self.d("frame", "stack", "frames", " > ".join(na), " > ".join(nb))
        for i, (fa, fb) in enumerate(zip(A["stack"], B["stack"])):
            if fa["name"] == fb["name"]:
                self.frame_vars(fa["name"] if i == 0 else "%s@%d" % (fa["name"], i), fa["vars"], fb["vars"])
        if (A["ret"] is None) != (B["ret"] is None):
            self.d("ret", "return value", "presence", vtxt(A["heap"], A["ret"]) if A["ret"] else "none",
                   vtxt(B["heap"], B["ret"]) if B["ret"] else "none")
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
        """Children by name (attrs, defaults, cells); ma/mb: dicts name -> value."""
        def where(n):
            return "%s.%s" % (path, n) if what == "attrs" else "%s.<%s>.%s" % (path, what, n)
        for n in mb:
            if n not in ma:
                self.d("content", where(n), "presence", "absent", vtxt(self.B["heap"], mb[n]))
        for n in ma:
            if n not in mb:
                self.d("content", where(n), "presence", vtxt(self.A["heap"], ma[n]), "absent")
        for n in ma:
            if n in mb:
                self.val("content", where(n), ma[n], mb[n])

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
        ea = {k: v for k, v in oa.get("extra", {}).items() if k not in EXTRA_NAMED}
        eb = {k: v for k, v in ob.get("extra", {}).items() if k not in EXTRA_NAMED}
        for k in sorted(set(ea) | set(eb)):
            if ea.get(k) != eb.get(k):
                self.d("content", path, "extra." + k, cut(str(ea.get(k, "absent"))), cut(str(eb.get(k, "absent"))))
        if "items" in oa or "items" in ob:
            ia, ib = oa.get("items", []), ob.get("items", [])
            if len(ia) != len(ib):
                self.d("content", path, "len", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            for i in range(min(len(ia), len(ib))):
                where = "%s{%d}" % (path, i) if t in ("set", "frozenset") else "%s[%d]" % (path, i)
                self.val("content", where, ia[i], ib[i])
        if "entries" in oa or "entries" in ob:
            ea_, eb_ = oa.get("entries", []), ob.get("entries", [])
            if len(ea_) != len(eb_):
                self.d("content", path, "len", otxt(self.A["heap"], a), otxt(self.B["heap"], b))
            for i in range(min(len(ea_), len(eb_))):
                (ka, va), (kb, vb) = ea_[i], eb_[i]
                self.val("content", "%s.key[%d]" % (path, i), ka, kb)
                self.val("content", "%s[%s]" % (path, ka["p"]) if "p" in ka else "%s.val[%d]" % (path, i), va, vb)
        if "attrs" in oa or "attrs" in ob:
            self.named(path, "attrs", oa.get("attrs", {}), ob.get("attrs", {}))
        for what in EXTRA_NAMED:
            if what in oa.get("extra", {}) or what in ob.get("extra", {}):
                self.named(path, what, oa["extra"].get(what, {}), ob["extra"].get(what, {}))


def skey(s):
    return (s["event"], s["line"], len(s["stack"]))


def step_text(s):
    return "%s L%d depth %d%s" % (s["event"], s["line"], len(s["stack"]), ", " + s["exc"] if s.get("exc") else "")


def compare(ss, orc):
    """Stepscope steps against oracle steps, aligned one to one. A step that only the oracle has (or only
    Stepscope has) is a difference of kind "step"; so is a pair with the same line and depth but another event.
    Steps that cannot be aligned end the comparison with a difference of kind "step" and what "diverge"."""
    out = []
    i = j = 0
    while i < len(ss) and j < len(orc):
        a, b = ss[i], orc[j]
        if skey(a) != skey(b):
            if i + 1 < len(ss) and skey(ss[i + 1]) == skey(b):
                out.append(Diff(i, a["line"], "step", step_text(a), "presence", step_text(a), "absent"))
                i += 1
                continue
            if j + 1 < len(orc) and skey(a) == skey(orc[j + 1]):
                out.append(Diff(i, b["line"], "step", step_text(b), "presence", "absent", step_text(b)))
                j += 1
                continue
            if a["line"] == b["line"] and len(a["stack"]) == len(b["stack"]):
                out.append(Diff(i, a["line"], "step", step_text(a), "event", a["event"], b["event"]))
            else:
                out.append(Diff(i, a["line"], "step", step_text(a), "diverge", step_text(a), step_text(b)))
                return out
        out += [Diff(i, a["line"], *d) for d in Cmp(a, b).run()]
        i += 1
        j += 1
    for k in range(i, len(ss)):
        out.append(Diff(k, ss[k]["line"], "step", step_text(ss[k]), "presence", step_text(ss[k]), "absent"))
    for k in range(j, len(orc)):
        out.append(Diff(len(ss), orc[k]["line"], "step", step_text(orc[k]), "presence", "absent", step_text(orc[k])))
    return out
