"""The `exc` text of a frame: the exception in flight in it, from its exception step until it is handled or the frame
ends (C4)."""
import pytest


def flights(r):
    """[(step, event, line, [(frame name, exc), ...])] for the steps where some frame has an exception in flight."""
    t = r.trace()
    out = []
    for row in t.rows():
        shown = [(f["name"], f["exc"]) for f in t.state(row["idx"])["frames"] if "exc" in f]
        if shown:
            out.append((row["idx"], row["event"], row["line"], shown))
    return out


def lines_of(r, name, event=None):
    """The source lines of the steps (of `event`) where the frame `name` has an exception in flight."""
    return [line for _, ev, line, shown in flights(r) if any(n == name for n, _ in shown) and event in (None, ev)]


def test_a_caught_exception_is_shown_from_its_step_until_the_except_clause_runs(trace_run):
    r = trace_run("""
        try:
            raise ValueError("boom")
        except ValueError:
            pass
        print("after")
    """)
    assert r.done["status"] == "ok"
    assert [(ev, line, shown) for _, ev, line, shown in flights(r)] == [(3, 2, [("<module>", "ValueError('boom')")])]


def test_the_exception_is_shown_in_each_frame_it_passes_through_and_in_the_caller_at_its_own_step(trace_run):
    r = trace_run("""
        def inner():
            raise KeyError("k")
        def outer():
            inner()
        try:
            outer()
        except KeyError:
            pass
    """)
    assert [(ev, line, shown) for _, ev, line, shown in flights(r)] == [
        (3, 2, [("inner", "KeyError('k')")]),
        (2, 2, [("inner", "KeyError('k')")]),
        (3, 4, [("outer", "KeyError('k')")]),
        (2, 4, [("outer", "KeyError('k')")]),
        (3, 6, [("<module>", "KeyError('k')")]),
    ]


def test_the_row_stays_during_a_finally_block_that_runs_while_the_exception_propagates(trace_run):
    r = trace_run("""
        def f(log):
            try:
                1 / 0
            finally:
                log.append("cleanup")
                log.append("done")
        log = []
        try:
            f(log)
        except ZeroDivisionError:
            pass
    """)
    assert r.done["status"] == "ok"
    texts = {e for _, _, _, shown in flights(r) for _, e in shown}
    assert texts == {"ZeroDivisionError('division by zero')"}
    f_steps = [(ev, line) for _, ev, line, shown in flights(r) if any(n == "f" for n, _ in shown)]
    assert f_steps[0] == (3, 3)  # raised
    assert (1, 5) in f_steps and (1, 6) in f_steps  # both lines of the finally: the row stays
    assert f_steps[-1][0] == 2  # and the unwind return still has it
    assert lines_of(r, "<module>") == [9]  # the exception step of the module, the except line clears it


def test_a_bare_reraise_clears_the_row_in_the_except_clause_and_shows_it_again_on_its_way_out(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("again")
            except ValueError:
                raise
        try:
            f()
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    f_events = [(ev, line) for _, ev, line, shown in flights(r) if any(n == "f" for n, _ in shown)]
    assert f_events[0] == (3, 3)  # raised
    assert (1, 4) not in f_events and (1, 5) not in f_events  # the except clause and its raise line: handled
    assert f_events[-1] == (2, 5)  # on its way out: the return that unwinds the frame
    assert lines_of(r, "<module>", 3) == [7]


def test_an_except_clause_that_does_not_match_keeps_the_row(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("v")
            except TypeError:
                pass
        try:
            f()
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert [(ev, line, [n for n, _ in shown]) for _, ev, line, shown in flights(r)] == [
        (3, 3, ["f"]), (1, 4, ["f"]), (2, 4, ["f"]), (3, 7, ["<module>"])]


def test_the_row_stays_through_a_finally_that_follows_an_except_clause_that_does_not_match(trace_run):
    r = trace_run("""
        def g():
            try:
                raise ValueError("w")
            except TypeError:
                pass
            finally:
                c = 3
        try:
            g()
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    # the exception step, the header of the clause that does not match, the finally line, the unwinding return
    assert [(ev, line) for _, ev, line, shown in flights(r) if shown[0][0] == "g"] == [(3, 3), (1, 4), (1, 7), (2, 7)]
    assert lines_of(r, "<module>", 3) == [9]


def test_the_row_stays_through_a_finally_after_a_non_matching_except_at_module_level(trace_run):
    r = trace_run("""
        try:
            try:
                raise ValueError("w")
            except TypeError:
                pass
            finally:
                c = 3
        except ValueError:
            pass
        print(c)
    """)
    assert r.done["status"] == "ok"
    assert lines_of(r, "<module>") == [3, 4, 7]  # the except line of the outer try clears it


@pytest.mark.parametrize("clause", [
    "except ValueError:", "except Exception:", "except:", "except (TypeError, ValueError):",
    "except (TypeError, json.JSONDecodeError):", "except json.JSONDecodeError:"])
def test_an_except_clause_that_matches_clears_the_row_at_its_line(trace_run, clause):
    r = trace_run(f"""
        import json
        def f():
            try:
                json.loads("{{")
            {clause}
                pass
            finally:
                c = 3
        f()
    """)
    assert r.done["status"] == "ok"
    flight_lines = [(ev, line) for _, ev, line, shown in flights(r)]
    assert (3, 4) in flight_lines and (1, 5) not in flight_lines and (1, 8) not in flight_lines


def test_the_row_stays_at_the_clauses_that_do_not_match_and_goes_at_the_one_that_does(trace_run):
    r = trace_run("""
        import json
        def f():
            try:
                raise KeyError("k")
            except json.JSONDecodeError:
                pass
            except TypeError:
                pass
            except KeyError:
                pass
        f()
    """)
    assert r.done["status"] == "ok"
    assert lines_of(r, "f", 1) == [5, 7]  # the first two headers; the third one catches it
    assert lines_of(r, "f", 2) == []


def test_a_try_except_inside_a_finally_hides_the_row_until_the_frame_ends(trace_run):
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
    assert [(ev, line, shown[0][1][:5]) for _, ev, line, shown in flights(r)] == [
        (3, 3, "Value"), (1, 5, "Value"), (1, 6, "Value"), (3, 6, "ZeroD"), (3, 10, "Value")]


def test_the_row_is_gone_when_the_next_with_statement_runs_after_one_that_swallowed_it(trace_run):
    r = trace_run("""
        class Quiet:
            def __enter__(self):
                return self
            def __exit__(self, *exc):
                return True
        with Quiet():
            raise ValueError("x")
        with Quiet():
            y = 1
        z = 2
    """)
    assert r.done["status"] == "ok"
    seen = lines_of(r, "<module>")
    assert 9 not in seen and 10 not in seen and 11 not in seen  # the second with, its body, the line after it
    t = r.trace()
    # the second with calls __enter__ the second time
    enter = [row["idx"] for row in t.rows() if row["event"] == 0 and row["line"] == 2][1]
    assert "exc" not in t.state(enter)["frames"][0]


def test_the_row_is_gone_after_an_inner_with_swallowed_it_inside_an_outer_with(trace_run):
    r = trace_run("""
        import contextlib
        class Box:
            def __enter__(self):
                return self
            def __exit__(self, *exc):
                return False
        with Box():
            with contextlib.suppress(ValueError):
                int("x")
        y = 1
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    # the row ends with the exit of the suppress: not the exit of the outer with, not Box.__exit__, not the line after
    swallowed = [row["idx"] for row in t.rows() if row["event"] == 3][-1]
    assert [i for i, *_ in flights(r) if i > swallowed + 1] == []
    last = t.state(t.count() - 1)["frames"][0]
    assert "exc" not in last


def test_a_with_block_that_swallows_the_exception_keeps_the_row_until_the_block_is_left(trace_run):
    r = trace_run("""
        class Quiet:
            def __enter__(self):
                return self
            def __exit__(self, *exc):
                return True
        with Quiet():
            raise ValueError("x")
        print("after")
    """)
    assert r.done["status"] == "ok"
    seen = lines_of(r, "<module>")
    assert 7 in seen and 8 not in seen and 9 not in seen  # the raise, the exit of the with; not the print after it
    # the module frame still shows it while __exit__ runs
    t = r.trace()
    exit_steps = [row["idx"] for row in t.rows() if row["line"] == 5 and row["event"] == 1]
    assert exit_steps
    module = t.state(exit_steps[0])["frames"][0]
    assert module["exc"] == "ValueError('x')"


def test_a_return_in_a_finally_swallows_the_exception(trace_run):
    r = trace_run("""
        def f():
            try:
                raise ValueError("lost")
            finally:
                return 1
        f()
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    ret = [row["idx"] for row in t.rows() if row["event"] == 2 and row["line"] == 5][0]
    assert "exc" not in t.state(ret)["frames"][-1]
    assert [ev for _, ev, line, _ in flights(r) if line == 5] == [1]  # the finally line itself, before the return


def test_an_uncaught_exception_stays_on_the_frame_of_the_last_step(trace_run):
    r = trace_run("""
        def f():
            raise RuntimeError("fatal")
        f()
    """)
    assert r.done["status"] == "exception"
    t = r.trace()
    last = t.state(t.count() - 1)["frames"]
    assert [(f["name"], f.get("exc")) for f in last] == [("<module>", "RuntimeError('fatal')")]


@pytest.mark.parametrize("raised, text", [
    ("KeyError('b')", "KeyError('b')"),
    ("ValueError()", "ValueError()"),
    ("ValueError('a', 2)", "ValueError('a', 2)"),
    ("OSError(2, 'gone')", "FileNotFoundError(2, 'gone')"),
    ("Exception(None, [1])", "Exception(None, <list>)"),
])
def test_the_text_is_the_type_and_the_arguments_as_repr_prints_them(trace_run, raised, text):
    r = trace_run("raise %s" % raised)
    assert r.done["status"] == "exception"
    t = r.trace()
    assert t.state(t.count() - 1)["frames"][-1]["exc"] == text


def test_the_text_of_a_user_exception_runs_no_program_code(trace_run):
    r = trace_run("""
        class Mine(Exception):
            def __str__(self):
                raise AssertionError("must not run")
            def __repr__(self):
                raise AssertionError("must not run")
        raise Mine("x", 1)
    """)
    assert r.done["status"] == "exception"
    t = r.trace()
    assert t.state(t.count() - 1)["frames"][-1]["exc"] == "Mine('x', 1)"


def test_a_long_text_is_cut(trace_run):
    r = trace_run("raise ValueError(%s)" % ", ".join(repr("x" * 90) for _ in range(10)))
    t = r.trace()
    text = t.state(t.count() - 1)["frames"][-1]["exc"]
    assert len(text) <= 200 and text.endswith("...")


def test_the_row_stays_while_an_exception_unwinds_through_a_comprehension_in_a_function(trace_run):
    r = trace_run("""
        def conv(d):
            nums = [int(s) for s in d]
            return nums
        try:
            conv(["1", "x"])
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    # every step of conv from its exception step on (the comprehension's own line runs again on 3.12+) has the row
    steps = [(row["idx"], row["event"], t.state(row["idx"])["frames"][-1]) for row in t.rows()]
    steps = [(i, ev, f) for i, ev, f in steps if f["name"] == "conv"]
    first = [n for n, (_, ev, _) in enumerate(steps) if ev == 3][0]
    assert [i for i, _, f in steps[first:] if "exc" not in f] == []


def test_the_row_stays_while_an_exception_unwinds_through_a_comprehension_at_module_level(trace_run):
    r = trace_run("""
        data = ["1", "x"]
        nums = [int(s) for s in data]
        print(nums)
    """)
    assert r.done["status"] == "exception"
    t = r.trace()
    last = t.count() - 1
    # from the exception step to the end, each step on the line of the comprehension shows the row
    first = [row["idx"] for row in t.rows() if row["event"] == 3 and row["line"] == 2][0]
    shown = {i for i, *_ in flights(r)}
    assert [i for i in range(first, last + 1) if i not in shown] == []


def test_a_comprehension_that_does_not_raise_never_shows_the_row_and_a_handler_after_it_clears_it(trace_run):
    r = trace_run("""
        def conv(d):
            try:
                return [int(s) for s in d]
            except ValueError:
                return []
        conv(["1", "x"])
        conv(["1"])
    """)
    assert r.done["status"] == "ok"
    # the row is on the comprehension line until the except clause (line 5) runs, never after
    assert set(lines_of(r, "conv")) == {3}


def test_the_row_stays_through_each_cleanup_line_of_nested_comprehensions_in_a_function(trace_run):
    r = trace_run("""
        def f(m):
            return [[int(s) for s in row] for row in m]
        try:
            f([["1"], ["x"]])
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    # each level of an inlined comprehension runs the line again on the way out (3.12+): the row stays on all of them
    steps = [(row["idx"], row["event"], t.state(row["idx"])["frames"][-1]) for row in t.rows()]
    steps = [(i, ev, f) for i, ev, f in steps if f["name"] == "f"]
    first = [n for n, (_, ev, _) in enumerate(steps) if ev == 3][0]
    assert [i for i, _, f in steps[first:] if "exc" not in f] == []


def test_the_row_stays_through_each_cleanup_line_of_nested_comprehensions_at_module_level(trace_run):
    r = trace_run("""
        m = [["1"], ["x"]]
        nums = [[int(s) for s in row] for row in m]
        print(nums)
    """)
    assert r.done["status"] == "exception"
    t = r.trace()
    first = [row["idx"] for row in t.rows() if row["event"] == 3 and row["line"] == 2][0]
    shown = {i for i, *_ in flights(r)}
    assert [i for i in range(first, t.count()) if i not in shown] == []


def test_a_line_after_the_comprehensions_does_not_keep_the_row(trace_run):
    r = trace_run("""
        def f(m):
            try:
                return [[int(s) for s in row] for row in m]
            except ValueError:
                x = [[1] for _ in m]
                return x
        f([["1"], ["x"]])
    """)
    assert r.done["status"] == "ok"
    assert set(lines_of(r, "f")) == {3}


def test_the_row_stays_through_a_comprehension_that_raises_in_an_except_clause(trace_run):
    r = trace_run("""
        def f(d):
            try:
                return 1 / 0
            except ZeroDivisionError:
                xs = [int(s) for s in d]
                return xs
        try:
            f(["1", "x"])
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    # the new exception is raised on line 5 (an except clause): its row stays through the line that runs again
    steps = [(row["idx"], row["event"], t.state(row["idx"])["frames"][-1]) for row in t.rows()]
    steps = [(i, ev, f) for i, ev, f in steps if f["name"] == "f" and ev != 0]
    first = [n for n, (_, ev, _) in enumerate(steps) if ev == 3][-1]
    assert [i for i, _, f in steps[first:] if "exc" not in f] == []


def test_a_with_body_statement_that_spans_several_lines_keeps_the_row_through_the_exit_of_the_with(trace_run):
    r = trace_run("""
        class CM:
            def __enter__(self):
                return self
            def __exit__(self, *exc):
                return False
        def g(b):
            with CM():
                result = max(
                    1,
                    10 // b)
        try:
            g(0)
        except ZeroDivisionError:
            pass
    """)
    assert r.done["status"] == "ok"
    t = r.trace()
    raised = next(row["idx"] for row in t.rows() if row["event"] == 3)
    inside = ("g", "__exit__")
    g_steps = [row["idx"] for row in t.rows()
               if row["idx"] > raised and t.state(row["idx"])["frames"][-1]["name"] in inside]
    assert g_steps  # the exit line of the with, the call of __exit__, its lines and return, the return of g
    for idx in g_steps:
        assert "exc" in t.state(idx)["frames"][1], idx


@pytest.mark.parametrize("clause", ["(TypeError,\n                KeyError)", "errs"])
def test_an_except_clause_with_a_multi_line_or_bound_tuple_of_other_classes_keeps_the_row_through_the_finally(
        trace_run, clause):
    r = trace_run("""
        errs = (TypeError, KeyError)
        def g():
            try:
                raise ValueError("w")
            except %s:
                pass
            finally:
                c = 3
        try:
            g()
        except ValueError:
            pass
    """ % clause)
    assert r.done["status"] == "ok"
    finally_line = 9 if "\n" in clause else 8
    assert finally_line in lines_of(r, "g", 1)
