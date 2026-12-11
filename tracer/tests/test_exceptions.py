"""Outcome (caught or not) of each raise occurrence in the exceptions table (F38)."""
import os
import signal
import sqlite3
import sys

import pytest


def printed_err(r):
    return "".join(text for _, stream, text in r.trace().output() if stream == 2)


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


def test_an_uncaught_exception_whose_context_raises_still_ends_the_run(trace_run):
    r = trace_run("""
        class E(Exception):
            @property
            def __context__(self):
                raise RuntimeError("no context")
        raise E("boom")
    """)
    assert r.done["status"] == "exception", r.stderr
    row = r.trace().exceptions()[-1]
    assert row["type"] == "E" and row["message"] == "boom"
    assert 'line 5, in <module>' in row["traceback"] and "boom" in row["traceback"]
    assert "boom" in printed_err(r)


def test_an_uncaught_cause_property_that_raises_still_ends_the_run(trace_run):
    r = trace_run("""
        class E(Exception):
            @property
            def __cause__(self):
                raise RuntimeError("no cause")
        raise E("boom")
    """)
    assert r.done["status"] == "exception", r.stderr
    row = r.trace().exceptions()[-1]
    assert row["type"] == "E" and row["message"] == "boom"
    assert 'line 5, in <module>' in row["traceback"] and "boom" in row["traceback"]


def test_a_program_frame_below_a_tracer_frame_stays_in_the_uncaught_traceback(trace_run):
    r = trace_run("""
        class P:
            def __str__(self):
                raise ValueError("p")
        input(P())
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "line 3, in __str__" in text and "stepscope_tracer" not in text
    assert "line 3, in __str__" in printed_err(r) and "stepscope_tracer" not in printed_err(r)


def test_library_frames_called_by_a_program_frame_below_a_tracer_frame_stay(trace_run):
    r = trace_run("""
        import json
        class P:
            def __str__(self):
                return json.loads("x")
        input(P())
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "in __str__" in text and "decoder.py" in text and "stepscope_tracer" not in text
    assert "decoder.py" in printed_err(r) and "stepscope_tracer" not in printed_err(r)


@pytest.mark.skipif(sys.platform == "win32", reason="needs POSIX signals")
def test_an_uncaught_traceback_after_sigint_at_an_input_wait_shows_only_program_frames(start):
    r = start('input("name? ")\n')
    r.until("input_request")
    r.proc.send_signal(signal.SIGINT)
    assert r.until("done")["status"] == "exception"
    text = r.trace().exceptions()[-1]["traceback"]
    files = [line.split('"')[1] for line in text.splitlines() if line.startswith("  File ")]
    assert files and set(files) == {r.entry}
    assert "stepscope_tracer" not in printed_err(r)
    r.proc.wait(timeout=30)


def test_an_uncaught_traceback_at_eof_shows_only_program_frames(trace_run):
    r = trace_run("""
        x = 1
        input("go? ")
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "EOFError" in text and "stepscope_tracer" not in text
    assert "stepscope_tracer" not in printed_err(r) and 'line 2, in <module>' in printed_err(r)


@pytest.mark.skipif(sys.platform == "win32", reason="needs POSIX signals")
def test_an_uncaught_traceback_after_sigint_at_a_pause_shows_only_program_frames(start):
    r = start("while True:\n    pass\n", limit=50)
    assert r.until("limit_reached")["steps"] == 50
    r.proc.send_signal(signal.SIGINT)
    assert r.until("done")["status"] == "exception"
    text = r.trace().exceptions()[-1]["traceback"]
    assert "KeyboardInterrupt" in text and "stepscope_tracer" not in text
    assert "stepscope_tracer" not in printed_err(r)
    files = [line.split('"')[1] for line in text.splitlines() if line.startswith("  File ")]
    assert set(files) == {r.entry}  # no threading.py frame under the module frame
    r.proc.wait(timeout=30)


def test_an_uncaught_chained_traceback_after_eof_shows_only_program_frames(trace_run):
    r = trace_run("""
        try:
            input("go? ")
        except EOFError:
            raise ValueError("no input")
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "During handling" in text and "EOFError" in text and "ValueError" in text
    assert "stepscope_tracer" not in text and "stepscope_tracer" not in printed_err(r)


def test_an_uncaught_traceback_through_cause_only_shows_only_program_frames(trace_run):
    r = trace_run("""
        try:
            input("go? ")
        except EOFError as e:
            err = e
        raise ValueError("no input") from err
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "direct cause" in text and "EOFError" in text and "ValueError" in text
    assert "stepscope_tracer" not in text and "stepscope_tracer" not in printed_err(r)


def test_an_uncaught_traceback_keeps_library_frames_before_the_tracer(trace_run):
    r = trace_run("""
        import json
        json.loads("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "decoder.py" in text and "stepscope_tracer" not in text
    assert "decoder.py" in printed_err(r) and "stepscope_tracer" not in printed_err(r)


def test_print_diagnostic_survives_an_exception_that_cannot_be_formatted():
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from stepscope_tracer.tracer import print_diagnostic

    class E(Exception):
        @property
        def __context__(self):
            raise RuntimeError("no context")

    try:
        raise E("boom")
    except E:
        print_diagnostic()


RETAINED_INNER = """
    errors = []
    def f():
        try:
            raise ValueError("outer")
        finally:
            try:
                1 / 0
            except ZeroDivisionError as e:
                errors.append(e)
    %s
"""


def test_an_inner_exception_kept_alive_in_a_finally_does_not_hide_the_uncaught_outer_one(trace_run):
    r = trace_run(RETAINED_INNER % "f()")
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ZeroDivisionError": [1], "ValueError": [0, 0, 0]}


def test_an_inner_exception_kept_alive_in_a_finally_does_not_hide_the_caught_outer_one(trace_run):
    r = trace_run(RETAINED_INNER % "try:\n        f()\n    except ValueError:\n        pass")
    assert r.done["status"] == "ok"
    assert outcomes(r.trace()) == {"ZeroDivisionError": [1], "ValueError": [1, 1]}


CLEANUP_THROUGH_UNTRACED = {
    "main.py": """
        import helper
        def cleanup():
            x = 1
            return x
        def g():
            raise ValueError("origin")
        def f():
            helper.call(g, cleanup)
        %s
    """,
    "helper.py": """
        def call(fn, cleanup):
            try:
                fn()
            finally:
                cleanup()
    """,
}


def cleanup_program(call):
    return dict(CLEANUP_THROUGH_UNTRACED, **{"main.py": CLEANUP_THROUGH_UNTRACED["main.py"] % call})


def test_a_cleanup_callback_run_by_an_untraced_frame_does_not_catch_the_exception(trace_run):
    r = trace_run(cleanup_program("f()"), exclude=("helper.py",))
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ValueError": [0, 0, 0, 0]}


def test_an_exception_that_an_untraced_frame_lets_through_a_cleanup_callback_is_caught_later(trace_run):
    r = trace_run(cleanup_program("try:\n            f()\n        except ValueError:\n            pass"),
                  exclude=("helper.py",))
    assert r.done["status"] == "ok"
    assert outcomes(r.trace()) == {"ValueError": [1, 1, 1]}


def test_a_library_call_that_swallows_many_callback_exceptions_leaves_them_all_caught(trace_run):
    r = trace_run("""
        import copy
        class A:
            def __getattr__(self, name):
                raise AttributeError(name)
        xs = [A() for i in range(2000)]
        copy.deepcopy(xs)
    """)
    assert r.done["status"] == "ok", r.stderr
    caught = outcomes(r.trace())["AttributeError"]
    assert len(caught) >= 2000 and set(caught) == {1}


def test_an_uncaught_infinite_recursion_is_reported_in_a_few_lines_as_natively(trace_run):
    r = trace_run("""
        def f(n):
            return f(n + 1)
        f(0)
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    lines = text.splitlines()
    assert len(lines) <= 14, len(lines)
    assert lines[-1].startswith("RecursionError: maximum recursion depth exceeded")
    repeated = [line for line in lines if "Previous line repeated" in line]
    assert len(repeated) == 1 and int(repeated[0].split()[3]) > 900 and repeated[0].endswith("more times]")
    assert text.count("line 2, in f") == 3 and "line 3, in <module>" in text
    assert printed_err(r).endswith(text)
    # The line the editor underlines: the earliest row of the trailing run of uncaught rows
    # with the type and message of the last one (Editor.tsx originStep).
    t = r.trace()
    rows = t.exceptions()
    last = rows[-1]
    first = len(rows) - 1
    while first > 0 and not rows[first - 1]["caught"] and \
            (rows[first - 1]["type"], rows[first - 1]["message"]) == (last["type"], last["message"]):
        first -= 1
    assert not last["caught"] and last["step"] == t.count() - 1
    origin = t.row(rows[first]["step"])
    assert (origin["file_id"], origin["line"]) == (0, 2)  # the recursive call, not the def
    for shown in (text, "".join(o[2] for o in t.output() if o[1] == 2)):
        assert "stepscope_tracer" not in shown and "global_trace" not in shown
        assert "line 1, in f" not in shown  # the callee that never started
        frames = [x for x in shown.splitlines() if x.startswith("  File")]
        assert frames[-1].endswith("line 2, in f")


@pytest.mark.parametrize("calls,collapsed", [(3, None), (4, "  [Previous line repeated 1 more time]"),
                                              (6, "  [Previous line repeated 3 more times]")])
def test_a_repeated_traceback_line_is_collapsed_after_three_shows_as_natively(trace_run, calls, collapsed):
    r = trace_run("""
        def f(n):
            if n:
                return f(n - 1)
            raise ValueError("x")
        f(%d)
    """ % calls)
    text = r.trace().exceptions()[-1]["traceback"]
    assert text.count("line 3, in f") == min(calls, 3)
    assert ("Previous line repeated" in text) == (collapsed is not None)
    if collapsed:
        assert collapsed + "\n" in text and text.index(collapsed) < text.index("line 4, in f")


CONTEXT_MANAGERS = {
    "plain yield": "print('start')\n            yield\n            print('end')",
    "try finally": "try:\n                yield\n            finally:\n                print('end')",
}


@pytest.mark.parametrize("body", CONTEXT_MANAGERS.values(), ids=CONTEXT_MANAGERS.keys())
def test_a_contextmanager_that_lets_an_uncaught_error_through_keeps_every_row_uncaught(trace_run, body):
    r = trace_run("""
        from contextlib import contextmanager
        @contextmanager
        def timer():
            %s
        with timer():
            x = 1 / 0
    """ % body)
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ZeroDivisionError": [0, 0, 0]}


def test_a_traced_cleanup_that_raises_and_catches_does_not_catch_the_pending_exception(trace_run):
    files = dict(CLEANUP_THROUGH_UNTRACED, **{"main.py": """
        import helper
        def inner():
            raise KeyError("k")
        def cleanup():
            try:
                inner()
            except KeyError:
                pass
        def g():
            raise ValueError("origin")
        def f():
            helper.call(g, cleanup)
        f()
    """})
    r = trace_run(files, exclude=("helper.py",))
    assert r.done["status"] == "exception"
    assert outcomes(r.trace()) == {"ValueError": [0, 0, 0, 0], "KeyError": [1, 1]}


def origins(trace):
    """(type, caught, line of the origin step) of every row, in write order."""
    line_of = {row["idx"]: row["line"] for row in trace.rows()}
    return [(e["type"], e["caught"], line_of[e["origin"]]) for e in trace.exceptions()]


def test_every_row_of_one_propagation_carries_the_step_where_it_was_raised(trace_run):
    r = trace_run("""
        def inner():
            return [][1]
        def middle():
            inner()
        middle()
    """)
    assert r.done["status"] == "exception"
    rows = r.trace().exceptions()
    assert len(rows) == 4  # inner, middle, module, and the uncaught step
    assert {e["origin"] for e in rows} == {rows[0]["step"]}
    assert origins(r.trace()) == [("IndexError", 0, 2)] * 4


def test_a_cleanup_exception_between_the_rows_of_one_propagation_does_not_move_its_origin(trace_run):
    r = trace_run("""
        def inner():
            return [][1]
        def wrapper():
            try:
                inner()
            finally:
                try:
                    raise ValueError("cleanup")
                except ValueError:
                    pass
        wrapper()
    """)
    assert r.done["status"] == "exception"
    got = origins(r.trace())
    # The caught ValueError is between the IndexError rows; every IndexError row still points to line 2.
    assert ("ValueError", 1, 8) in got
    index_error_lines = [line for kind, _, line in got if kind == "IndexError"]
    assert index_error_lines == [2] * len(index_error_lines)
    last = r.trace().exceptions()[-1]
    assert last["type"] == "IndexError" and last["caught"] == 0 and last["step"] == r.done["steps"] - 1


def test_an_exception_raised_again_in_another_frame_has_its_own_origin(trace_run):
    r = trace_run("""
        def f():
            try:
                raise KeyError("a")
            except KeyError:
                pass
            raise ValueError("b")
        try:
            f()
        except ValueError:
            pass
    """)
    assert r.done["status"] == "ok"
    assert origins(r.trace()) == [("KeyError", 1, 3), ("ValueError", 1, 6), ("ValueError", 1, 6)]


def test_a_bare_raise_in_an_except_clause_keeps_the_origin_of_the_original_raise(trace_run):
    r = trace_run("""
        try:
            [][1]
        except IndexError:
            print("log")
            raise
    """)
    assert r.done["status"] == "exception"
    got = origins(r.trace())
    assert {kind for kind, _, _ in got} == {"IndexError"}
    assert {line for _, _, line in got} == {2}
    last = r.trace().exceptions()[-1]
    assert last["caught"] == 0 and last["step"] == r.done["steps"] - 1


def test_a_raise_from_another_exception_has_the_origin_of_its_own_raise(trace_run):
    r = trace_run("""
        try:
            [][1]
        except IndexError as e:
            raise RuntimeError("wrapped") from e
    """)
    assert r.done["status"] == "exception"
    got = origins(r.trace())
    # The IndexError was caught at line 4; the RuntimeError propagates from line 4 too, and its rows all say so.
    assert ("IndexError", 1, 2) in got
    runtime = [(caught, line) for kind, caught, line in got if kind == "RuntimeError"]
    assert runtime and {line for _, line in runtime} == {4}
    last = r.trace().exceptions()[-1]
    assert last["type"] == "RuntimeError" and last["caught"] == 0 and last["step"] == r.done["steps"] - 1


needs_groups = pytest.mark.skipif(sys.version_info < (3, 11), reason="ExceptionGroup is 3.11+")


@needs_groups
def test_an_uncaught_taskgroup_failure_shows_the_exception_of_the_task(trace_run):
    r = trace_run("""
        import asyncio
        async def boom():
            raise ValueError("wrong")
        async def main():
            async with asyncio.TaskGroup() as tg:
                tg.create_task(boom())
        asyncio.run(main())
    """)
    assert r.done["status"] == "exception", r.stderr
    for text in (r.trace().exceptions()[-1]["traceback"], printed_err(r)):
        assert "ExceptionGroup: unhandled errors in a TaskGroup (1 sub-exception)" in text
        assert "ValueError: wrong" in text and "line 3, in boom" in text and "raise ValueError" in text
        assert "<list>" not in text and "stepscope_tracer" not in text


@needs_groups
def test_group_sub_exceptions_are_read_without_running_program_properties(trace_run):
    r = trace_run("""
        class G(ExceptionGroup):
            @property
            def exceptions(self):
                raise RuntimeError("hook")
            @property
            def message(self):
                raise RuntimeError("hook")
        raise G("grp", [ValueError("a")])
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "G: grp (1 sub-exception)" in text and "ValueError: a" in text and "hook" not in text


@needs_groups
def test_group_sub_exceptions_are_bounded_and_the_omission_is_shown(trace_run):
    r = trace_run("""
        def nest(n):
            e = ValueError("leaf")
            for i in range(n):
                e = ExceptionGroup("level%d" % i, [e])
            return e
        raise ExceptionGroup("top", [KeyError(i) for i in range(30)] + [nest(50)])
    """)
    assert r.done["status"] == "exception", r.stderr
    text = r.trace().exceptions()[-1]["traceback"]
    assert "KeyError: 9" in text and "KeyError: 10" not in text
    assert "more sub-exception" in text and len(text) < 20000


DELEGATED = {
    "helper": """
        def bad():
            raise ValueError("x")
        def reraiser():
            raise
        try:
            bad()
        except ValueError:
            reraiser()
    """,
    "exit": """
        def bad():
            raise ValueError("x")
        class CM:
            def __enter__(self):
                return self
            def __exit__(self, t, v, tb):
                raise
        with CM():
            bad()
    """,
    "nested helper": """
        def bad():
            raise ValueError("x")
        def inner():
            raise
        def outer():
            inner()
        def f():
            try:
                bad()
            except ValueError:
                outer()
        f()
    """,
}


@pytest.mark.parametrize("source", DELEGATED.values(), ids=DELEGATED.keys())
def test_a_bare_reraise_in_a_helper_keeps_the_original_raise_as_the_origin(trace_run, source):
    r = trace_run(source)
    assert r.done["status"] == "exception", r.stderr
    t = r.trace()
    first = t.exceptions()[0]["step"]
    rows = [(e["caught"], e["origin"]) for e in t.exceptions()]
    assert rows == [(0, first)] * len(rows), rows
    assert t.exceptions()[0]["traceback"].splitlines()[-1] == "ValueError: x"
    assert first == t.steps_at(2, "exception")[0]  # the raise in bad()


def test_an_explicit_raise_of_the_caught_instance_in_a_helper_is_a_new_origin(trace_run):
    r = trace_run("""
        def again(e):
            raise e
        try:
            raise ValueError("x")
        except ValueError as e:
            try:
                again(e)
            except ValueError:
                pass
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    steps = [e["step"] for e in t.exceptions()]
    assert [e["caught"] for e in t.exceptions()] == [1] * len(steps) and len(set(steps)) == len(steps)


def test_exceptions_are_indexed_by_step_and_by_origin(trace_run):
    r = trace_run("x = 1\n")
    db = sqlite3.connect(r.db)
    names = db.execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='exceptions'")
    indexes = {name: [c[2] for c in db.execute("PRAGMA index_info(%s)" % name)] for (name,) in names.fetchall()}
    assert indexes == {"exceptions_step": ["step"], "exceptions_origin": ["origin"]}


def test_a_finished_yield_from_and_await_are_not_exceptions(trace_run):
    r = trace_run("""
        import asyncio
        def inner():
            yield 1
            return 2
        def outer():
            return (yield from inner())
        async def leaf():
            await asyncio.sleep(0)
            return 1
        async def main():
            return await leaf() + await leaf()
        assert list(outer()) == [1]
        assert asyncio.run(main()) == 2
    """)
    t = r.trace()
    assert r.done["status"] == "ok"
    assert t.exceptions() == []
    assert [row["idx"] for row in t.rows() if row["event"] == 3] == []


def test_a_stop_iteration_raised_by_the_program_is_still_recorded(trace_run):
    r = trace_run("""
        def inner():
            yield 1
            return 2
        def outer():
            return (yield from inner())
        list(outer())
        g = inner()
        list(g)
        try:
            next(g)
        except StopIteration:
            pass
    """)
    assert outcomes(r.trace()) == {"StopIteration": [1]}


def test_the_end_of_a_for_over_a_generator_is_not_an_exception(trace_run):
    r = trace_run("""
        def g():
            yield 1
            return 5
        for x in g():
            pass
        for y in g():
            pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


def test_the_end_of_an_async_for_is_not_an_exception(trace_run):
    r = trace_run("""
        import asyncio
        async def agen():
            yield 1
            yield 2
        async def main():
            async for x in agen():
                pass
            return [y async for y in agen()]
        assert asyncio.run(main()) == [1, 2]
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


def test_a_next_past_the_end_of_a_generator_inside_a_for_is_still_recorded(trace_run):
    r = trace_run("""
        def g():
            yield 1
            return 5
        for x in g():
            pass
        it = g()
        for x in it:
            pass
        try:
            next(it)
        except StopIteration:
            pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert outcomes(r.trace()) == {"StopIteration": [1]}


def test_an_anext_past_the_end_of_an_async_generator_outside_an_async_for_is_still_recorded(trace_run):
    r = trace_run("""
        import asyncio
        async def agen():
            yield 1
        async def main():
            it = agen()
            async for x in it:
                pass
            try:
                await it.__anext__()
            except StopAsyncIteration:
                pass
        asyncio.run(main())
    """)
    assert r.done["status"] == "ok", r.stderr
    assert outcomes(r.trace()) == {"StopAsyncIteration": [1]}


# except* is a syntax error before 3.11: the program stays in a string, which is not parsed there.
LEFTOVER = """
    try:
        raise ExceptionGroup("two", [ValueError("a"), TypeError("b")])
    except* ValueError:
        pass
"""
RERAISED_ANEW = """
    try:
        raise ExceptionGroup("two", [ValueError("a"), TypeError("b")])
    except* ValueError:
        raise ExceptionGroup("fresh", [KeyError("k")])
"""


@needs_groups
def test_what_is_left_of_a_group_after_except_star_keeps_the_origin_of_the_raise(trace_run):
    r = trace_run(LEFTOVER)
    t = r.trace()
    assert r.done["status"] == "exception", r.stderr
    rows = t.exceptions()
    first, last = rows[0], rows[-1]
    assert first["step"] == t.steps_at(2, "exception")[0]
    assert last["origin"] == first["step"] and last["caught"] == 0
    assert "TypeError: b" in last["traceback"] and "ValueError: a" not in last["traceback"]


@needs_groups
def test_a_group_raised_anew_in_an_except_star_handler_has_its_own_origin(trace_run):
    r = trace_run(RERAISED_ANEW)
    t = r.trace()
    assert r.done["status"] == "exception", r.stderr
    rows = t.exceptions()
    fresh = [e for e in rows if "fresh" in e["message"]]
    assert fresh and all(e["origin"] == fresh[0]["step"] for e in fresh)
    assert fresh[0]["origin"] != rows[0]["step"]
    assert rows[-1]["caught"] == 0 and rows[-1]["origin"] != rows[0]["step"]


MUTUAL_RECURSION = """
    def even(n):
        if n == 0:
            raise ValueError("bottom")
        return odd(n - 1)
    def odd(n):
        return even(n - 1)
    even(%d)
"""


def test_a_deep_unwind_stores_each_traceback_segment_once(trace_run):
    depth = 800
    r = trace_run(MUTUAL_RECURSION % depth)
    assert r.done["status"] == "exception", r.stderr
    t = r.trace()
    path = t.files()[0]["path"]
    stored = t.stored_tracebacks()
    rows = t.exceptions()
    assembled = [row["traceback"] for row in rows]
    # The row of the outermost frame, before the uncaught row: the full text of the unwind.
    frames = ['  File "%s", line 7, in <module>\n' % path]
    for n in range(depth, -1, -1):
        name, line = ("even", 4 if n else 3) if n % 2 == 0 else ("odd", 6)
        frames.append('  File "%s", line %d, in %s\n' % (path, line, name))
    expected = "Traceback (most recent call last):\n" + "".join(frames) + "ValueError: bottom\n"
    assert assembled[-2] == expected
    assert len(rows) >= depth
    assert sum(len(text) for text in stored) <= 3 * max(len(text) for text in assembled)


def test_the_full_traceback_text_is_built_only_when_it_is_stored(tmp_path):
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from stepscope_tracer.store import Store
    store = Store(str(tmp_path / "t.sqlite"))
    built = []

    def text(label):
        built.append(label)
        return label

    tail = "ValueError: x\n"
    first = store.add_exception(1, "ValueError", "x", lambda: text("full"), None, (["  a\n"], tail))
    store.add_exception(2, "ValueError", "x", lambda: text("again"), first, (["  b\n", "  a\n"], tail))
    try:
        assert built == ["full"]
        assert store.exceptions[1][4].endswith("  b\n")
    finally:
        store.close()


def test_a_throw_into_a_delegating_generator_that_catches_it_does_not_crash_the_tracer(trace_run):
    r = trace_run("""
        def inner():
            try:
                x = yield 1
                yield x
            except KeyError:
                return 9
        def outer():
            r = yield from inner()
            yield r
        g = outer(); next(g); g.send(4)
        print(g.throw(KeyError))
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["9\n"]


COUNTDOWN = """
    class Countdown:
        def __init__(self, n):
            self.n = n
        def __iter__(self):
            return self
        def __next__(self):
            if self.n == 0:
                raise StopIteration
            self.n -= 1
            return self.n
"""


def test_a_for_over_a_class_iterator_leaves_no_exception_rows(trace_run):
    r = trace_run(COUNTDOWN + """
    for x in Countdown(3):
        pass
    for x in Countdown(2):
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    assert t.exceptions() == []
    assert [c["ret"] for c in t.calls() if c["func"] == "__next__"][-1] is None  # no value for the ending call


def test_a_stop_iteration_raised_by_a_function_a_for_calls_through_map_is_still_recorded(trace_run):
    r = trace_run("""
    def f(x):
        if x == 2:
            raise StopIteration
        return x
    it = iter([5])
    for y in map(f, [1, 2, 3]):
        print(y)
    for y in map(lambda x: (x, next(it)), [1, 2]):
        print(y)
    """)
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    assert [o[2] for o in t.output()] == ["1\n", "(1, 5)\n"]
    # each StopIteration: the raise in the function and its arrival at the for
    assert outcomes(t) == {"StopIteration": [1, 1, 1, 1]}


def test_a_for_over_a_class_iterator_that_wraps_next_leaves_no_exception_rows(trace_run):
    r = trace_run("""
    class Wrap:
        def __init__(self, items):
            self.it = iter(items)
        def __iter__(self):
            return self
        def __next__(self):
            return next(self.it)
    for x in Wrap([1, 2]):
        pass
    print([x for x in Wrap([3])])
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


def test_a_stop_iteration_caught_by_the_students_own_try_is_still_recorded(trace_run):
    r = trace_run(COUNTDOWN + """
    it = Countdown(1)
    for x in it:
        pass
    try:
        next(it)
    except StopIteration:
        pass
    try:
        next(iter([]))
    except StopIteration:
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    # the raise in __next__ and its arrival in the module, then the one of the empty list iterator
    assert outcomes(r.trace()) == {"StopIteration": [1, 1, 1]}


def test_an_async_for_over_an_async_iterator_that_awaits_leaves_no_exception_rows(trace_run):
    r = trace_run("""
    import asyncio
    class Count:
        def __init__(self, n):
            self.n = n
        def __aiter__(self):
            return self
        async def __anext__(self):
            await asyncio.sleep(0)
            if self.n == 0:
                raise StopAsyncIteration
            self.n -= 1
            return self.n
    async def main():
        async for x in Count(3):
            pass
        async for x in Count(2):
            pass
    asyncio.run(main())
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


def test_a_for_over_a_class_iterator_whose_next_has_a_comprehension_leaves_no_exception_rows(trace_run):
    r = trace_run("""
    class Pairs:
        def __init__(self, items):
            self.items = list(items)
        def __iter__(self):
            return self
        def __next__(self):
            if not self.items:
                raise StopIteration
            return [i * 2 for i in [self.items.pop()]]
    for x in Pairs([1, 2]):
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


def test_a_class_iterator_with_its_own_try_is_still_recorded(trace_run):
    # A handler in __next__ may catch the StopIteration: it is recorded as before, not guessed away.
    r = trace_run("""
    class Wrap:
        def __init__(self, items):
            self.it = iter(items)
        def __iter__(self):
            return self
        def __next__(self):
            try:
                return next(self.it)
            except StopIteration:
                raise
    for x in Wrap([1]):
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert {e["type"] for e in r.trace().exceptions()} == {"StopIteration"}


@pytest.mark.skipif(sys.version_info < (3, 11), reason="3.9 and 3.10 scan the whole function for a handler")
@pytest.mark.parametrize("clause", [
    "except IndexError:\n                raise StopIteration",
    "except IndexError:\n                raise StopIteration from None",
    "except IndexError as e:\n                raise StopIteration",
    "except IndexError as e:\n                raise StopIteration from None",
])
def test_an_iterator_that_turns_index_error_into_stop_iteration_leaves_only_the_index_error(trace_run, clause):
    r = trace_run(f"""
    class Items:
        def __init__(self, items):
            self.items = items
            self.index = 0
        def __iter__(self):
            return self
        def __next__(self):
            try:
                item = self.items[self.index]
            {clause}
            self.index += 1
            return item
    for x in Items([1, 2]):
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [e["type"] for e in r.trace().exceptions()] == ["IndexError"]


@pytest.mark.skipif(sys.version_info < (3, 11), reason="3.9 and 3.10 scan the whole function for a handler")
def test_a_students_try_around_next_still_shows_its_rows_after_an_index_error_iterator(trace_run):
    r = trace_run("""
    class Items:
        def __init__(self, items):
            self.items = items
            self.index = 0
        def __iter__(self):
            return self
        def __next__(self):
            try:
                item = self.items[self.index]
            except IndexError:
                raise StopIteration
            self.index += 1
            return item
    it = Items([1])
    for x in it:
        pass
    try:
        next(it)
    except StopIteration:
        pass
    """)
    assert r.done["status"] == "ok", r.stderr
    types = [e["type"] for e in r.trace().exceptions()]
    # one IndexError per exhausted call; the StopIteration of the for leaves no row, the student's try does
    assert types.count("IndexError") == 2
    assert types.count("StopIteration") == 2


def test_an_async_for_over_a_class_async_iterator_leaves_no_exception_rows(trace_run):
    r = trace_run("""
    import asyncio
    class Count:
        def __init__(self, n):
            self.n = n
        def __aiter__(self):
            return self
        async def __anext__(self):
            if self.n == 0:
                raise StopAsyncIteration
            self.n -= 1
            return self.n
    async def main():
        async for x in Count(3):
            pass
        async for x in Count(2):
            pass
    asyncio.run(main())
    """)
    assert r.done["status"] == "ok", r.stderr
    assert r.trace().exceptions() == []


@pytest.mark.skipif(sys.version_info < (3, 14), reason="the monitoring guard that re-arms tracing is 3.14+")
def test_an_atexit_callback_adds_no_step_after_the_uncaught_exception_of_a_deep_recursion(trace_run):
    r = trace_run("""
        import atexit
        atexit.register(lambda: print("bye"))
        def down(n):
            if n == 0:
                raise ValueError("bottom")
            down(n - 1)
        down(150)
    """)
    assert r.done["status"] == "exception", r.stderr
    t = r.trace()
    assert t.rows()[-1]["event"] == 4
    assert [o[2] for o in t.output() if o[1] == 1] == ["bye\n"]
