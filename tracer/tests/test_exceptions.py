"""Outcome (caught or not) of each raise occurrence in the exceptions table (F38)."""


def outcomes(trace):
    by_type = {}
    for e in trace.exceptions():
        by_type.setdefault(e["type"], []).append(e["caught"])
    return by_type


def test_an_exception_handled_inside_a_finally_does_not_flip_the_outer_one(trace_run):
    r = trace_run("""
        try:
            raise ValueError("outer")
        finally:
            try:
                1 / 0
            except ZeroDivisionError:
                pass
    """)
    assert r.done["status"] == "exception"
    # the module row of the ValueError and its final uncaught row
    assert outcomes(r.trace()) == {"ZeroDivisionError": [1], "ValueError": [0, 0]}


def test_the_outer_exception_is_caught_by_the_caller_of_the_frame_with_the_finally(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("outer")
            finally:
                try:
                    1 / 0
                except ZeroDivisionError:
                    pass
        try:
            f()
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert outcomes(r.trace()) == {"ZeroDivisionError": [1], "ValueError": [1, 1]}


def test_an_inner_exception_that_escapes_replaces_the_outer_one(trace_run):
    r = trace_run("""
        try:
            try:
                raise ValueError("outer")
            finally:
                1 / 0
        except ZeroDivisionError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert outcomes(r.trace()) == {"ValueError": [1], "ZeroDivisionError": [1]}


def test_raising_the_same_instance_twice_gives_two_rows(trace_run):
    r = trace_run("""
        e = ValueError("again")
        for i in range(2):
            try:
                raise e
            except ValueError:
                pass
    """)
    t = r.trace()
    assert sum(1 for row in t.rows() if row["event"] == 3) == 2
    assert outcomes(t) == {"ValueError": [1, 1]}
    assert [e["step"] for e in t.exceptions()] == [row["idx"] for row in t.rows() if row["event"] == 3]


def test_a_bare_reraise_keeps_one_outcome_for_the_whole_propagation(trace_run):
    r = trace_run("""
        def f():
            try:
                raise KeyError("k")
            except KeyError:
                raise
        try:
            f()
        except KeyError:
            pass
        f()
    """)
    assert r.done["status"] == "exception"
    # first call: row in f and in the module, both caught. Second: f, module and the final row
    assert outcomes(r.trace()) == {"KeyError": [1, 1, 0, 0, 0]}


def test_a_reraise_inside_the_same_frame_that_is_caught_there(trace_run):
    r = trace_run("""
        try:
            try:
                raise KeyError("k")
            except KeyError:
                raise
        except KeyError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert outcomes(r.trace()) == {"KeyError": [1]}


def test_a_raise_in_an_except_block_followed_by_a_finally_line_still_escapes(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("a")
            except ValueError:
                try:
                    raise KeyError("b")
                finally:
                    print("cleanup")
        f()
    """)
    assert r.done["status"] == "exception"
    # the ValueError was caught by the except; the KeyError leaves f and the module
    assert outcomes(r.trace()) == {"ValueError": [1], "KeyError": [0, 0, 0]}


def test_a_raise_in_an_except_block_followed_by_a_with_line_still_escapes(trace_run):
    r = trace_run("""
        import contextlib
        def f():
            try:
                raise ValueError("a")
            except ValueError:
                with contextlib.nullcontext():
                    raise RuntimeError("b")
        f()
    """)
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ValueError": [1], "RuntimeError": [0, 0, 0]}


def test_raise_e_after_an_inner_caught_exception_escapes(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("a")
            except ValueError as e:
                try:
                    1 / 0
                except ZeroDivisionError:
                    pass
                raise e
        f()
    """)
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ValueError": [1, 0, 0, 0], "ZeroDivisionError": [1]}
