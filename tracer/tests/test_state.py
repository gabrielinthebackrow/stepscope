"""State model: heap objects, identity, deltas, primitives."""
import json

from reconstruct import deref, var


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
        a = 1
        b = 2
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
