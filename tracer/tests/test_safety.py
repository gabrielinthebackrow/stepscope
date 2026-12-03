"""Tracing never runs program code: descriptors, metaclass hooks, repr, exception formatting.

Each program prints "done" only when run natively: any other output is a side effect of the
tracer (review findings tracer#0, #1, #2, #10).
"""
import pytest

from reconstruct import deref, var


def printed(r):
    return [o[2] for o in r.trace().output()]


def test_a_dict_property_on_the_class_is_not_called(trace_run):
    r = trace_run("""
        class P:
            @property
            def __dict__(self):
                print("DICT")
                return {}
        p = P()
        p.x = 1
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]


def test_metaclass_hash_and_eq_are_not_called(trace_run):
    r = trace_run("""
        class Meta(type):
            def __hash__(cls):
                print("HASH")
                return 1
            def __eq__(cls, other):
                print("EQ")
                return cls is other
        class A(metaclass=Meta):
            pass
        a = A()
        b = [A(), A]
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]


def test_a_metaclass_with_a_dict_property_and_slots_is_not_called(trace_run):
    r = trace_run("""
        class Meta(type):
            @property
            def __dict__(cls):
                print("CLASS DICT")
                return {}
        class S(metaclass=Meta):
            __slots__ = ("a",)
        s = S()
        s.a = 1
        class T(S):
            pass
        t = T()
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]


HELPER_POINT = {
    "main.py": """
        from helper import Point
        p = Point()
        p.x = 1
        for i in range(3):
            pass
        print("done")
    """,
    "helper.py": """
        class Point:
            def __repr__(self):
                print("REPR")
                return "P"
    """,
}


def test_repr_of_a_class_from_an_untraced_module_is_not_called(trace_run):
    r = trace_run(HELPER_POINT, single_file=True)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    shown = deref(last, var(last, "p"))
    assert shown["k"] == "opaque" and shown["repr"] == "<Point>"
    assert shown["attrs"] == {"x": {"v": 1}}


WRAPPERS = {
    "partial": "functools.partial(print, P())",
    "chainmap": "collections.ChainMap({'k': P()})",
    "namespace": "argparse.Namespace(p=P())",
    "mappingproxy": "types.MappingProxyType({'k': P()})",
    "simplenamespace": "types.SimpleNamespace(p=P())",
    "dict view": "{'a': P()}.values()",
    "nested list": "functools.partial(print, [[P()]])",
}


@pytest.mark.parametrize("wrapper", WRAPPERS.values(), ids=WRAPPERS.keys())
def test_repr_of_an_untraced_class_nested_in_a_library_object_is_not_called(trace_run, wrapper):
    r = trace_run({
        "main.py": """
            import argparse, collections, functools, types
            from helper import P
            w = %s
            for i in range(3):
                pass
            print("done")
        """ % wrapper,
        "helper.py": """
            class P:
                def __repr__(self):
                    print("REPR")
                    return "P"
        """,
    }, single_file=True)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert "P object" not in deref(last, var(last, "w"))["repr"]
    assert deref(last, var(last, "w"))["repr"].startswith("<")


def test_a_datetime_with_a_custom_tzinfo_is_not_formatted(trace_run):
    r = trace_run("""
        import datetime
        class TZ(datetime.tzinfo):
            def utcoffset(self, dt):
                print("UTC")
                return datetime.timedelta(0)
            def dst(self, dt):
                return None
            def tzname(self, dt):
                return "x"
            def __repr__(self):
                print("TZREPR")
                return "TZ"
        t = datetime.time(1, 2, tzinfo=TZ())
        d = datetime.datetime(2020, 1, 1, tzinfo=TZ())
        ok = datetime.datetime(2020, 1, 1, tzinfo=datetime.timezone.utc)
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "t"))["repr"] == "<time>"
    assert deref(last, var(last, "ok"))["repr"] == "datetime.datetime(2020, 1, 1, 0, 0, tzinfo=datetime.timezone.utc)"


def test_a_time_with_a_custom_tzinfo_in_a_numpy_object_array_is_not_formatted(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import datetime
        import numpy as np
        class TZ(datetime.tzinfo):
            def utcoffset(self, dt):
                print("UTC")
                return datetime.timedelta(0)
            def dst(self, dt):
                return None
        arr = np.empty(1, dtype=object)
        arr[0] = datetime.time(1, 2, tzinfo=TZ())
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "arr"))["preview"] == ["<time>"]


def test_a_bound_method_of_a_callable_object_is_not_inspected(trace_run):
    r = trace_run("""
        import types
        class C:
            def __getattr__(self, name):
                print("GETATTR", name)
                raise AttributeError(name)
            def __call__(self, *args):
                return 1
        m = types.MethodType(C(), 1)
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]


def test_a_caught_exception_class_from_an_untraced_module_does_not_run_str(trace_run):
    r = trace_run({
        "main.py": """
            from helper import MyError
            try:
                raise MyError("a")
            except MyError:
                pass
            print("done")
        """,
        "helper.py": """
            class MyError(Exception):
                def __str__(self):
                    print("STR")
                    return "text"
        """,
    }, single_file=True)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    assert [e["message"] for e in r.trace().exceptions()] == ["'a'"]


def test_builtin_exception_messages_still_use_the_builtin_str(trace_run):
    r = trace_run("""
        try:
            {}["key"]
        except KeyError:
            pass
        try:
            open("/no/such/file")
        except OSError:
            pass
    """)
    messages = [e["message"] for e in r.trace().exceptions()]
    assert messages == ["'key'", "[Errno 2] No such file or directory: '/no/such/file'"]


def test_an_uncaught_exception_with_a_raising_traceback_property_still_completes(trace_run):
    r = trace_run("""
        class E(Exception):
            @property
            def __traceback__(self):
                raise RuntimeError("boom")
        print("hello")
        raise E("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert r.trace().count() > 0
    out = r.trace().output()
    assert out[0][2] == "hello\n"
    assert any(stream == 2 and "E: x" in text for _, stream, text in out)
    assert r.trace().exceptions()[-1]["type"] == "E"


def test_an_uncaught_exception_whose_str_raises_still_completes(trace_run):
    r = trace_run("""
        class E(Exception):
            def __str__(self):
                raise RuntimeError("boom")
        raise E("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert any(stream == 2 and "E" in text for _, stream, text in r.trace().output())


def test_function_cards_follow_a_rename_and_a_code_reassignment(trace_run):
    r = trace_run("""
        import functools
        def deco(f):
            def wrapper(*args, **kwargs):
                return f(*args, **kwargs)
            functools.update_wrapper(wrapper, f)
            return wrapper
        def add(a, b):
            return a + b
        add = deco(add)
        def one(a):
            return a
        def two(a, b):
            return b
        one.__code__ = two.__code__
        end = 0
    """)
    t = r.trace()
    # the wrapper was shown under its own name before update_wrapper ran
    before = r.state_at_line(5)
    assert deref(before, var(before, "wrapper"))["name"] == "wrapper"
    after = r.state_at_line(6)
    assert deref(after, var(after, "wrapper"))["name"] == "add"
    last = t.state(t.count() - 1)
    add = deref(last, var(last, "add"))
    assert add["name"] == "add" and add["qualname"] == "add"
    one = deref(last, var(last, "one"))
    assert one["params"] == ["a", "b"] and one["line"] == 12


def test_a_library_object_holding_a_datetime_with_a_custom_tzinfo_is_not_formatted(trace_run):
    r = trace_run("""
        import datetime, types
        class TZ(datetime.tzinfo):
            def utcoffset(self, dt):
                return datetime.timedelta(0)
            def dst(self, dt):
                return None
            def __repr__(self):
                print("TZREPR")
                return "TZ"
        box = types.SimpleNamespace(d=datetime.datetime(2020, 1, 1, tzinfo=TZ()))
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "box"))["repr"] == "<SimpleNamespace>"


def test_a_library_object_holding_a_numpy_object_array_is_not_formatted(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import types
        import numpy as np
        class U:
            def __repr__(self):
                print("UREPR")
                return "U"
        arr = np.empty(1, dtype=object)
        arr[0] = U()
        box = types.SimpleNamespace(a=arr)
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "box"))["repr"] == "<SimpleNamespace>"


LIBRARY_TZ = {
    "pytz": ("pytz", 'pytz.timezone("Europe/Rome")'),
    "dateutil": ("dateutil.tz", "dateutil.tz.tzutc()"),
}


@pytest.mark.parametrize("module,tz", LIBRARY_TZ.values(), ids=LIBRARY_TZ.keys())
def test_a_library_object_holding_a_datetime_with_a_library_tzinfo_is_hidden_too(trace_run, module, tz):
    pytest.importorskip(module)
    r = trace_run("""
        import datetime, types
        import %s
        box = types.SimpleNamespace(d=datetime.datetime(2020, 1, 1, tzinfo=%s))
        for i in range(3):
            pass
    """ % (module, tz))
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "box"))["repr"] == "<SimpleNamespace>"
