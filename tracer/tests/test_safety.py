"""Tracing never runs program code: descriptors, metaclass hooks, repr, exception formatting.

Each program prints "done" only when run natively: any other output is a side effect of the
tracer (review findings tracer#0, #1, #2, #10).
"""
import sys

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


def test_an_uncaught_report_does_not_call_the_str_of_the_program(trace_run):
    r = trace_run("""
        class E(Exception):
            def __str__(self):
                print("STR CALLED")
                return "custom"
        raise E("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert not any("STR CALLED" in text for _, _, text in r.trace().output())
    assert "STR CALLED" not in r.stderr
    row = r.trace().exceptions()[-1]
    assert row["message"] == "x" and row["traceback"].endswith("E: x\n")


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


def test_a_uncaught_exception_whose_context_raises_keyboard_interrupt_keeps_the_error_and_the_trace(trace_run):
    r = trace_run("""
        class E(Exception):
            @property
            def __context__(self):
                raise KeyboardInterrupt
        print("hello")
        raise E("actual error")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert r.trace().count() > 0
    assert printed(r)[0] == "hello\n"
    assert r.done["steps"] == r.trace().count()
    control = trace_run("""
        class E(Exception):
            @property
            def __context__(self):
                return None
        print("hello")
        raise E("actual error")
    """)
    assert r.trace().count() == control.trace().count()
    row = r.trace().exceptions()[-1]
    assert row["type"] == "E" and row["message"] == "actual error"
    err = "".join(text for _, stream, text in r.trace().output() if stream == 2)
    assert "line 6, in <module>" in err and 'raise E("actual error")' in err and err.endswith("E: actual error\n")


def test_an_uncaught_exception_report_does_not_depend_on_sys_stderr(trace_run):
    r = trace_run("""
        import sys
        sys.stderr = None
        raise ValueError("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert "AttributeError" not in r.stderr and "Traceback" not in r.stderr
    err = "".join(text for _, stream, text in r.trace().output() if stream == 2)
    assert "line 3, in <module>" in err and err.endswith("ValueError: x\n")


def test_raise_from_none_hides_the_suppressed_context_in_the_uncaught_report(trace_run):
    r = trace_run("""
        try:
            1 / 0
        except ZeroDivisionError:
            raise ValueError("v") from None
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "ZeroDivisionError" not in text and "During handling" not in text and text.endswith("ValueError: v\n")
    assert "".join(t for _, stream, t in r.trace().output() if stream == 2) == text


def test_a_project_module_that_shadows_a_library_one_keeps_its_instances_live(trace_run):
    r = trace_run({
        "main.py": """
            from fractions import Fraction
            f = Fraction(1, 2)
            f.num = 5
            f.num = 7
            end = 0
        """,
        "fractions.py": """
            class Fraction:
                def __init__(self, num, den):
                    self.num = num
                    self.den = den
        """,
    })
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    last = t.state(t.count() - 1)
    shown = deref(last, var(last, "f"))
    assert shown["k"] == "instance" and shown["attrs"] == {"num": {"v": 7}, "den": {"v": 2}}


def test_an_uncaught_chain_is_reported_with_its_causes_and_contexts(trace_run):
    r = trace_run("""
        try:
            try:
                1 / 0
            except ZeroDivisionError as e:
                raise KeyError("k") from e
        except KeyError:
            raise ValueError("last")
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert text.index("ZeroDivisionError") < text.index("direct cause") < text.index("KeyError") \
        < text.index("During handling") < text.index("ValueError: last")


def test_the_exit_message_of_a_system_exit_does_not_depend_on_sys_stderr(trace_run):
    r = trace_run("""
        import sys
        sys.stderr = None
        sys.exit("bye")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert "AttributeError" not in r.stderr


@pytest.mark.parametrize("base,args", [("decimal.Decimal", '"1.5"'), ("fractions.Fraction", "1, 3")])
def test_a_user_subclass_of_a_verified_library_type_never_runs_its_repr(trace_run, base, args):
    r = trace_run("""
        import decimal, fractions
        class Money(%s):
            def __repr__(self):
                print("MONEY REPR")
                return "M"
        v = Money(%s)
        for i in range(3):
            pass
    """ % (base, args))
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == []
    t = r.trace()
    last = t.state(t.count() - 1)
    shown = deref(last, var(last, "v"))
    assert shown["k"] == "instance" and "repr" not in shown


def test_a_numpy_print_formatter_of_the_program_is_not_called_by_a_snapshot(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import types
        import numpy as np
        def fmt(x):
            print("FORMATTER")
            return "x"
        np.set_printoptions(formatter={"int_kind": fmt})
        box = types.SimpleNamespace(data=np.array([1]))
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]


def test_a_userlist_subclass_of_a_library_is_summarized_without_reading_its_attributes(trace_run):
    r = trace_run({
        "main.py": """
            import helper
            s = helper.Spy([1, 2])
            before = len(helper.reads)
            for i in range(3):
                pass
            print("reads in the loop:", len(helper.reads) - before)
        """,
        "helper.py": """
            from collections import UserList
            reads = []
            class Spy(UserList):
                @property
                def data(self):
                    reads.append(1)
                    return self.__dict__["_d"]
                @data.setter
                def data(self, v):
                    self.__dict__["_d"] = v
        """,
    }, single_file=True)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["reads in the loop: 0\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "s"))["repr"] == "<Spy>"


EXACT_TYPES = {
    "decimal": ("import decimal", "decimal.Decimal('1.5')"),
    "fraction": ("import fractions", "fractions.Fraction(1, 3)"),
    "date": ("import datetime", "datetime.date(2020, 1, 2)"),
    "time": ("import datetime", "datetime.time(1, 2)"),
    "timedelta": ("import datetime", "datetime.timedelta(days=1)"),
    "datetime": ("import datetime", "datetime.datetime(2020, 1, 1, 3, 4)"),
    "complex": ("", "complex(1, 2)"),
    "path": ("import pathlib", "pathlib.Path('a/b')"),
    "uuid": ("import uuid", "uuid.UUID(int=1)"),
    "timezone": ("import datetime", "datetime.timezone(datetime.timedelta(hours=2))"),
    "bytearray": ("", "bytearray(b'abc')"),
    "zoneinfo datetime": ("import datetime, zoneinfo",
                          "datetime.datetime(2020, 1, 1, tzinfo=zoneinfo.ZoneInfo('UTC'))"),
}


@pytest.mark.parametrize("imports,expression", EXACT_TYPES.values(), ids=EXACT_TYPES.keys())
def test_the_repr_of_verified_exact_library_types_is_still_shown(trace_run, imports, expression):
    if "zoneinfo" in imports:
        import zoneinfo
        try:
            zoneinfo.ZoneInfo("UTC")
        except zoneinfo.ZoneInfoNotFoundError:  # the program fails the same way without the tracer
            pytest.skip("no IANA time zone database here (Windows without the tzdata package)")
    r = trace_run("""
        %s
        v = %s
        for i in range(3):
            pass
    """ % (imports, expression))
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    last = t.state(t.count() - 1)
    modules = ("decimal", "fractions", "datetime", "pathlib", "uuid", "zoneinfo")
    expected = eval(expression, {m: __import__(m) for m in modules})
    assert deref(last, var(last, "v"))["repr"] == repr(expected)


def test_a_datetime_with_a_custom_tzinfo_shows_only_its_type(trace_run):
    r = trace_run("""
        import datetime
        class TZ(datetime.tzinfo):
            def utcoffset(self, dt):
                return datetime.timedelta(0)
            def __repr__(self):
                print("TZREPR")
                return "TZ"
        v = datetime.datetime(2020, 1, 1, tzinfo=TZ())
        for i in range(3):
            pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == []
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "v"))["repr"] == "<datetime>"


def test_numpy_scalars_show_their_repr_whatever_the_print_options(trace_run):
    np = pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        def fmt(x):
            print("FORMATTER")
            return "x"
        np.set_printoptions(formatter={"int_kind": fmt, "float_kind": fmt, "bool": fmt})
        total = np.arange(4).sum()
        mean = np.arange(4).mean()
        flag = np.arange(4).any()
        z = np.complex128(1, 2)
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == ["done\n"]
    t = r.trace()
    last = t.state(t.count() - 1)
    assert deref(last, var(last, "total"))["repr"] == repr(np.arange(4).sum())
    assert deref(last, var(last, "mean"))["repr"] == repr(np.arange(4).mean())
    assert deref(last, var(last, "flag"))["repr"] == repr(np.arange(4).any())
    assert deref(last, var(last, "z"))["repr"] == repr(np.complex128(1, 2))


@pytest.mark.parametrize("raising,expected", [
    ("{}[(1, 2)]", "KeyError: (1, 2)"),
    ('raise ValueError([1, 2, (3, "x")])', "ValueError: [1, 2, (3, 'x')]"),
    ("b'\\xff'.decode('utf-8')",
     "UnicodeDecodeError: 'utf-8' codec can't decode byte 0xff in position 0: invalid start byte"),
    ("raise ValueError(object())", "ValueError: <object>"),
])
def test_an_uncaught_report_shows_the_native_message_of_plain_arguments(trace_run, raising, expected):
    r = trace_run("%s\n" % raising)
    assert r.done["status"] == "exception", r.stderr
    row = r.trace().exceptions()[-1]
    assert row["message"] == expected.split(": ", 1)[1]
    assert row["traceback"].endswith(expected + "\n")
    err = "".join(text for _, stream, text in r.trace().output() if stream == 2)
    assert err.endswith(expected + "\n")


def test_a_syntax_error_in_an_imported_module_is_reported_with_its_message(trace_run):
    r = trace_run({"main.py": "import helper\n", "helper.py": "x = = 1\n"})
    assert r.done["status"] == "exception", r.stderr
    row = r.trace().exceptions()[-1]
    assert row["type"] == "SyntaxError" and row["message"].startswith("invalid syntax (helper.py, line 1)")
    assert row["traceback"].endswith('  File "%s", line 1\n    x = = 1\n        ^\nSyntaxError: invalid syntax\n'
                                     % r.entry.replace("main.py", "helper.py"))


def test_a_fraction_with_int_subclass_components_is_previewed_without_running_their_hooks(trace_run):
    r = trace_run("""
        from fractions import Fraction
        hooks = []
        class Loud(int):
            def __str__(self):
                hooks.append("str")
                return "7"
            def __repr__(self):
                hooks.append("repr")
                return "7"
            def __format__(self, spec):
                hooks.append("format")
                return "7"
        # one line: no step shows the fraction before its components are set (a Fraction is encoded once)
        f = [setattr(o := Fraction.__new__(Fraction), "_numerator", Loud(3)), setattr(o, "_denominator", Loud(4)), o][2]
        g = Fraction(1, 3)
        a = 0
        b = 0
        print(hooks)
    """)
    assert r.done["status"] == "ok", r.stderr
    assert "".join(text for _, stream, text in r.trace().output() if stream == 1) == "[]\n"
    s = r.state_at_line(17)
    assert deref(s, var(s, "f")) == {"k": "opaque", "type": "fractions.Fraction", "repr": "<Fraction>", "attrs": {}}
    assert deref(s, var(s, "g"))["repr"] == "Fraction(1, 3)"


# On Windows the fourth argument is the winerror, which str() shows instead of the errno.
WINDOWS = sys.platform == "win32"
OSERROR_FIELDS = {
    "filenames": ("FileNotFoundError(2, 'missing', Name(), 0, Name())",
                  "[WinError 0] missing: <Name> -> <Name>" if WINDOWS else "[Errno 2] missing: <Name> -> <Name>"),
    "winerror": ("OSError(2, 'x', 'f', 5, 'g')",
                 "[WinError <Name>] x: 'f' -> 'g'" if WINDOWS else "[Errno 2] x: 'f' -> 'g'", "winerror"),
    "errno": ("OSError(2, 'x')", "[Errno <Name>] x", "errno"),
    "strerror": ("OSError(2, 'x')", "[Errno 2] <Name>", "strerror"),
    "errno and a filename": ("OSError(2, 'x', Name())", "[Errno <Name>] x: <Name>", "errno"),
}


@pytest.mark.parametrize("hook", ["return 'x'", "raise KeyboardInterrupt"], ids=["returns", "interrupts"])
@pytest.mark.parametrize("case", OSERROR_FIELDS.values(), ids=OSERROR_FIELDS.keys())
def test_an_oserror_with_objects_in_its_fields_is_formatted_without_running_their_hooks(trace_run, hook, case):
    make, message = case[:2]
    assign = "e.%s = Name()" % case[2] if len(case) > 2 else "pass"
    r = trace_run("""
        hooks = []
        class Name:
            def __repr__(self):
                hooks.append("repr")
                %s
            def __str__(self):
                hooks.append("str")
                %s
            def __bool__(self):
                hooks.append("bool")
                %s
        e = %s
        %s
        try:
            raise e
        except OSError:
            handled = 1
        print(hooks, handled)
    """ % (hook, hook, hook, make, assign))
    assert r.done["status"] == "ok", r.stderr
    assert "".join(text for _, stream, text in r.trace().output() if stream == 1) == "[] 1\n"
    assert r.trace().exceptions()[0]["message"] == message
