"""State model: heap objects, identity, deltas, primitives."""
import json
import sys
import time
import weakref

from reconstruct import EVENTS, deref, var
from stepscope_tracer.tracer import LOCALS_WRITE_BACK_BUG

# 3.12 and later run list, set and dict comprehensions in the frame that holds them (PEP 709)
INLINED_COMPREHENSIONS = sys.version_info >= (3, 12)
# the build that shows their variables (the 3.12.0 to 3.12.9 builds cannot, see LOCALS_WRITE_BACK_BUG)
SHOWS_COMPREHENSION_VARIABLES = INLINED_COMPREHENSIONS and not LOCALS_WRITE_BACK_BUG


def test_aliasing_and_copy(trace_run):
    r = trace_run("""
        a = [1, 2, 3]
        b = a
        c = a.copy()
        a.append(4)
        end = 0
    """)
    t = r.trace()
    s3 = r.state_at_line(3)
    assert var(s3, "a") == var(s3, "b")
    assert len(s3["heap"]) == 1
    end = r.state_at_line(5)
    a, b, c = (var(end, n) for n in "abc")
    assert a == b and a != c
    assert len(end["heap"]) == 2
    assert deref(end, a)["items"] == [{"v": 1}, {"v": 2}, {"v": 3}, {"v": 4}]
    assert deref(end, c)["len"] == 3
    assert t.meta()["status"] == "ok"


def test_oid_is_stable_while_alive_and_never_reused(trace_run):
    r = trace_run("""
        keep = []
        for i in range(60):
            x = [i]
            keep_len = len(keep)
        del x
        end = 0
    """)
    t = r.trace()
    seen = []
    keep_oids = set()
    for idx in t.steps_at(4, "line"):
        state = t.state(idx)
        seen.append(var(state, "x")["r"])
        keep_oids.add(var(state, "keep")["r"])
    # 60 loop bodies, each with a new list that has its own oid even if CPython reuses addresses
    assert len(set(seen)) == 60
    assert len(keep_oids) == 1
    # the oid of an object is the same in every step it is reachable
    first = t.steps_at(4, "line")[10]
    assert var(t.state(first), "x")["r"] == var(t.state(first + 1), "x")["r"]
    # a dead object disappears from the heap
    assert str(seen[0]) not in r.state_at_line(6)["heap"]


def test_deep_recursion(trace_run):
    r = trace_run("""
        def f(n):
            if n == 0:
                return 0
            return 1 + f(n - 1)
        result = f(300)
    """)
    t = r.trace()
    rows = t.rows()
    assert max(x["depth"] for x in rows) == 302
    calls = t.calls()
    assert len(calls) == 302  # module + f(300) .. f(0)
    assert [c["parent"] for c in calls[:4]] == [0, 1, 2, 3]
    assert calls[-1]["ret"] == "0" and calls[1]["ret"] == "300"
    deepest = [x for x in rows if x["depth"] == 302 and x["event"] == 2][0]
    state = t.state(deepest["idx"])
    assert len(state["frames"]) == 302
    assert state["frames"][-1]["ret"] == {"v": 0}
    assert state["frames"][-1]["vars"] == {"n": {"v": 0}}


def test_recursion_limit_error_keeps_tracing(trace_run):
    r = trace_run("""
        def f(n):
            return f(n + 1)
        try:
            f(0)
        except RecursionError:
            pass
        after = 1
    """)
    t = r.trace()
    assert r.done["status"] == "ok"
    assert max(x["depth"] for x in t.rows()) > 900
    assert t.steps_at(7, "line")  # tracing survived the RecursionError
    assert any(e["type"] == "RecursionError" and e["caught"] == 1 for e in t.exceptions())


def test_generators(trace_run):
    r = trace_run("""
        def gen():
            yield 1
            yield 2
        g = gen()
        first = next(g)
        rest = list(g)
        end = 0
    """)
    t = r.trace()

    def gen_state(line):
        s = r.state_at_line(line)
        return deref(s, var(s, "g"))

    assert gen_state(5) == {"k": "generator", "name": "gen", "state": "created"}
    assert gen_state(6)["state"] == "suspended"
    assert gen_state(7)["state"] == "finished"
    # every resume is a call event with the generator frame, and yield is a return step
    events = [x["event"] for x in t.rows() if x["depth"] == 2]
    assert events.count(0) == 3 and events.count(2) == 3
    # at the return step of a yield the generator is already suspended
    yielded = [x["idx"] for x in t.rows() if x["depth"] == 2 and x["event"] == 2][0]
    state = t.state(yielded)
    assert deref(state, var(state, "g", 0))["state"] == "suspended"


def test_caught_and_uncaught_exceptions(trace_run):
    r = trace_run("""
        def boom():
            raise ValueError("bad")
        try:
            boom()
        except ValueError:
            pass
        boom()
    """)
    t = r.trace()
    assert r.done["status"] == "exception"
    ex = t.exceptions()
    caught = [e for e in ex if e["caught"] == 1]
    uncaught = [e for e in ex if e["caught"] == 0]
    assert {e["message"] for e in ex} == {"bad"}
    assert len(caught) == 2  # in boom() and propagated into the module, then caught
    last = t.rows()[-1]
    assert last["event"] == 4
    assert uncaught[-1]["step"] == last["idx"]
    assert "Traceback" in uncaught[-1]["traceback"] and "ValueError: bad" in uncaught[-1]["traceback"]
    traceback = uncaught[-1]["traceback"]
    assert 'File "%s", line 7, in <module>' % r.entry in traceback
    assert 'File "%s", line 2, in boom' % r.entry in traceback
    assert "run.py" not in traceback  # the tracer's own frames are not the program's
    step, stream, text = t.output()[-1]
    assert step == last["idx"] and stream == 2 and "ValueError: bad" in text
    kinds = [x["event"] for x in t.rows()]
    assert kinds.count(3) >= 4
    state = t.state(last["idx"])
    assert [f["name"] for f in state["frames"]] == ["<module>"]


def test_syntax_error(start):
    r = start("x = 1\nif x ==:\n    pass\n")
    r.drive()
    assert r.done["status"] == "syntax_error"
    assert r.done["line"] == 2 and r.done["col"] >= 1 and r.done["message"]
    assert r.done["steps"] == 0
    assert r.trace().count() == 0


def test_slots(trace_run):
    r = trace_run("""
        class P:
            __slots__ = ("x", "y")
            def __init__(self):
                self.x = 1
        class Q(P):
            def __init__(self):
                super().__init__()
                self.extra = "e"
        p = P()
        q = Q()
        end = 0
    """)
    s = r.state_at_line(11)
    assert deref(s, var(s, "p")) == {"k": "instance", "cls": "P", "attrs": {"x": {"v": 1}}}
    assert deref(s, var(s, "q"))["attrs"] == {"x": {"v": 1}, "extra": {"v": "e"}}


def test_hostile_objects_never_run_user_code(trace_run):
    r = trace_run("""
        calls = []
        class Hostile:
            def __init__(self):
                self.value = 1
            def __repr__(self):
                calls.append("repr")
                return "x"
            def __str__(self):
                calls.append("str")
                return "x"
            def __getattr__(self, name):
                calls.append("getattr " + name)
                raise RuntimeError(name)
            def __getattribute__(self, name):
                if name in ("value", "__dict__", "__class__"):
                    return object.__getattribute__(self, name)
                calls.append("getattribute " + name)
                raise RuntimeError(name)
            @property
            def prop(self):
                calls.append("prop")
                return 1
            def __len__(self):
                calls.append("len")
                return 0
            def __iter__(self):
                calls.append("iter")
                return iter([])
            def __hash__(self):
                calls.append("hash")
                return 1
            def __eq__(self, other):
                calls.append("eq")
                return True
        h = Hostile()
        box = [h]
        s = {1}
        d = {"k": h}
        t = (h,)
        e = ValueError(h)
        end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok"
    last = t.state(t.count() - 1)
    inst = deref(last, var(last, "h"))
    assert inst["k"] == "instance" and inst["attrs"]["value"] == {"v": 1}
    assert deref(last, var(last, "e"))["repr"] == "ValueError(<Hostile>)"
    # nothing ran during encoding: the calls list stayed empty
    assert deref(last, var(last, "calls"))["items"] == []


def test_instances_classes_functions(trace_run):
    r = trace_run("""
        class A:
            count = 0
            def method(self, a, *args, k=1, **kw):
                return a
        class B(A):
            pass
        a = A()
        a.name = "n"
        A.count = 5
        f = lambda x, y: x + y
        end = 0
    """)
    s = r.state_at_line(11)
    cls = deref(s, var(s, "A"))
    assert cls["k"] == "class" and cls["name"] == "A" and cls["bases"] == []
    assert cls["attrs"]["count"] == {"v": 5}  # class attributes can change
    method = deref(s, cls["attrs"]["method"])
    assert method["params"] == ["self", "a", "*args", "k", "**kw"]
    assert deref(s, var(s, "B"))["bases"] == ["A"]
    assert deref(s, var(s, "a")) == {"k": "instance", "cls": "A", "attrs": {"name": {"v": "n"}}}
    lam = deref(s, var(s, "f"))
    assert lam["name"] == "<lambda>" and lam["line"] == 10 and lam["params"] == ["x", "y"]


def test_function_defaults_are_encoded_in_parameter_order(trace_run):
    r = trace_run("""
        shared = [1]
        def f(a, b=shared, c=2, *args, k="kw", m=None, **kw):
            return a
        g = lambda i=7: i
        h = lambda x: x
        end = 0
    """)
    s = r.state_at_line(6)
    shared = var(s, "shared")
    f = deref(s, var(s, "f"))
    assert f["params"] == ["a", "b", "c", "*args", "k", "m", "**kw"]
    assert list(f["defaults"]) == ["b", "c", "k", "m"]
    assert f["defaults"]["b"] == shared and f["defaults"]["c"] == {"v": 2}
    assert f["defaults"]["k"] == {"v": "kw"} and f["defaults"]["m"] == {"v": None}
    assert deref(s, var(s, "g"))["defaults"] == {"i": {"v": 7}}
    assert "defaults" not in deref(s, var(s, "h"))  # none: the key is left out


def test_a_default_object_stays_in_the_heap_between_calls(trace_run):
    r = trace_run("""
        def add(x, target=[]):
            target.append(x)
            return len(target)
        add(1)
        between = 0
        add(2)
        end = 0
    """)
    t = r.trace()
    for line, n in ((5, 1), (7, 2)):
        s = r.state_at_line(line)
        default = deref(s, deref(s, var(s, "add"))["defaults"]["target"])
        assert [i["v"] for i in default["items"]] == list(range(1, n + 1))
    # the oid of the default is the same at every step in which the function is alive
    states = [t.state(i) for i in range(t.count())]
    oids = {deref(s, var(s, "add", 0))["defaults"]["target"]["r"] for s in states if "add" in s["frames"][0]["vars"]}
    assert len(oids) == 1
    inside = r.state_at_line(2)  # in the call, no variable of the frame holds it but the parameter
    assert any(o["k"] == "list" for o in inside["heap"].values())
    gap = r.state_at_line(5)
    assert any(o["k"] == "list" for o in gap["heap"].values())  # no variable holds it: the function does


def test_function_cards_follow_an_assignment_to_the_defaults(trace_run):
    r = trace_run("""
        def f(a=1, *, k=2):
            return a
        before = 0
        f.__defaults__ = (5,)
        f.__kwdefaults__ = {"k": [9]}
        after = 0
        f.__defaults__ = None
        end = 0
    """)
    s = r.state_at_line(3)
    assert deref(s, var(s, "f"))["defaults"] == {"a": {"v": 1}, "k": {"v": 2}}
    s = r.state_at_line(6)
    d = deref(s, var(s, "f"))["defaults"]
    assert d["a"] == {"v": 5} and deref(s, d["k"])["items"] == [{"v": 9}]
    s = r.state_at_line(8)
    assert list(deref(s, var(s, "f"))["defaults"]) == ["k"]


def cells_of(s, func):
    """{name: cell object} of a function object of the state."""
    return {n: deref(s, r) for n, r in func.get("cells", {}).items()}


def test_closure_cells_are_heap_objects_named_by_the_free_variable(trace_run):
    r = trace_run("""
        def counter(value):
            def inc(step):
                nonlocal value
                value += step
                return value
            return inc
        c1 = counter(10)
        c2 = counter(100)
        c1(7)
        c2(10)
        end = 0
    """)
    s = r.state_at_line(11)
    f1, f2 = deref(s, var(s, "c1")), deref(s, var(s, "c2"))
    assert list(f1["cells"]) == ["value"] and list(f2["cells"]) == ["value"]
    assert f1["cells"]["value"] != f2["cells"]["value"]  # two calls, two cells
    assert cells_of(s, f1)["value"] == {"k": "cell", "value": {"v": 17}}
    assert cells_of(s, f2)["value"] == {"k": "cell", "value": {"v": 110}}


def test_a_cell_stays_in_the_heap_after_its_defining_function_returned(trace_run):
    r = trace_run("""
        def make():
            kept = [1]
            def get():
                return kept
            return get
        g = make()
        end = 0
    """)
    s = r.state_at_line(7)
    g = deref(s, var(s, "g"))
    cell = cells_of(s, g)["kept"]
    assert deref(s, cell["value"])["items"] == [{"v": 1}]


def test_functions_over_the_same_variable_reference_the_same_cell(trace_run):
    r = trace_run("""
        def make():
            total = 0
            def add(n):
                nonlocal total
                total += n
            def read():
                return total
            return add, read
        add, read = make()
        add(5)
        late = [lambda: i for i in range(3)]
        end = 0
    """)
    s = r.state_at_line(12)
    a, b = deref(s, var(s, "add")), deref(s, var(s, "read"))
    assert a["cells"]["total"] == b["cells"]["total"]
    assert cells_of(s, a)["total"]["value"] == {"v": 5}  # the cell follows the nonlocal assignment
    funcs = [o for o in s["heap"].values() if o["k"] == "function" and o["name"] == "<lambda>"]
    assert len(funcs) == 3
    assert len({f["cells"]["i"]["r"] for f in funcs}) == 1  # late binding: one cell for the three
    assert {f["cells"]["i"]["r"] for f in funcs} <= {int(k) for k in s["heap"]}
    assert cells_of(s, funcs[0])["i"]["value"] == {"v": 2}


def test_an_empty_cell_has_no_value_and_the_class_cell_is_hidden(trace_run):
    r = trace_run("""
        def outer():
            def inner():
                return later
            before = 0
            later = 1
            return inner
        f = outer()
        class A:
            def m(self):
                return 1
        class B(A):
            def m(self):
                return super().m()
        end = 0
    """)
    s = r.state_at_line(14)
    f = deref(s, var(s, "f"))
    assert cells_of(s, f)["later"] == {"k": "cell", "value": {"v": 1}}
    m = deref(s, deref(s, var(s, "B"))["attrs"]["m"])
    assert "cells" not in m  # __class__ is an implementation detail
    before = r.state_at_line(5)  # `later` is not bound yet
    assert "later" not in before["frames"][-1]["vars"]
    assert [o for o in before["heap"].values() if o["k"] == "cell"] == [{"k": "cell"}]


def test_the_class_cell_is_neither_a_return_value_nor_an_object(trace_run):
    r = trace_run("""
        class A:
            def m(self):
                return 1
        class B(A):
            def m(self):
                return super().m()
        end = B().m()
    """)
    t = r.trace()
    for i in range(t.count()):
        s = t.state(i)
        assert all(o["k"] != "cell" for o in s["heap"].values())
        # the class body of B ends as the one of A does (no cell as a value), not as a frame that raised
        assert all(f.get("ret") == {"v": None} for f in s["frames"] if f["name"] in ("A", "B") and "ret" in f)
    returns = {c["func"]: c["ret"] for c in t.calls() if c["func"] in ("A", "B")}
    assert returns == {"A": "None", "B": "None"}
    ends = {f["name"] for i in range(t.count()) for f in t.state(i)["frames"] if f["name"] in ("A", "B") and "ret" in f}
    assert ends == {"A", "B"}


def test_frames_mark_the_free_and_cell_variables(trace_run):
    r = trace_run("""
        def counter(value):
            local = 0
            def inc(step):
                nonlocal value
                value += step
                return value
            return inc
        c = counter(1)
        c(2)
        end = 0
    """)
    t = r.trace()
    outer = t.state(r.step_at_line(7))["frames"][-1]
    # a cell variable (a parameter that is captured)
    assert outer["name"] == "counter" and outer["remembered"] == ["value"]
    inner = t.state(r.step_at_line(5))["frames"][-1]
    assert inner["name"] == "inc" and inner["remembered"] == ["value"]  # a free variable, not the parameter
    assert "remembered" not in t.state(r.step_at_line(9))["frames"][0]


def test_containers_and_preview_limit(trace_run):
    r = trace_run("""
        big = list(range(500))
        d = {i: i for i in range(300)}
        s = set(range(10))
        t = (1, "a", None)
        fs = frozenset([1])
        rg = range(0, 10, 2)
        by = b"abc"
        end = 0
    """, preview=100)
    s = r.state_at_line(8)
    big = deref(s, var(s, "big"))
    assert len(big["items"]) == 100 and big["len"] == 500
    d = deref(s, var(s, "d"))
    assert len(d["entries"]) == 100 and d["len"] == 300
    assert d["entries"][0] == [{"v": 0}, {"v": 0}]
    assert deref(s, var(s, "s"))["len"] == 10
    assert deref(s, var(s, "t"))["items"] == [{"v": 1}, {"v": "a"}, {"v": None}]
    assert deref(s, var(s, "fs"))["k"] == "frozenset"
    assert deref(s, var(s, "rg")) == {"k": "range", "repr": "range(0, 10, 2)"}
    assert deref(s, var(s, "by")) == {"k": "bytes", "len": 3, "repr": "b'abc'"}


def test_subclasses_of_builtin_containers(trace_run):
    r = trace_run("""
        from collections import OrderedDict, deque, namedtuple
        class Stack(list):
            pass
        P = namedtuple("P", "x y")
        s = Stack([1, 2])
        s.tag = "t"
        o = OrderedDict(a=1)
        q = deque([1, 2, 3])
        p = P(1, 2)
        end = 0
    """)
    s = r.state_at_line(10)
    st = deref(s, var(s, "s"))
    assert st["k"] == "list" and st["cls"] == "Stack" and st["attrs"] == {"tag": {"v": "t"}}
    assert deref(s, var(s, "o"))["k"] == "dict"
    assert deref(s, var(s, "q")) == {"k": "list", "cls": "deque", "len": 3,
                                      "items": [{"v": 1}, {"v": 2}, {"v": 3}]}
    assert deref(s, var(s, "p"))["items"] == [{"v": 1}, {"v": 2}]


def test_inline_primitive_limits(trace_run):
    r = trace_run("""
        small = 2 ** 53
        big = 2 ** 53 + 1
        neg = -(10 ** 30)
        text = "x" * 1500
        nan = float("nan")
        inf = float("-inf")
        flag = True
        none = None
        end = 0
    """)
    s = r.state_at_line(9)
    assert var(s, "small") == {"v": 2 ** 53}
    assert var(s, "big") == {"v": str(2 ** 53 + 1), "t": "int", "len": 16}
    assert var(s, "neg")["v"] == str(-(10 ** 30)) and var(s, "neg")["t"] == "int"
    assert var(s, "text") == {"v": "x" * 1000, "len": 1500}
    assert var(s, "nan") == {"f": "nan"} and var(s, "inf") == {"f": "-inf"}
    assert var(s, "flag") == {"v": True} and var(s, "none") == {"v": None}
    # all payloads are strict JSON
    for blob in r.trace().db.execute("SELECT data FROM steps"):
        json.loads(__import__("zlib").decompress(blob[0]), parse_constant=_no_constant)


def _no_constant(name):
    raise AssertionError("non-standard JSON constant " + name)


def test_primitives_heap_mode(trace_run):
    src = """
        a = 5
        b = 5
        s = "hi"
        t = s
        f = 1.5
        flag = True
        end = 0
    """
    r = trace_run(src, primitives="heap")
    s = r.state_at_line(7)
    assert var(s, "a") == var(s, "b") and "r" in var(s, "a")
    assert deref(s, var(s, "a")) == {"k": "int", "v": 5}
    assert var(s, "s") == var(s, "t")
    assert deref(s, var(s, "s")) == {"k": "str", "v": "hi"}
    assert deref(s, var(s, "f")) == {"k": "float", "v": 1.5}
    assert var(s, "flag") == {"v": True}


def test_primitives_inline_mode_has_no_heap_for_them(trace_run):
    r = trace_run("a = 5\ns = 'x'\nend = 0\n")
    s = r.state_at_line(3)
    assert s["heap"] == {} and var(s, "a") == {"v": 5}


def test_global_frame_hides_modules_and_stdlib_names(trace_run):
    src = """
        import os
        import collections
        from math import sqrt
        from collections import Counter
        def mine():
            pass
        class Mine:
            pass
        x = 1
        end = 0
    """
    r = trace_run(src)
    names = list(r.state_at_line(10)["frames"][0]["vars"])
    assert names == ["mine", "Mine", "x"]
    r2 = trace_run(src, show_stdlib=True)
    names = list(r2.state_at_line(10)["frames"][0]["vars"])
    assert names == ["os", "collections", "sqrt", "Counter", "mine", "Mine", "x"]


def test_locals_in_definition_order_and_no_dunders(trace_run):
    r = trace_run("""
        def f(b, a):
            z = 1
            y = 2
            return z
        f(1, 2)
    """)
    state = r.state_at_line(3)
    assert list(state["frames"][-1]["vars"]) == ["b", "a", "z"]
    assert list(state["frames"][0]["vars"]) == ["f"]  # no __name__, __file__, __builtins__


def test_immutable_objects_are_encoded_once(trace_run):
    r = trace_run("""
        t = (1, [2, 3], "s")
        for i in range(5):
            i2 = i
        end = 0
    """)
    t = r.trace()
    oid = str(var(r.state_at_line(3), "t")["r"])
    appearances = 0
    for idx in range(t.count()):
        data = t.data(idx)
        if oid in data.get("hset", {}) or oid in data.get("heap", {}):
            appearances += 1
    assert appearances == 1  # keyframes are excluded: this program has fewer than 200 steps
    assert t.count() < 200


def test_keyframes_and_deltas_across_many_steps(trace_run):
    r = trace_run("""
        data = []
        for i in range(300):
            data.append([i, str(i)])
            if i % 7 == 0:
                data.pop(0)
        end = 0
    """)
    t = r.trace()
    assert t.count() > 800
    keyframes = [x["idx"] for x in t.rows() if x["keyframe"]]
    assert keyframes == list(range(0, t.count(), 200))
    expected = [i for i in range(300)]
    for _ in range(0, 300, 7):
        expected.pop(0)
    # the final state is rebuilt from the last keyframe plus its deltas
    last = t.state(t.count() - 1)
    data = deref(last, var(last, "data"))
    assert data["len"] == len(expected)
    assert [deref(last, x)["items"][0]["v"] for x in data["items"]] == expected[:100]
    # a step in the middle of a delta chain, rebuilt from its keyframe
    mid = t.steps_at(3, "line")[250]
    state = t.state(mid)
    assert deref(state, var(state, "data"))["len"] == 250 - len(range(0, 250, 7))
    assert var(state, "i") == {"v": 250}


def test_calls_table(trace_run):
    r = trace_run("""
        def inner(x):
            return [x]
        def outer():
            return inner(1)
        outer()
    """)
    calls = r.trace().calls()
    assert [(c["func"], c["parent"]) for c in calls] == [("<module>", 0), ("outer", 1), ("inner", 2)]
    assert calls[2]["ret"] == "<list>" and calls[1]["ret"] == "<list>"
    assert all(c["end_step"] is not None and c["end_step"] >= c["start_step"] for c in calls)
    assert calls[1]["line"] == 3


def test_main_module_behaves_like_a_script(trace_run):
    r = trace_run("""
        from __future__ import annotations
        import sys
        from dataclasses import dataclass
        @dataclass
        class P:
            x: int
        p = P(3)
        name = __name__
        arg = sys.argv[1:]
        first = sys.path[0]
        file_name = __file__
    """, user_args=["a", "-b"])
    t = r.trace()
    assert r.done["status"] == "ok"
    last = t.state(t.count() - 1)
    g = {k: v for k, v in last["frames"][0]["vars"].items()}
    assert g["name"] == {"v": "__main__"}
    assert deref(last, g["arg"])["items"] == [{"v": "a"}, {"v": "-b"}]
    assert g["first"] == {"v": r.root}
    assert g["file_name"] == {"v": r.entry}
    assert deref(last, g["p"])["attrs"] == {"x": {"v": 3}}


def test_oid_survives_while_the_object_is_alive_but_not_displayed(trace_run):
    r = trace_run("""
        def gen():
            seen = []
            for i in range(3):
                seen.append(i)
                yield i
        def outer():
            acc = []
            def inner(x):
                acc.append(x)
                return len(acc)
            return inner
        for v in gen():
            pass
        add = outer()
        add(1)
        add(2)
        add(3)
        inner = [1]
        big = [0] * 99 + [inner]
        del inner
        big.insert(0, 0)
        big.pop(0)
        end = 0
    """)
    t = r.trace()
    # generator local: the generator frame is only on the stack while it runs
    seen = {var(t.state(i), "seen", -1)["r"] for i in t.steps_at(4, "line")}
    assert len(t.steps_at(4, "line")) == 3 and len(seen) == 1
    # closure variable across calls of the inner function
    acc = {var(t.state(i), "acc", -1)["r"] for i in t.steps_at(9, "line")}
    assert len(t.steps_at(9, "line")) == 3 and len(acc) == 1
    # a list item that moves beyond the preview limit and comes back
    before = deref(r.state_at_line(20), var(r.state_at_line(20), "big"))["items"][99]
    after_state = r.state_at_line(23)
    assert deref(after_state, var(after_state, "big"))["items"][99] == before


CAUGHT = """
    class CM:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
    def with_raise():
        with CM():
            raise KeyError(1)
    def fin_raise():
        try:
            raise ValueError(2)
        finally:
            cleanup = 1
    def fin_caller():
        try:
            fin_raise()
        except ValueError:
            pass
    def safe():
        try:
            raise OSError("x")
        except OSError:
            pass
        return 5
    class It:
        def __iter__(self):
            return self
        def __next__(self):
            raise StopIteration
    class P:
        @property
        def p(self):
            raise AttributeError("no")
    fin_caller()
    list(It())
    hasattr(P(), "p")
    safe()
    try:
        with_raise()
    except KeyError:
        pass
    fin_raise()
"""


def test_caught_flag_for_finally_with_and_library_catches(trace_run):
    r = trace_run(CAUGHT)
    t = r.trace()
    by_type = {}
    for e in t.exceptions():
        by_type.setdefault(e["type"], []).append(e["caught"])
    assert by_type["ValueError"] == [1, 1, 0, 0, 0]  # last run: fin_raise, module, uncaught
    assert by_type["KeyError"] == [1, 1]
    assert by_type["StopIteration"] == [1]       # list() swallowed it
    assert by_type["AttributeError"] == [1]      # hasattr() swallowed it
    assert by_type["OSError"] == [1]
    calls = {}
    for c in t.calls():
        calls.setdefault(c["func"], []).append(c)
    # frames that unwind with an exception have no return value
    assert [c["ret"] for c in calls["with_raise"]] == [None]
    assert [c["ret"] for c in calls["fin_raise"]] == [None, None]
    assert [c["ret"] for c in calls["safe"]] == ["5"]
    for name in ("with_raise", "fin_raise"):
        for c in calls[name]:
            frame = t.state(c["end_step"])["frames"][-1]
            assert "ret" not in frame
    safe = t.state(calls["safe"][0]["end_step"])["frames"][-1]
    assert safe["ret"] == {"v": 5}


def test_exception_messages_never_run_user_code(trace_run):
    r = trace_run("""
        class K:
            def __repr__(self):
                print("SIDE EFFECT")
                return "K"
        try:
            {}[K()]
        except KeyError:
            pass
        try:
            raise ValueError("plain", 3)
        except ValueError:
            pass
    """)
    t = r.trace()
    assert t.output() == []
    messages = [e["message"] for e in t.exceptions()]
    assert messages == ["<K>", "('plain', 3)"] or messages == ["<K>", "plain, 3"]


def test_garbage_cycles_and_off_screen_removals_are_released(trace_run):
    r = trace_run("""
        import gc
        class Node:
            deleted = 0
            def __del__(self):
                Node.deleted += 1
        for i in range(300):
            a = Node()
            b = Node()
            a.other = b
            b.other = a
        del a, b
        gc.collect()
        print("cycles", Node.deleted)
        class Item:
            def __del__(self):
                print("del")
        def make():
            box = [Item()]
            def pop():
                box.pop()
            return pop
        pop = make()
        pop()
        print("after pop")
    """)
    assert r.done["status"] == "ok"
    assert [o[2] for o in r.trace().output()] == ["cycles 600\n", "del\n", "after pop\n"]


def test_class_change_is_re_encoded(trace_run):
    r = trace_run("""
        class A: pass
        class B: pass
        o = A()
        o.x = 1
        o.__class__ = B
        end = 0
    """)
    state = r.state_at_line(6)
    assert deref(state, var(state, "o"))["cls"] == "B"


def test_library_catch_after_an_earlier_handled_exception_is_caught_while_running(start):
    r = start("""
        class P:
            @property
            def p(self):
                raise AttributeError("no")
        try:
            raise KeyError(1)
        except KeyError:
            pass
        hasattr(P(), "p")
        x = 0
        for i in range(1000):
            x += i
    """, limit=80)
    r.until("limit_reached")
    caught = {e["type"]: e["caught"] for e in r.trace().exceptions()}
    assert caught == {"KeyError": 1, "AttributeError": 1}
    r.send({"t": "stop"})
    r.drive()


def test_generator_that_caught_an_exception_still_returns_yielded_values(trace_run):
    r = trace_run("""
        def sub():
            yield 1
        def outer():
            try:
                raise KeyError(1)
            except KeyError:
                pass
            yield from sub()
            yield 2
        g = outer()
        a = next(g)
        b = next(g)
    """)
    t = r.trace()
    rets = [c["ret"] for c in t.calls() if c["func"] == "outer"]
    assert rets == ["1", "2"]
    assert {e["caught"] for e in t.exceptions()} == {1}
    assert t.exceptions()[0]["type"] == "KeyError"


def test_garbage_cycles_through_bound_methods_closures_and_local_classes(trace_run):
    r = trace_run("""
        import gc
        class Tracked:
            deleted = 0
            def __del__(self):
                Tracked.deleted += 1
            def method(self):
                pass
        for i in range(100):
            t = Tracked()
            t.cb = t.method
        del t
        gc.collect()
        print("bound", Tracked.deleted)
        Tracked.deleted = 0
        def solve():
            data = Tracked()
            def dfs(k):
                return data if k == 0 else dfs(k - 1)
            return dfs(2) is data
        for i in range(50):
            solve()
        gc.collect()
        print("closure", Tracked.deleted)
        Tracked.deleted = 0
        def local_class():
            class Local(Tracked):
                pass
            return Local()
        for i in range(50):
            local_class()
        gc.collect()
        print("local", Tracked.deleted)
    """)
    assert r.done["status"] == "ok"
    assert [o[2] for o in r.trace().output()] == ["bound 100\n", "closure 50\n", "local 50\n"]


UNWIND = {
    "yield_from": """
        def sub():
            yield 1
            raise ValueError("x")
        def outer():
            yield from sub()
        g = outer()
        next(g)
        next(g)
    """,
    "await": """
        import asyncio
        async def inner():
            await asyncio.sleep(0)
            raise ValueError("x")
        async def outer():
            await inner()
        asyncio.run(outer())
    """,
    "throw": """
        def gen():
            yield 1
            yield 2
        g = gen()
        next(g)
        g.throw(KeyError("x"))
    """,
}


def test_exceptions_unwinding_through_generators_and_coroutines_stay_uncaught(trace_run):
    for name, source in UNWIND.items():
        r = trace_run(source)
        t = r.trace()
        assert r.done["status"] == "exception", name
        rows = [e for e in t.exceptions() if e["type"] in ("ValueError", "KeyError")]  # not asyncio internals
        assert rows and {e["caught"] for e in rows} == {0}, (name, rows)
        for c in t.calls():
            if c["func"] in ("sub", "outer", "inner", "gen") and c["end_step"] is not None:
                if c["ret"] is None and t.state(c["end_step"])["frames"][-1]["name"] == c["func"]:
                    assert "ret" not in t.state(c["end_step"])["frames"][-1], (name, c)


def test_caught_exception_does_not_keep_its_frames_alive(trace_run):
    r = trace_run("""
        class D:
            n = 0
            def __del__(self):
                D.n += 1
        def fail():
            big = D()
            raise ValueError("x")
        try:
            fail()
        except ValueError:
            pass
        print("freed", D.n)
    """)
    assert [o[2] for o in r.trace().output()] == ["freed 1\n"]


def test_tracer_state_never_keeps_garbage_cycles_alive(trace_run):
    r = trace_run("""
        import gc
        import sys
        class Cycle:
            n = 0
            def __init__(self):
                self.me = self
                self.out = sys.stdout  # reaches the tracer's Writer
            def __del__(self):
                Cycle.n += 1
        def fail():
            raise ValueError("x")
        def gen():
            local = [1]
            yield local
            yield local
        def writer():
            w = sys.stdout  # the object is alive but only the local is dropped: it gets searched
            r = input
        try:
            fail()
        except ValueError as e:
            err = e  # keeps the traceback and its frames, which reach the trace function
        g = gen()
        next(g)
        writer()
        for i in range(50):
            Cycle()
        gc.collect()
        print("collected", Cycle.n)
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["collected 50\n"]


def test_caught_exception_bound_to_a_name_is_freed_at_once(trace_run):
    r = trace_run("""
        class R:
            n = 0
            def __del__(self):
                R.n += 1
        def g():
            r = R()
            raise ValueError("x")
        try:
            g()
        except ValueError as e:
            print("caught", e)
        print("module", R.n)
        def h():
            try:
                g()
            except ValueError as e:
                err = e
                del err
            print("function", R.n)
        h()
    """)
    assert [o[2] for o in r.trace().output()] == ["caught x\n", "module 1\n", "function 2\n"]


def test_local_classes_and_what_they_reach_are_collected(trace_run):
    r = trace_run("""
        import gc
        import weakref
        class Big:
            n = 0
            def __del__(self):
                Big.n += 1
        refs = []
        def make():
            big = Big()
            class Holder:
                def get(self):
                    return big
            refs.append(weakref.ref(Holder))
            return Holder()
        for i in range(30):
            make()
        for i in range(2000):
            pass
        gc.collect()
        print(Big.n, sum(1 for x in refs if x() is not None))
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["30 0\n"]


def test_opaque_objects_never_run_user_code(trace_run):
    r = trace_run("""
        import functools
        import types
        calls = []
        class Hostile:
            def __repr__(self):
                calls.append("repr")
                print("SIDE EFFECT")
                return "x"
        ns = types.SimpleNamespace(k=Hostile())
        p = functools.partial(print, Hostile())
        inner = types.SimpleNamespace(box=[Hostile()])
        end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok", r.stderr
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "calls"))["items"] == []
    assert t.output() == []
    assert deref(last, var(last, "ns"))["k"] == "opaque"


def test_garbage_cycles_through_long_containers_are_released(trace_run):
    r = trace_run("""
        import gc
        class Node:
            deleted = 0
            def __init__(self):
                self.items = [0] * 2000
                self.items.append(self)
            def __del__(self):
                Node.deleted += 1
        for i in range(20):
            Node()
        for i in range(3000):
            pass
        gc.collect()
        print("deleted", Node.deleted)
    """)
    assert [o[2] for o in r.trace().output()] == ["deleted 20\n"]


def test_objects_nothing_references_any_more_are_released_at_the_next_step(trace_run):
    r = trace_run("""
        class Rec:
            n = 0
            def __del__(self):
                Rec.n += 1
        recs = [Rec() for i in range(300)]
        for r in recs:
            pass
        r = None
        recs = None
        print("list", Rec.n)
        Rec.n = 0
        def gen():
            local = [Rec()]
            yield local
        keep = [Rec() for i in range(300)]
        g = gen()
        next(g)
        for i in range(40):
            pass
        del g
        print("generator", Rec.n)
    """, preview=400)
    assert [o[2] for o in r.trace().output()] == ["list 300\n", "generator 1\n"]


def test_deltas_hold_only_what_changed(trace_run):
    r = trace_run("""
        def f():
            y = 1
            y = 2
            return y
        data = [1, 2, 3]
        x = 0
        for i in range(3):
            x = i
        f()
        tmp = [9]
        del tmp
        end = 0
    """)
    t = r.trace()
    assert t.count() < 200
    data_oid = str(var(r.state_at_line(6), "data")["r"])
    tmp_oid = var(r.state_at_line(11), "tmp")["r"]
    deltas = [t.data(i) for i in range(1, t.count())]
    after_first = r.step_at_line(6) + 1  # data is first sent by the step that follows its assignment
    assert all(data_oid not in t.data(i).get("hset", {}) for i in range(after_first, t.count()))
    call = [c for c in t.calls() if c["func"] == "f"][0]
    rows = {x["idx"]: x for x in t.rows()}
    for i in range(1, t.count()):
        d, row = t.data(i), rows[i]
        in_f = row["call_id"] == call["id"] and row["event"] == EVENTS["line"]
        if in_f:
            assert set(d.get("fset", {})) == {str(call["id"])}, i
        if row["depth"] == rows[i - 1]["depth"] and row["call_id"] == rows[i - 1]["call_id"]:
            assert "frames" not in d, i  # same stack as the previous step
    assert [d["hdel"] for d in deltas if "hdel" in d] == [[tmp_oid]]


def test_huge_int_length_is_exact(trace_run):
    r = trace_run("""
        big = 10 ** 5000 - 1
        neg = -(10 ** 5000)
        other = 3 ** 10000
        near = 10 ** 5000 + 7
        end = 0
    """)
    s = r.state_at_line(5)
    assert var(s, "big")["len"] == 5000 and var(s, "big")["t"] == "int"
    assert var(s, "neg")["len"] == 5002 and var(s, "neg")["t"] == "int"
    assert var(s, "other")["len"] == 4772  # not a power of ten: floor(10000 * log10(3)) + 1
    assert var(s, "near")["len"] == 5001


def test_call_event_shows_the_arguments(trace_run):
    r = trace_run("""
        def f(a, b):
            return a
        f(3, "x")
    """)
    t = r.trace()
    call = [c for c in t.calls() if c["func"] == "f"][0]
    step = [x["idx"] for x in t.rows() if x["event"] == 0 and x["call_id"] == call["id"]][0]
    frame = t.state(step)["frames"][-1]
    assert frame["name"] == "f" and frame["vars"] == {"a": {"v": 3}, "b": {"v": "x"}}


def test_locals_of_a_returned_function_are_released_at_the_next_step(trace_run):
    r = trace_run("""
        class D:
            n = 0
            def __del__(self):
                D.n += 1
        def f(a, b):
            big = D()
            return a
        f(3, "x")
        print("freed", D.n)
    """)
    assert [o[2] for o in r.trace().output()] == ["freed 1\n"]


def test_weakrefs_never_run_user_code(trace_run):
    r = trace_run("""
        import weakref
        class H:
            @property
            def __name__(self):
                print("SIDE EFFECT")
                return "h"
        h = H()
        w = weakref.ref(h)
        p = weakref.proxy(h)
        def f():
            pass
        c = weakref.proxy(f)
        end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok", r.stderr
    assert t.output() == []
    last = t.state(t.count() - 1)
    reprs = [deref(last, var(last, name))["repr"] for name in ("w", "p", "c")]
    # only the type name, which differs between versions (weakref, weakproxy on 3.9)
    types = (weakref.ReferenceType, weakref.ProxyType, weakref.CallableProxyType)
    assert reprs == ["<%s>" % t.__name__ for t in types]
    assert all("0x" not in x for x in reprs)


def test_opaque_object_holding_a_long_list_is_not_repred(trace_run):
    r = trace_run("""
        import types
        ns = types.SimpleNamespace(data=list(range(5000)))
        end = 0
    """)
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "ns"))["repr"] == "<SimpleNamespace>"


def test_a_long_dropped_chain_is_freed_in_linear_time(trace_run):
    r = trace_run("""
        class Node:
            n = 0
            def __del__(self):
                Node.n += 1
        # not traced: exec code is not a user file, and Node has no traced __init__
        exec("h = None\\nfor i in range(20000):\\n    n = Node()\\n    n.next = h\\n    h = n\\nn = None")
        h = None
        print("freed", Node.n)
    """)
    start = time.perf_counter()
    r.drive()
    assert time.perf_counter() - start < 3  # quadratic freeing needs about 10 s
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["freed 20000\n"]


def test_objects_held_by_a_hidden_holder_are_released_by_the_periodic_check(trace_run):
    r = trace_run("""
        import types
        class Rec:
            n = 0
            def __del__(self):
                Rec.n += 1
        pool = [Rec() for i in range(1000)]
        hold = types.SimpleNamespace(items=pool)
        del pool
        for i in range(500):
            pass
        hold.items = None
        for i in range(3000):
            pass
        print("freed", Rec.n)
    """, preview=1000)
    assert [o[2] for o in r.trace().output()] == ["freed 1000\n"]


def test_tracer_objects_are_not_searched_for_garbage(trace_run):
    r = trace_run("""
        import gc
        import sys
        class Cycle:
            n = 0
            def __init__(self, thing):
                self.me = self
                self.thing = thing
            def __del__(self):
                Cycle.n += 1
        for i in range(20):
            Cycle(sys.stdout.write)  # bound method of a tracer object
        for i in range(20):
            Cycle(sys.getrecursionlimit)  # function defined by the tracer
        for i in range(20):
            Cycle(sys._getframe(1))  # frame of the tracer's run.py
        gc.collect()
        print("collected", Cycle.n)
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["collected 60\n"]


def test_garbage_cycles_larger_than_one_sweep_chunk_are_released(trace_run):
    r = trace_run("""
        import gc
        class Node:
            deleted = 0
            def __init__(self):
                self.prev = self.next = None
            def __del__(self):
                Node.deleted += 1
        head = tail = Node()
        for i in range(400):
            n = Node()
            n.prev = tail
            tail.next = n
            tail = n
        head = tail = n = None
        for i in range(3000):
            pass
        gc.collect()
        print("deleted", Node.deleted)
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["deleted 401\n"]


def test_objects_that_intercept_class_never_run_user_code(trace_run):
    r = trace_run("""
        import gc
        import types
        class Bad:
            def __getattribute__(self, name):
                if name == "__dict__":
                    return object.__getattribute__(self, name)
                print("GETATTRIBUTE", name)
                raise RuntimeError(name)
        class Cycle:
            def __init__(self):
                self.me = self
                self.bad = Bad()
        keep = types.SimpleNamespace(h=types.SimpleNamespace(x=Bad()), cycle=Cycle())
        for i in range(100):
            pass
        keep.h = None
        keep.cycle = None
        for i in range(100):
            pass
        gc.collect()
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().output() == []


def test_class_metadata_is_read_without_running_metaclass_code(trace_run):
    r = trace_run("""
        class Meta(type):
            def __getattribute__(cls, name):
                if name in ("__module__", "__name__", "__qualname__", "__bases__", "__mro__"):
                    print("META RAN", name)
                return type.__getattribute__(cls, name)
        class Props(type):
            @property
            def __module__(cls):
                print("USER PROPERTY RAN")
                return "x"
            @property
            def __name__(cls):
                print("USER NAME RAN")
                return "x"
        class C(metaclass=Meta):
            pass
        class D(metaclass=Props):
            pass
        c = C()
        d = D()
        keep = [C(), C(), D()]
        for i in range(40):
            pass
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().output() == []


def test_opaque_objects_show_their_current_state_at_every_step(trace_run):
    r = trace_run("""
        import array
        import types
        ba = bytearray(b"abc")
        arr = array.array("i", [1, 2])
        ns = types.SimpleNamespace(a=1, items=[1])
        ba[0] = 65
        arr.append(3)
        ns.a = 2
        ns.items.append(2)
        x = 1
        y = 2
    """)
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "ba"))["repr"] == "bytearray(b'Abc')"
    assert deref(last, var(last, "arr"))["repr"] == "array('i', [1, 2, 3])"
    ns = deref(last, var(last, "ns"))
    assert ns["attrs"]["a"] == {"v": 2} and ns["repr"] == "<SimpleNamespace>"
    # the step right after each change already shows it
    after = t.state(t.steps_at(8, "line")[0])
    assert deref(after, var(after, "ba"))["repr"] == "bytearray(b'Abc')"


def test_hostile_objects_reached_before_any_user_instance_never_run_user_code(trace_run):
    r = trace_run("""
        import types
        class Bad:
            def __getattribute__(self, name):
                if name == "__dict__":
                    return object.__getattribute__(self, name)
                print("GETATTRIBUTE", name)
                raise RuntimeError(name)
        glob = Bad()
        ns = types.SimpleNamespace(x=Bad())
        for i in range(50):
            pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().output() == []


HIDDEN_HOLDER = """
    import types
    class Rec:
        n = 0
        def __del__(self):
            Rec.n += 1
    pool = [Rec() for i in range(1000)]
    hold = types.SimpleNamespace(items=pool)
    del pool
    %s
    hold.items = None
    print("freed", Rec.n)
"""


def test_a_holder_that_dies_soon_after_retention_frees_its_objects_at_once(trace_run):
    r = trace_run(HIDDEN_HOLDER % "a = 1\n    b = 2", preview=1000)
    assert [o[2] for o in r.trace().output()] == ["freed 1000\n"]


def test_a_holder_that_dies_after_the_young_window_is_found_by_the_periodic_sweep_later(trace_run):
    # the 16 steps of rechecks are over: the objects wait for the periodic sweep (TDD 4.5)
    r = trace_run(HIDDEN_HOLDER % "for i in range(12):\n        pass", preview=1000)
    freed = int(r.trace().output()[0][2].split()[1])
    assert freed < 1000


def test_objects_are_released_within_the_documented_delay_among_other_retained_data(trace_run):
    r = trace_run("""
        import types
        class Rec:
            n = 0
            def __del__(self):
                Rec.n += 1
        pool = [Rec() for i in range(1000)]
        others = [[0] * 100 for i in range(1000)]
        hold = types.SimpleNamespace(pool=pool, others=others)
        pool = others = None
        for i in range(50):
            pass
        hold.pool = None
        for i in range(1500):  # 3000 steps: the release needs 1400-2800 after the drop (TDD 4.5)
            pass
        print("freed", Rec.n)
    """, preview=1000)
    assert [o[2] for o in r.trace().output()] == ["freed 1000\n"]


def test_heap_holds_only_objects_reachable_from_the_frames(trace_run):
    r = trace_run("""
        import types
        a = [1, 2]
        ns = types.SimpleNamespace(data=a)
        del a
        end = 0
    """)
    t = r.trace()
    last = t.state(t.count() - 1)
    assert set(last["heap"]) == {str(var(last, "ns")["r"])}


def test_opaque_objects_never_run_user_code_after_construction(trace_run):
    def run(repr_body):
        return trace_run("""
            import types
            calls = []
            class Hostile:
                def __repr__(self):
                    %s
                    return "x"
            ns = types.SimpleNamespace(a=1, items=[], data=[1])
            ns.k = Hostile()
            ns.items.append(Hostile())
            ns.data.append(Hostile())
            ns.a = Hostile()
            for i in range(60):
                pass
        """ % repr_body)

    loud = run('calls.append("repr"); print("USER REPR RAN")')
    quiet = run("pass")
    assert loud.done["status"] == "ok", loud.stderr
    assert loud.trace().output() == []
    # a program whose repr did run would have more steps than one where it is silent
    assert loud.trace().count() == quiet.trace().count()
    t = loud.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "calls"))["items"] == []


def test_finalizers_of_dead_hidden_objects_run_before_the_end_of_the_trace(trace_run):
    r = trace_run("""
        class Node:
            def __init__(self):
                self.v = 1
            def __del__(self):
                print("del")
        def build():
            global nodes
            nodes = [Node() for i in range(150)]
            for n in nodes:
                pass
        build()
        for i in range(30):
            pass
        nodes.clear()
        print("cleared")
    """, preview=100)
    assert r.done["status"] == "ok", r.stderr
    out = "".join(o[2] for o in r.trace().output())
    assert out.count("del") == 150
    assert out.endswith("cleared\n") or "cleared" in out


def test_function_qualnames(trace_run):
    r = trace_run("""
        def outer():
            def inner():
                pass
            return inner
        class K:
            def method(self):
                pass
        f = outer()
        m = K.method
        end = 0
    """)
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "f"))["qualname"] == "outer.<locals>.inner"
    assert deref(last, var(last, "m"))["qualname"] == "K.method"


def test_an_ordereddict_shows_its_own_order_after_move_to_end(trace_run):
    r = trace_run("""
        from collections import OrderedDict
        q = OrderedDict([("banana", 1), ("apple", 2), ("pear", 3)])
        before = 0
        q.move_to_end("banana")
        after = 0
        q.move_to_end("pear", last=False)
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    order = {}
    for line in (4, 6, 7):
        s = r.state_at_line(line)
        d = deref(s, var(s, "q"))
        assert d["cls"] == "OrderedDict" and d["len"] == 3
        order[line] = [[k["v"], v["v"]] for k, v in d["entries"]]
    assert order[4] == [["banana", 1], ["apple", 2], ["pear", 3]]
    assert order[6] == [["apple", 2], ["pear", 3], ["banana", 1]]
    assert order[7] == [["pear", 3], ["apple", 2], ["banana", 1]]
    assert var(r.state_at_line(4), "q") == var(r.state_at_line(7), "q")  # the same object


def test_an_ordereddict_with_keys_that_run_hooks_is_not_iterated_and_claims_no_order(trace_run):
    r = trace_run("""
        from collections import OrderedDict
        calls = []
        class K:
            def __init__(self, n):
                self.n = n
            def __hash__(self):
                calls.append("hash")
                return self.n
            def __eq__(self, other):
                calls.append("eq")
                return self is other
        a, b = K(1), K(2)
        q = OrderedDict([(a, 1), (b, 2)])
        q.move_to_end(a)
        n0 = len(calls)
        x = 1
        y = 2
        n1 = len(calls)
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    s = r.state_at_line(19)
    d = deref(s, var(s, "q"))
    assert d["len"] == 2 and d["entries"] == []  # no order is claimed
    assert var(s, "n0") == var(s, "n1") and var(s, "n0")["v"] > 0  # the snapshots called no hook


def test_a_comprehension_variable_gives_no_warning_and_the_right_output(trace_run):
    # Multi-line comprehensions: a step runs while the variable is bound, in a module, a class body,
    # an except handler and a function.
    r = trace_run("""
        class Rec:
            pass
        pool = [Rec() for i in range(50)]
        xs = [
            i * 2
            for i in range(3)
        ]
        class C:
            zs = [
                k * 3
                for k in range(3)
            ]
        try:
            raise ValueError
        except ValueError:
            caught = [
                m + 1
                for m in range(3)
            ]
        def f():
            return [
                w * 4
                for w in range(3)
            ]
        for n in range(40):
            pass
        print(len(pool), xs, C.zs, caught, f())
    """, preview=400)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["50 [0, 2, 4] [0, 3, 6] [1, 2, 3] [0, 4, 8]\n"]
    assert r.stderr == ""
    t = r.trace()
    for idx in range(t.steps_at(4, "line")[0], t.count()):  # from the first comprehension on: pool is never lost
        state = t.state(idx)
        assert "pool" in state["frames"][0]["vars"], idx
        assert str(state["frames"][0]["vars"]["pool"]["r"]) in state["heap"], idx


def test_the_loop_variable_of_a_module_level_comprehension_is_never_shown_with_a_wrong_value(trace_run):
    r = trace_run("""
        def g(x):
            return x
        xs = [
            g(i)
            for i in range(2)
        ]
    """)
    s = r.state_at_line(2, nth=1)  # inside g, called from the comprehension for i = 1
    shown = [(comp(f) or f["vars"])["i"] for f in s["frames"] if "i" in (comp(f) or f["vars"])]
    # On the builds with LOCALS_WRITE_BACK_BUG reading the variable would overwrite it: it is not shown.
    assert shown == ([] if LOCALS_WRITE_BACK_BUG else [{"v": 1}])
    if SHOWS_COMPREHENSION_VARIABLES:  # the variable of the comprehension is not one of the global frame's own
        assert "i" not in own(s["frames"][0]) and comp(s["frames"][0]) == {"i": {"v": 1}}


def comp(frame):
    """The comprehension variables of a frame, by name: the vars keys that start with the comprehension prefix."""
    return {k[len("comp:"):]: v for k, v in frame["vars"].items() if k.startswith("comp:")}


def own(frame):
    """The frame's own variables."""
    return {k: v for k, v in frame["vars"].items() if not k.startswith("comp:")}


def comprehension_states(r, first, last):
    """The state of every step whose line is between first and last (a comprehension and its callees)."""
    t = r.trace()
    return [(idx, t.state(idx)) for idx in range(t.count()) if first <= t.row(idx)["line"] <= last]


def test_a_module_comprehension_keeps_every_global_and_object_and_resends_nothing(trace_run):
    # The shape of the trap program: globals, a mutable default and comprehensions at module level.
    r = trace_run("""
        def add(x, target=[]):
            target.append(x)
            return target
        r1 = add(1)
        r2 = add(2)
        funcs = [lambda i=i: i * 10 for i in range(3)]
        late = [
            lambda: i * 10
            for i in range(3)
        ]
        print([f() for f in funcs], [f() for f in late])
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    start = t.steps_at(7, "line")[0]  # r1 and r2 are bound: they and their object stay to the end
    kept = {var(t.state(start), "r1", 0)["r"]}
    inside = comprehension_states(r, 7, 12)
    assert len(inside) > 10
    for idx, s in inside:
        assert {"add", "r1", "r2"} <= set(own(s["frames"][0])), idx
        assert kept <= {int(k) for k in s["heap"]}, idx
        data = t.data(idx)
        assert not kept & set(data.get("hdel", [])), idx  # nothing that is alive leaves the heap...
        assert not kept & {int(k) for k in data.get("hset", {})}, idx  # ...and what did not change is not sent again
    if SHOWS_COMPREHENSION_VARIABLES:  # the variable is listed apart from the global frame's own
        assert {comp(s["frames"][0])["i"]["v"] for idx, s in inside if "i" in comp(s["frames"][0])} == {0, 1, 2}
        assert all("i" not in own(s["frames"][0]) for idx, s in inside)


def test_a_comprehension_variable_that_shadows_a_global_leaves_the_global_alone(trace_run):
    r = trace_run("""
        i = 100
        xs = [
            i * 2
            for i in range(3)
        ]
        end = i
    """)
    assert r.done["status"] == "ok", r.stderr
    for idx, s in comprehension_states(r, 3, 4):
        assert own(s["frames"][0])["i"] == {"v": 100}, idx
    if SHOWS_COMPREHENSION_VARIABLES:
        states = comprehension_states(r, 3, 4)
        seen = [comp(s["frames"][0])["i"]["v"] for idx, s in states if comp(s["frames"][0])]  # never the global's 100
        assert seen and set(seen) == {0, 1, 2}


def test_a_class_body_comprehension_keeps_the_class_namespace(trace_run):
    r = trace_run("""
        class Prova:
            base = 10
            valori = [1, 2, 3]
            ok = [v + 1 for v in valori]
            try:
                lista2 = [v + base for v in valori]
            except NameError as e:
                lista2 = "NameError"
        print(Prova.ok, Prova.lista2)
    """)
    assert r.done["status"] == "ok", r.stderr
    inside = comprehension_states(r, 4, 7)
    assert len(inside) >= 8
    for idx, s in inside:
        body = s["frames"][1]
        assert body["name"] == "Prova" and {"base", "valori"} <= set(own(body)), idx
    if SHOWS_COMPREHENSION_VARIABLES:
        assert any(comp(s["frames"][1]).get("v") == {"v": 2} for idx, s in inside)
        assert all("v" not in own(s["frames"][1]) for idx, s in inside)


def test_a_function_keeps_its_own_variable_while_a_comprehension_variable_has_the_same_name(trace_run):
    r = trace_run("""
        def f(lista):
            x = 100
            doppi = [
                x * 2
                for x in lista
            ]
            dizionario = {k: x for k in lista}
            return doppi, dizionario, x
        f([1, 2, 3])
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    states = [[f for f in s["frames"] if f["name"] == "f"] for idx, s in comprehension_states(r, 4, 7)]
    states = [s[0] for s in states if s]  # the frame of f (3.9 to 3.11 have a frame of their own for a comprehension)
    assert len(states) >= 8
    for f in states:  # the function's x is 100 for the whole comprehension
        if "x" in own(f):
            assert own(f)["x"] == {"v": 100}
    if INLINED_COMPREHENSIONS:
        assert sorted({comp(f)["x"]["v"] for f in states if "x" in comp(f)}) == [1, 2, 3]
        assert all(own(f)["x"] == {"v": 100} for f in states)  # also while the loop variable is bound
    assert not any(comp(f) for f in t.state(t.count() - 1)["frames"])  # nothing is left once they ran


COMPREHENSION_ORDER_PROGRAM = """
pairs = [(x, y) for x in range(2) for y in "ab"]
nested = [[(j, i) for j in range(2)] for i in range(2)]
class C:
    grid = [(p, q) for p in range(2) for q in range(2)]
def f(y):
    return [(x, y) for x in range(2) for y in "ab"]
f(0)
"""


def comprehension_orders(r):
    """Every list of comprehension variable names, in the order of the vars keys, that some frame shows."""
    t = r.trace()
    orders = []
    for idx in range(t.count()):
        for frame in t.state(idx)["frames"]:
            names = [k[len("comp:"):] for k in frame["vars"] if k.startswith("comp:")]
            if names and (frame["name"], names) not in orders:
                orders.append((frame["name"], names))
    return orders


def test_comprehension_variables_come_in_the_order_of_the_code_whatever_the_hash_seed(trace_run, monkeypatch):
    seen = []
    for seed in ("1", "2", "3", "4", "5"):
        monkeypatch.setenv("PYTHONHASHSEED", seed)
        r = trace_run(COMPREHENSION_ORDER_PROGRAM)
        assert r.done["status"] == "ok", r.stderr
        seen.append(comprehension_orders(r))
    assert all(orders == seen[0] for orders in seen), seen
    if SHOWS_COMPREHENSION_VARIABLES:  # the outer loop variable first, on a module, a class and a function frame
        orders = seen[0]
        for frame_name, names in (("<module>", ["x", "y"]), ("<module>", ["i", "j"]), ("C", ["p", "q"]),
                                  ("f", ["x", "y"])):
            assert (frame_name, names) in orders, orders
        assert not [o for o in orders if o[1] in (["y", "x"], ["j", "i"], ["q", "p"])], orders


def exc_view(s, name):
    """The attrs of the exception instance held by the variable `name`, with the references followed one level."""
    o = deref(s, var(s, name))
    assert o["k"] == "instance"
    return o["attrs"]


def test_a_user_exception_shows_args_and_its_cause(trace_run):
    r = trace_run("""
        class ErroreConfig(Exception):
            def __init__(self, chiave):
                super().__init__("manca " + chiave)
                self.chiave = chiave
        def leggi(cfg, k):
            try:
                return cfg[k]
            except KeyError as e:
                raise ErroreConfig(k) from e
        try:
            leggi({"a": 1}, "b")
        except ErroreConfig as err:
            causa = err.__cause__
            seen = 1
    """)
    s = r.state_at_line(14)
    attrs = exc_view(s, "err")
    assert list(attrs) == ["args", "chiave", "__cause__"]  # raise ... from e hides the context, as Python prints
    assert deref(s, attrs["args"]) == {"k": "tuple", "items": [{"v": "manca b"}], "len": 1}
    assert attrs["chiave"] == {"v": "b"}
    cause = deref(s, attrs["__cause__"])
    assert cause["k"] == "opaque" and cause["repr"] == "KeyError('b')"
    assert attrs["__cause__"] == var(s, "causa")  # the same object


def test_a_user_exception_shows_the_context_only_when_python_prints_it(trace_run):
    r = trace_run("""
        class E(Exception):
            pass
        try:
            try:
                1 / 0
            except ZeroDivisionError:
                raise E("durante")
        except E as dopo:
            a = 1
        try:
            try:
                1 / 0
            except ZeroDivisionError:
                raise E("muto") from None
        except E as muto:
            b = 1
        try:
            raise E()
        except E as solo:
            c = 1
    """)
    s = r.state_at_line(9)
    attrs = exc_view(s, "dopo")
    assert list(attrs) == ["args", "__context__"]  # implicit chaining: the context is printed
    assert deref(s, attrs["__context__"])["repr"] == "ZeroDivisionError('division by zero')"
    s = r.state_at_line(16)
    assert list(exc_view(s, "muto")) == ["args"]  # from None: neither
    s = r.state_at_line(20)
    solo = exc_view(s, "solo")
    assert list(solo) == ["args"] and deref(s, solo["args"])["items"] == []


def test_a_user_exception_is_read_without_running_user_code(trace_run):
    r = trace_run("""
        log = []
        class E(Exception):
            def __getattribute__(self, name):
                log.append(name)
                return object.__getattribute__(self, name)
            @property
            def args_view(self):
                log.append("property")
                return 1
        try:
            try:
                1 / 0
            except ZeroDivisionError as z:
                raise E("x") from z
        except E as e:
            n = len(log)
            after = len(log)
            end = 0
    """)
    s = r.state_at_line(18)
    assert var(s, "n") == {"v": 0} and var(s, "after") == {"v": 0}  # the encoding of `e` at every step ran nothing
    assert list(exc_view(s, "e")) == ["args", "__cause__"]


def test_a_user_exception_shows_args_and_cause_that_are_assigned_later(trace_run):
    r = trace_run("""
        class E(Exception):
            pass
        e = E("a")
        e.args = ("b", 2)
        e.__cause__ = KeyError("k")
        e.__cause__ = None
        end = 0
    """)
    before, after = r.state_at_line(4), r.state_at_line(5)
    items = [deref(s, exc_view(s, "e")["args"])["items"] for s in (before, after)]
    assert items == [[{"v": "a"}], [{"v": "b"}, {"v": 2}]]
    s = r.state_at_line(6)
    assert list(exc_view(s, "e")) == ["args", "__cause__"]
    assert deref(s, exc_view(s, "e")["__cause__"])["repr"] == "KeyError('k')"
    assert list(exc_view(r.state_at_line(7), "e")) == ["args"]  # __cause__ is None again


def test_a_library_exception_is_still_an_opaque_object(trace_run):
    r = trace_run("""
        try:
            {}["x"]
        except KeyError as k:
            seen = 1
    """)
    k = deref(r.state_at_line(4), var(r.state_at_line(4), "k"))
    assert k["k"] == "opaque" and k["repr"] == "KeyError('x')"


def test_the_class_cell_is_not_in_the_namespace_dict_and_the_class_body_returns_none(trace_run):
    r = trace_run("""
        class Meta(type):
            def __new__(mcs, name, bases, namespace):
                keys = list(namespace)
                size = len(namespace)
                return super().__new__(mcs, name, bases, namespace)
        class A(metaclass=Meta):
            x = 1
            def m(self):
                return super().m()
        end = 0
    """)
    t = r.trace()
    s = r.state_at_line(5)
    ns = deref(s, s["frames"][-1]["vars"]["namespace"])
    keys = [k["v"] for k, _ in ns["entries"]]
    assert not {"__classcell__", "__classdictcell__"} & set(keys) and keys.count("x") == 1
    assert ns["len"] == len(ns["entries"])  # no entry is past the preview: `len` does not count the hidden cell
    for i in range(t.count()):
        assert all(o["k"] != "cell" for o in t.state(i)["heap"].values())
    body = [c for c in t.calls() if c["func"] == "A"]
    # not `null`: the call tree reads that as a call that raised. It ends like the body of a class that has no super()
    assert [c["ret"] for c in body] == ["None"]
