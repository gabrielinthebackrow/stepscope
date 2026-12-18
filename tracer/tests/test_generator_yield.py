"""The `yielded` flag of a frame: a return event that is the suspension of a generator (C6)."""
import sys

# CPython 3.12.3 and 3.12.4 (genobject.c gen_close) close a generator that is suspended outside any try or with
# without throwing GeneratorExit when a trace function is set: no exception and no return event reach the tracer
# (docs/known-issues.md). Plain sys.settrace shows the same; every other patch throws it.
CLOSE_IS_SILENT = (3, 12, 3) <= sys.version_info[:3] < (3, 12, 5)


def returns(r, name):
    """[(line, has ret, yielded)] for each return step of the frame `name`."""
    t = r.trace()
    out = []
    for row in t.rows():
        if row["event"] == 2:
            top = t.state(row["idx"])["frames"][-1]
            if top["name"] == name:
                out.append((row["line"], "ret" in top, top.get("yielded", False)))
    return out


def test_a_yield_is_flagged_and_the_return_of_the_generator_is_not(trace_run):
    r = trace_run("""
        def gen():
            yield 1
            yield 2
            return "end"
        print(list(gen()))
    """)
    assert r.done["status"] == "ok"
    assert returns(r, "gen") == [(2, True, True), (3, True, True), (4, True, False)]


def test_a_send_resumes_a_generator_that_yields_again(trace_run):
    r = trace_run("""
        def total():
            s = 0
            while True:
                s += yield s
        g = total()
        next(g)
        g.send(5)
        g.send(6)
        g.close()
    """)
    assert r.done["status"] == "ok"
    # three yields; close() raises GeneratorExit inside, which leaves the frame by an exception: no value, no flag
    closed = [] if CLOSE_IS_SILENT else [(4, False, False)]
    assert returns(r, "total") == [(4, True, True)] * 3 + closed


def test_a_yield_from_suspension_is_a_yield_and_the_delegate_return_is_not(trace_run):
    r = trace_run("""
        def inner():
            yield 1
            return "fine"
        def outer():
            r = yield from inner()
            yield r
        print(list(outer()))
    """)
    assert r.done["status"] == "ok"
    assert returns(r, "inner") == [(2, True, True), (3, True, False)]
    assert returns(r, "outer") == [(5, True, True), (6, True, True), (6, True, False)]


def test_a_function_that_returns_and_a_raising_generator_are_not_flagged(trace_run):
    r = trace_run("""
        def plain():
            return 7
        def bad():
            yield 1
            raise ValueError("x")
        plain()
        try:
            list(bad())
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert returns(r, "plain") == [(2, True, False)]
    assert returns(r, "bad") == [(4, True, True), (5, False, False)]


def test_the_flag_is_only_on_the_step_of_the_yield(trace_run):
    r = trace_run("""
        def gen():
            yield 1
            yield 2
        for x in gen():
            pass
    """)
    t = r.trace()
    flagged = [row for row in t.rows() if any(f.get("yielded") for f in t.state(row["idx"])["frames"])]
    # the two yields, not the end of the generator that follows them
    assert [(row["event"], row["line"]) for row in flagged] == [(2, 2), (2, 3)]
