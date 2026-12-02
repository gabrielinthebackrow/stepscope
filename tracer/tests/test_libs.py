"""Library objects: numpy and pandas views (job with the libraries), opaque fallback."""
import pytest

from reconstruct import deref, var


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
    assert len(deref(s, var(s, "long"))["repr"]) <= 220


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
