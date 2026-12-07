"""Library objects: numpy and pandas views (job with the libraries), opaque fallback."""
import os
import sys
import time
import tracemalloc

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from reconstruct import deref, var  # noqa: E402
from stepscope_tracer import viewers  # noqa: E402


def test_opaque_objects_for_library_types(trace_run):
    r = trace_run("""
        import types
        from fractions import Fraction
        ns = types.SimpleNamespace(a=1, _hidden=2, items=[1])
        fr = Fraction(1, 3)
        long = bytearray(5000)
        end = 0
    """)
    t = r.trace()
    s = t.state(t.count() - 1)
    ns = deref(s, var(s, "ns"))
    assert ns["k"] == "opaque" and ns["type"] == "types.SimpleNamespace"
    assert ns["attrs"] == {"a": {"v": 1}, "items": {"v": "<list>", "t": "obj"}}
    assert deref(s, var(s, "fr")) == {"k": "opaque", "type": "fractions.Fraction",
                                      "repr": "Fraction(1, 3)", "attrs": {}}
    long = deref(s, var(s, "long"))["repr"]
    assert long.startswith("bytearray(b'\\x00") and len(long) == 200


def test_the_repr_of_a_large_buffer_costs_no_more_than_its_start(trace_run):
    def run(constructor):
        started = time.monotonic()
        r = trace_run("""
            buf = %s(10 ** 7)
            for i in range(2000):
                pass
        """ % constructor)
        assert r.done["status"] == "ok", r.stderr
        return time.monotonic() - started, r

    plain, _ = run("bytes")
    buffer, r = run("bytearray")
    assert buffer < 3 * plain + 3, (buffer, plain)
    t = r.trace()
    s = t.state(t.count() - 1)
    buf_repr = deref(s, var(s, "buf"))["repr"]
    assert buf_repr.startswith("bytearray(b'\\x00") and len(buf_repr) == 200


def test_a_cut_buffer_repr_never_shows_an_invented_end(trace_run):
    r = trace_run("""
        import array
        a = bytearray(range(256))
        b = bytearray(b"abc")
        c = array.array("i", range(1000))
        end = 0
    """)
    t = r.trace()
    s = t.state(t.count() - 1)
    a, b, c = (deref(s, var(s, name))["repr"] for name in "abc")
    assert len(a) == 200 and a.startswith("bytearray(b'\\x00\\x01") and a.endswith("...")
    assert b == "bytearray(b'abc')"
    assert len(c) == 200 and c.startswith("array('i', [0, 1, 2") and c.endswith("...")


def test_numpy_and_pandas_are_detected_by_name_without_importing(trace_run):
    r = trace_run("""
        import sys
        class ndarray:
            __module__ = "numpy"
        class DataFrame:
            __module__ = "pandas.core.frame"
        a = ndarray()
        d = DataFrame()
        imported = "numpy" in sys.modules or "pandas" in sys.modules
    """)
    t = r.trace()
    s = t.state(t.count() - 1)
    # no shape/iloc on the fakes: the view fails and the object degrades to type only
    assert deref(s, var(s, "a")) == {"k": "opaque", "type": "numpy.ndarray"}
    assert deref(s, var(s, "d")) == {"k": "opaque", "type": "pandas.core.frame.DataFrame"}
    assert var(s, "imported") == {"v": False}


def test_numpy_arrays(trace_run):
    np = pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        a = np.arange(6, dtype="float64").reshape(2, 3)
        big = np.zeros((100, 60))
        cube = np.arange(24).reshape(2, 3, 4)
        scalar = np.array(5)
        weird = np.array([float("nan"), float("inf"), 1.5])
        objs = np.array([None, "x", object()], dtype=object)
        end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok"
    s = t.state(t.count() - 1)
    a = deref(s, var(s, "a"))
    assert a == {"k": "ndarray", "shape": [2, 3], "dtype": "float64",
                 "preview": [[0.0, 1.0, 2.0], [3.0, 4.0, 5.0]], "sliceable": False}
    big = deref(s, var(s, "big"))
    assert big["shape"] == [100, 60]
    assert len(big["preview"]) == 50 and len(big["preview"][0]) == 20
    cube = deref(s, var(s, "cube"))
    assert cube["sliceable"] is True and cube["shape"] == [2, 3, 4]
    assert cube["preview"] == [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]]
    assert deref(s, var(s, "scalar"))["preview"] == 5
    assert deref(s, var(s, "weird"))["preview"] == ["nan", "inf", 1.5]
    assert deref(s, var(s, "objs"))["preview"] == [None, "x", "<object>"]
    assert np.__version__  # the library is only imported by the user program


def test_numpy_arrays_with_an_empty_axis_keep_their_view(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        lead = np.empty((0, 2, 3))
        mid = np.empty((3, 0, 2))
        flat = np.empty((0, 5))
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "lead")) == {"k": "ndarray", "shape": [0, 2, 3], "dtype": "float64",
                                        "preview": [], "sliceable": True}
    assert deref(s, var(s, "mid")) == {"k": "ndarray", "shape": [3, 0, 2], "dtype": "float64",
                                       "preview": [], "sections": [[], []], "sliceable": True}
    assert deref(s, var(s, "flat")) == {"k": "ndarray", "shape": [0, 5], "dtype": "float64",
                                        "preview": [], "sliceable": False}


def test_numpy_arrays_of_3_or_more_dimensions_store_their_sections(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        cube = np.arange(24).reshape(2, 3, 4)
        four = np.arange(48).reshape(2, 2, 3, 4)
        flat = np.zeros((10, 50, 20))
        wide = np.zeros((10, 60, 30))
        thin = np.zeros((3000, 1, 1))
        single = np.zeros((1, 3, 4))
        grid = np.zeros((3, 4))
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    cube = deref(s, var(s, "cube"))
    assert cube["preview"] == [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]]
    assert cube["sections"] == [[[12, 13, 14, 15], [16, 17, 18, 19], [20, 21, 22, 23]]]
    four = deref(s, var(s, "four"))
    # C order over the leading axes: [0, 1], [1, 0], [1, 1]
    assert [sec[0][0] for sec in four["sections"]] == [12, 24, 36]
    assert four["preview"][0][0] == 0
    # 2000 cells fit in SECTION_CELLS = 2048, 3000 do not
    assert len(deref(s, var(s, "flat"))["sections"]) == 1
    wide = deref(s, var(s, "wide"))
    assert len(wide["sections"]) == 1 and len(wide["sections"][0]) == 50 and len(wide["sections"][0][0]) == 20
    thin = deref(s, var(s, "thin"))
    assert len(thin["sections"]) == 2047  # the preview is the 2048th cell
    assert "sections" not in deref(s, var(s, "single"))
    assert "sections" not in deref(s, var(s, "grid"))


def test_numpy_section_enumeration_is_bounded_by_the_stored_sections():
    np = pytest.importorskip("numpy")

    def encode(lead):
        # Broadcast view: 3 values of data; the section at [i0, i1] holds the value i1.
        view = np.broadcast_to(np.arange(3).reshape(1, 3, 1, 1), (lead, 3, 2, 2))
        tracemalloc.start()
        try:
            d = viewers.ndarray(view)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        return d, peak

    small, small_peak = encode(10_000)
    large, large_peak = encode(1_000_000)
    # 2048 cells // 4 per section = 512 sections: the preview and 511 stored, in C order over the leading axes.
    expected = [[[k % 3] * 2] * 2 for k in range(1, 512)]
    assert small["preview"] == [[0, 0], [0, 0]]
    assert small["sections"] == expected
    assert large["sections"] == expected and large["preview"] == small["preview"]
    assert abs(large_peak - small_peak) < 1_000_000


def test_numpy_array_section_changes_show_up_in_the_delta_of_the_array_only(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        a = np.zeros((2, 2, 2))
        a[1, 0, 0] = 7
        end = 0
    """)
    t = r.trace()
    before, after = r.state_at_line(3), r.state_at_line(4)
    oid = str(var(before, "a")["r"])
    assert deref(before, var(before, "a"))["sections"][0] == [[0.0, 0.0], [0.0, 0.0]]
    assert deref(after, var(after, "a"))["sections"][0] == [[7.0, 0.0], [0.0, 0.0]]
    delta = t.data(r.step_at_line(4))
    assert list(delta["hset"]) == [oid]
    record = delta["hset"][oid]
    assert record["preview"] == [[0.0, 0.0], [0.0, 0.0]]
    assert record["sections"][0] == [[7.0, 0.0], [0.0, 0.0]]


def test_numpy_arrays_are_previewed_without_the_print_formatter_of_the_program(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        def fmt(x):
            print("FORMATTER")
            return "x"
        np.set_printoptions(formatter={"int_kind": fmt, "float_kind": fmt})
        a = np.arange(6).reshape(2, 3)
        b = np.arange(3)
        for i in range(3):
            pass
        print("done")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["done\n"]
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "a"))["k"] == "ndarray" and deref(s, var(s, "a"))["preview"] == [[0, 1, 2], [3, 4, 5]]
    assert deref(s, var(s, "b"))["k"] == "ndarray" and deref(s, var(s, "b"))["preview"] == [0, 1, 2]


def test_numpy_array_changes_show_up_in_deltas(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        a = np.zeros(3)
        a[1] = 7
        end = 0
    """)
    before, after = r.state_at_line(3), r.state_at_line(4)
    assert deref(before, var(before, "a"))["preview"] == [0.0, 0.0, 0.0]
    assert deref(after, var(after, "a"))["preview"] == [0.0, 7.0, 0.0]


def test_pandas_dataframe_and_series(trace_run):
    pytest.importorskip("pandas")
    r = trace_run("""
        import pandas as pd
        df = pd.DataFrame({"x": [1, 2, 3], "y": ["a", "b", "c"], "z": [0.5, None, 2.0]})
        s = df["x"]
        wide = pd.DataFrame([[i] * 30 for i in range(80)])
        ts = pd.Series([1, 2], index=pd.to_datetime(["2020-01-01", "2020-01-02"]), name="when")
        end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok"
    st = t.state(t.count() - 1)
    df = deref(st, var(st, "df"))
    assert df["k"] == "dataframe" and df["shape"] == [3, 3]
    assert df["columns"] == ["x", "y", "z"]
    assert df["dtypes"][0] == "int64" and df["dtypes"][2] == "float64"
    assert df["index"] == [0, 1, 2]
    assert df["rows"][0] == [1, "a", 0.5]
    assert df["rows"][1][2] == "nan"
    series = deref(st, var(st, "s"))
    assert series == {"k": "series", "shape": [3], "columns": ["x"], "dtypes": ["int64"],
                      "index": [0, 1, 2], "rows": [[1], [2], [3]]}
    wide = deref(st, var(st, "wide"))
    assert wide["shape"] == [80, 30] and len(wide["rows"]) == 50 and len(wide["rows"][0]) == 20
    assert len(wide["columns"]) == 20
    ts = deref(st, var(st, "ts"))
    assert ts["columns"] == ["when"] and ts["index"] == ["2020-01-01 00:00:00", "2020-01-02 00:00:00"]


def test_numpy_ints_beyond_2_pow_53_arrive_as_exact_text(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        big = np.array([9007199254740993, 1])
        top = np.array([2**64 - 1], dtype=np.uint64)
        edge = np.array([2**53, -2**53, -2**53 - 1])
        cube = np.array([[[2**60]], [[2**61]]])
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "big"))["preview"] == ["9007199254740993", 1]
    assert deref(s, var(s, "top"))["preview"] == ["18446744073709551615"]
    assert deref(s, var(s, "edge"))["preview"] == [2 ** 53, -2 ** 53, str(-2 ** 53 - 1)]
    cube = deref(s, var(s, "cube"))
    assert cube["preview"] == [[str(2 ** 60)]] and cube["sections"] == [[[str(2 ** 61)]]]


def test_numpy_datetime_and_timedelta_arrays_show_text_not_integers(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        ns = np.array(["2020-01-01T00:00:00.000000001", "NaT"], dtype="datetime64[ns]")
        sec = np.array([1_000_000_000], dtype="timedelta64[ns]")
        day = np.array(["2020-01-01"], dtype="datetime64[D]")
        grid = np.array([["2020-01-01", "2020-01-02"]], dtype="datetime64[D]")
        cube = np.array([[[1]], [[2]]], dtype="timedelta64[s]")
        one = np.array("2020-01-01T00:00:05", dtype="datetime64[s]")
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "ns"))["preview"] == ["2020-01-01T00:00:00.000000001", "NaT"]
    assert deref(s, var(s, "sec"))["preview"] == ["1000000000 nanoseconds"]
    assert deref(s, var(s, "day"))["preview"] == ["2020-01-01"]
    assert deref(s, var(s, "grid"))["preview"] == [["2020-01-01", "2020-01-02"]]
    cube = deref(s, var(s, "cube"))
    assert cube["preview"] == [["1 seconds"]] and cube["sections"] == [[["2 seconds"]]]
    assert deref(s, var(s, "one"))["preview"] == "2020-01-01T00:00:05"


def test_pandas_ints_beyond_2_pow_53_arrive_as_exact_text(trace_run):
    pytest.importorskip("pandas")
    r = trace_run("""
        import pandas as pd
        sr = pd.Series([2**53 + 1])
        ix = pd.Series([1, 2], index=[2**53 + 1, 2**53])
        df = pd.DataFrame({"x": [2**53 + 1, 5]})
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "sr"))["rows"] == [["9007199254740993"]]
    ix = deref(s, var(s, "ix"))
    assert ix["index"] == ["9007199254740993", 2 ** 53] and ix["rows"] == [[1], [2]]
    df = deref(s, var(s, "df"))
    assert df["rows"] == [["9007199254740993"], [5]]


def test_numpy_ints_inside_object_cells_keep_all_their_digits(trace_run):
    pytest.importorskip("numpy")
    pytest.importorskip("pandas")
    r = trace_run("""
        import numpy as np
        import pandas as pd
        big = np.uint64(9223372036854775809)
        arr = np.array([big, "a"], dtype=object)
        df = pd.DataFrame({"x": pd.Series([big, "a"], dtype=object)})
        sr = pd.Series([big, "a"], dtype=object)
        ix = pd.Series([1, 2], index=pd.Index([big, "a"], dtype=object))
        td = np.timedelta64(3, "D")
        tarr = np.array([td, "a"])
        tdf = pd.DataFrame({"x": [td, "a"]})
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    text = "9223372036854775809"
    # timedelta64 is a numpy integer subclass, but int() drops its unit (or raises): it stays a type card
    assert deref(s, var(s, "tarr"))["preview"] == ["<timedelta64>", "a"]
    assert deref(s, var(s, "tdf"))["rows"] == [["<timedelta64>"], ["a"]]
    assert deref(s, var(s, "arr"))["preview"] == [text, "a"]
    assert deref(s, var(s, "df"))["rows"] == [[text], ["a"]]
    assert deref(s, var(s, "sr"))["rows"] == [[text], ["a"]]
    assert deref(s, var(s, "ix"))["index"] == [text, "a"]


def test_dataframe_cells_keep_the_type_of_their_column(trace_run):
    pytest.importorskip("pandas")
    r = trace_run("""
        import pandas as pd
        mixed = pd.DataFrame({"a": [2**53 + 1, 2], "b": [0.5, 1.5]})
        na = pd.DataFrame({"n": pd.array([1, None], dtype="Int64")})
        sr = pd.Series(pd.array([1, None], dtype="Int64"))
        dup = pd.DataFrame([[1, 0.5]], columns=["x", "x"])
        empty = pd.DataFrame(index=[0, 1])
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    s = t.state(t.count() - 1)
    mixed = deref(s, var(s, "mixed"))
    assert mixed["rows"] == [["9007199254740993", 0.5], [2, 1.5]]
    assert mixed["dtypes"] == ["int64", "float64"] and mixed["columns"] == ["a", "b"] and mixed["index"] == [0, 1]
    assert deref(s, var(s, "na"))["rows"] == [[1], ["<NA>"]]
    assert deref(s, var(s, "sr"))["rows"] == [[1], ["<NA>"]]
    assert deref(s, var(s, "dup"))["rows"] == [[1, 0.5]]
    assert deref(s, var(s, "empty"))["rows"] == [[], []]


HOSTILE = """
    calls = []
    class Hostile:
        def __repr__(self):
            calls.append("repr")
            return "x"
        __str__ = __repr__
        def __getattr__(self, name):
            calls.append("getattr " + name)
            raise RuntimeError(name)
        def __len__(self):
            calls.append("len")
            return 0
        def __getitem__(self, i):
            calls.append("getitem")
            raise RuntimeError
        def __eq__(self, other):
            calls.append("eq")
            return True
        def __hash__(self):
            calls.append("hash")
            return 1
"""


def test_hostile_objects_inside_numpy_and_pandas_never_run_user_code(trace_run):
    pytest.importorskip("numpy")
    pytest.importorskip("pandas")
    r = trace_run(HOSTILE + """
    import numpy as np
    import pandas as pd
    arr = np.empty(2, dtype=object)
    arr[0] = Hostile()
    arr[1] = Hostile()
    df = pd.DataFrame({"o": [Hostile(), Hostile()]})
    n_calls = len(calls)
    end = 0
    """)
    t = r.trace()
    assert r.done["status"] == "ok", r.stderr
    s = t.state(t.count() - 1)
    # whatever numpy and pandas call while the program builds the objects is counted
    # before the last statement; nothing is added by the encoder afterwards
    assert deref(s, var(s, "calls"))["len"] == var(s, "n_calls")["v"]
    assert t.output() == []
    assert deref(s, var(s, "arr"))["preview"] == ["<Hostile>", "<Hostile>"]
    assert deref(s, var(s, "df"))["rows"] == [["<Hostile>"], ["<Hostile>"]]


def test_hostile_labels_in_pandas_never_run_user_code(trace_run):
    pytest.importorskip("pandas")
    pytest.importorskip("numpy")
    r = trace_run("""
        import datetime
        import numpy as np
        import pandas as pd
        class Label:
            def __str__(self):
                print("SIDE EFFECT str")
                return "x"
            __repr__ = __str__
        class Day(datetime.date):
            def __str__(self):
                print("SIDE EFFECT date")
                return "d"
        df = pd.DataFrame({Label(): [1, 2]})
        s = pd.Series([1, 2], name=Label())
        days = pd.DataFrame({Day(2020, 1, 1): [1]})
        arr = np.empty(1, dtype=object)
        arr[0] = Day(2020, 1, 2)
        mark = 1
        for i in range(5):
            mark += i
    """)
    t = r.trace()
    assert r.done["status"] == "ok", r.stderr
    start = r.step_at_line(18)  # from here on all the objects exist
    assert [o for o in t.output() if o[0] >= start] == []
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "df"))["columns"] == ["<Label>"]
    assert deref(s, var(s, "s"))["columns"] == ["<Label>"]
    assert deref(s, var(s, "days"))["columns"] == ["<Day>"]
    assert deref(s, var(s, "arr"))["preview"] == ["<Day>"]


def test_list_subclass_in_a_numpy_scalar_never_runs_user_code(trace_run):
    pytest.importorskip("numpy")
    r = trace_run("""
        import numpy as np
        class Seq(list):
            def __iter__(self):
                print("ITER RAN")
                return list.__iter__(self)
        arr = np.empty((), dtype=object)
        arr[()] = Seq([1, 2])
        end = 0
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().output() == []
    t = r.trace()
    s = t.state(t.count() - 1)
    assert deref(s, var(s, "arr"))["preview"] == "<Seq>"
