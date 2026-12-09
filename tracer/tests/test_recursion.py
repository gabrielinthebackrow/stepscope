"""The recursion limit behaves as in the same interpreter without the tracer (tracer#5).

Every program runs natively and under the tracer: what it prints must be identical.

The programs avoid a comparison in the deepest frame: before Python 3.11 `==` enters a C recursion
check of its own, a transient level that no trace event can see.
"""
import subprocess
import sys
import textwrap

import pytest

from harness import prepare_child


def native_output(tmp_path, files, stdin="", stack_limit=None):
    root = tmp_path / "native"
    root.mkdir()
    for name, source in files.items():
        (root / name).write_text(textwrap.dedent(source).lstrip("\n"), encoding="utf-8")
    done = subprocess.run([sys.executable, "-X", "utf8", "main.py"], cwd=str(root),
                          input=stdin, capture_output=True, text=True, timeout=60,
                          preexec_fn=prepare_child(stack_limit=stack_limit) if stack_limit else None)
    assert done.returncode == 0, done.stderr
    return done.stdout


def traced_output(trace_run, files, **opts):
    r = trace_run(files, **opts)
    assert r.done["status"] == "ok", r.stderr
    # A native run with a pipe shows no typed text: leave out the echo of each reply, which comes first.
    pending = [reply + "\n" for reply in opts.get("replies", ())]
    chunks = []
    for _, stream, text in r.trace().output():
        if stream == 1 and pending and text == pending[0]:
            pending.pop(0)
        elif stream == 1:
            chunks.append(text)
    return "".join(chunks)


def same_as_native(tmp_path, trace_run, files, replies=(), **opts):
    expected = native_output(tmp_path, files, "".join(line + "\n" for line in replies), opts.get("stack_limit"))
    assert traced_output(trace_run, files, replies=replies, **opts) == expected
    return expected


def test_a_small_limit_allows_exactly_the_native_depth(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(8)
        def down(n):
            return 1 + down(n - 1) if n else 0
        print(down(5))
        for n in range(12):
            try:
                down(n)
            except RecursionError:
                print("first failure", n)
                break
        print(sys.getrecursionlimit())
    """})
    assert out.startswith("5\nfirst failure ") and out.endswith("\n8\n")


def test_a_larger_limit_fails_at_the_native_depth(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(300)
        depth = 0
        def down():
            global depth
            depth += 1
            down()
        try:
            down()
        except RecursionError:
            print(depth)
    """})
    assert 250 < int(out) < 300


def test_lowering_the_limit_below_the_current_depth_is_refused_as_natively(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        def at_depth(n):
            if n:
                return at_depth(n - 1)
            for limit in range(1, 30):
                try:
                    sys.setrecursionlimit(limit)
                except RecursionError:
                    continue
                sys.setrecursionlimit(1000)
                return limit
        print(at_depth(2), at_depth(10), at_depth(20))
        try:
            sys.setrecursionlimit(5)
            def deep(n):
                return deep(n - 1) if n else sys.setrecursionlimit(3)
            deep(11)
        except RecursionError:
            print("refused")
        print(sys.getrecursionlimit())
    """})
    assert "refused" in out and out.endswith("5\n")


def test_the_depth_that_refuses_a_new_limit_of_250_and_1000_is_the_native_one(tmp_path, trace_run):
    # Python 3.9.0 to 3.9.9 refuse from limit - 50 when the limit is above 200 (3/4 of it below), the
    # others from the limit itself: the first refused depth, near each of them, must be the native one.
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(5000)
        def first_refusal(limit):
            found = []
            def down(depth):
                if depth >= limit - 60 and not found:
                    try:
                        sys.setrecursionlimit(limit)
                    except RecursionError:
                        found.append(depth)
                    else:
                        sys.setrecursionlimit(5000)
                if depth < limit + 5 and not found:
                    down(depth + 1)
            down(1)
            return found
        print(first_refusal(250), first_refusal(1000), sys.getrecursionlimit())
    """})
    assert out.endswith(" 5000\n") and out.count("[") == 2 and "[]" not in out  # both limits were refused


def test_validation_errors_are_those_of_the_interpreter(tmp_path, trace_run):
    same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        for bad in (0, -1, "10", 1.5, None):
            try:
                sys.setrecursionlimit(bad)
            except (TypeError, ValueError) as e:
                print(type(e).__name__, e)
        print(sys.getrecursionlimit())
    """})


def test_frames_of_an_untraced_module_count_towards_the_limit(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {
        "main.py": """
            import sys
            sys.setrecursionlimit(20)
            from helper import down
            for n in range(30):
                try:
                    down(n)
                except RecursionError:
                    print("first failure", n)
                    break
        """,
        "helper.py": """
            def down(n):
                return 1 + down(n - 1) if n else 0
        """,
    }, single_file=True)
    assert out.startswith("first failure ")


def test_callbacks_from_library_code_count_towards_the_limit(tmp_path, trace_run):
    same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(60)
        def walk(n):
            return list(map(lambda i: walk(n - 1), range(1)))[0] if n else 0
        for n in range(60):
            try:
                walk(n)
            except RecursionError:
                print("first failure", n)
                break
    """})


def test_deep_recursion_after_raising_the_limit_works(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(700)
        def down(n):
            return 0 if n == 0 else 1 + down(n - 1)
        print(down(600))
    """})
    assert out == "600\n"


def test_an_uncaught_recursion_error_ends_at_the_line_that_made_the_call(trace_run):
    r = trace_run("""
        def c(n):
            return c(n + 1)
        c(0)
    """)
    assert r.done["status"] == "exception"
    t = r.trace()
    rows = t.exceptions()
    last = rows[-1]
    # The line the editor underlines: the earliest row of the trailing run of uncaught rows
    # with the type and message of the last one (Editor.tsx originStep).
    first = len(rows) - 1
    while first > 0 and not rows[first - 1]["caught"] and \
            (rows[first - 1]["type"], rows[first - 1]["message"]) == (last["type"], last["message"]):
        first -= 1
    assert not last["caught"] and last["step"] == t.count() - 1
    origin = t.row(rows[first]["step"])
    assert (origin["file_id"], origin["line"]) == (0, 2)  # the recursive call, not the def
    for text in (last["traceback"], "".join(o[2] for o in r.trace().output() if o[1] == 2)):
        assert "stepscope_tracer" not in text and "global_trace" not in text
        assert "line 1, in c" not in text  # the callee that never started
        assert text.splitlines()[-1].startswith("RecursionError")
        frames = [x for x in text.splitlines() if x.startswith("  File")]
        assert frames[-1].endswith("line 2, in c")


def test_recursion_through_a_c_wrapper_fails_at_the_native_depth(tmp_path, trace_run):
    same_as_native(tmp_path, trace_run, {"main.py": """
        import functools
        @functools.lru_cache(None)
        def down(n):
            return down(n - 1) + 1 if n else 0
        for n in (100, 520, 1500):
            down.cache_clear()
            try:
                print(down(n))
            except RecursionError:
                print("RecursionError", n)
    """})


@pytest.mark.skipif(sys.version_info < (3, 12),
                    reason="before 3.12 the native read counts levels that the tracer does not")
def test_a_recursion_that_ends_in_input_fails_at_the_native_depth(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        import sys
        sys.setrecursionlimit(12)
        def down(n):
            return down(n - 1) if n else input("name? ")
        for n in range(14):
            try:
                down(n)
                print("ok", n)
            except RecursionError:
                print("first failure", n)
                break
    """}, replies=["Ada"] * 14)
    assert "first failure" in out and "ok 8" in out


@pytest.mark.skipif(sys.version_info < (3, 11),
                    reason="before 3.11 the native run counts the sum call too and fails at 530")
def test_a_warmed_recursion_through_sum_map_reaches_the_native_depth(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        def walk(n):
            return 1 + sum(map(walk, (n - 1,))) if n else 0
        for n in range(25):
            walk(n)
        print(walk(530))
    """})
    assert out == "530\n"


FIRST_FAILURE = """
    import functools, sys
    sys.setrecursionlimit(%d)
    def w(n):
        return %s
    for n in range(25):  # warm: the interpreter specializes the calls
        w(n)
    ok, failing = 25, %d
    while failing - ok > 1:
        mid = (ok + failing) // 2
        try:
            w(mid)
            ok = mid
        except RecursionError:
            failing = mid
    print("first failure", failing)
"""
BUILTIN_RECURSIONS = {  # the builtins that the 3.11 interpreter counts even when warm
    "max": (1000, "1 + max(w(c) for c in (n - 1,)) if n else 0", 700),
    "any": (200, "any(map(w, (n - 1,))) if n else True", 250),
    "reduce": (200, "functools.reduce(lambda a, c: a + w(c), (n - 1,), 1) if n else 0", 250),
}


@pytest.mark.parametrize("case", BUILTIN_RECURSIONS.values(), ids=BUILTIN_RECURSIONS.keys())
def test_recursion_through_a_counted_builtin_fails_at_the_native_depth(tmp_path, trace_run, case):
    limit, body, top = case
    out = same_as_native(tmp_path, trace_run, {"main.py": FIRST_FAILURE % (limit, body, top)})
    assert out.startswith("first failure ")


def test_a_recursion_error_inside_builtin_calls_leaves_the_limit_as_natively(tmp_path, trace_run):
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        def g(n):
            print("", end="")
            return 1 + sum(map(g, (n - 1,))) if n else 0
        try:
            g(10 ** 6)
        except RecursionError:
            print("too deep")
        def p(n):
            return 1 + p(n - 1) if n else 0
        for n in range(990, 1200):
            try:
                p(n)
            except RecursionError:
                print("plain first failure", n)
                break
    """})
    assert out.startswith("too deep\nplain first failure ")


STACK_LIMIT = 300 * 1024


@pytest.mark.skipif(sys.platform == "win32", reason="the stack limit of a process is set with setrlimit")
@pytest.mark.skipif(sys.version_info < (3, 14), reason="before 3.14 a stack this small crashes the native run")
def test_tracing_goes_on_after_the_c_stack_overflows_below_the_recursion_limit(tmp_path, trace_run):
    # Python 3.14 raises RecursionError when the C stack is used up, which on a small stack (the one of
    # the main thread on Windows) comes before the recursion limit, also in the call of the trace function.
    out = same_as_native(tmp_path, trace_run, {"main.py": """
        def g(n):
            print("", end="")
            return 1 + sum(map(g, (n - 1,))) if n else 0
        try:
            g(10 ** 6)
        except RecursionError:
            print("too deep")
        def p(n):
            return 1 + p(n - 1) if n else 0
        for n in range(990, 1200):
            try:
                p(n)
            except RecursionError:
                print("plain first failure", n)
                break
    """}, stack_limit=STACK_LIMIT)
    assert out.startswith("too deep\nplain first failure ")


def test_a_deep_stack_does_not_start_tracing_in_other_threads(tmp_path, trace_run):
    # Only the main thread is traced: the guard that restores tracing after a C stack overflow
    # (3.14) must not turn it on in a thread that starts a function while the main stack is deep.
    r = trace_run({"main.py": """
        import threading
        deep, done = threading.Event(), threading.Event()
        def tick(i):
            return i
        def worker():
            deep.wait()
            for i in range(5):
                tick(i)
            done.set()
        threading.Thread(target=worker).start()
        def down(n):
            if n == 0:
                deep.set()
                done.wait()
                return 0
            return 1 + down(n - 1)
        print(down(150))
    """})
    assert r.done["status"] == "ok", r.stderr
    assert "150\n" in "".join(text for _, stream, text in r.trace().output() if stream == 1)
    assert "tick" not in {c["func"] for c in r.trace().calls()}
