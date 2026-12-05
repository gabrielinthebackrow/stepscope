"""Process protocol: control channel, output, input, limit, kill."""
import signal
import sqlite3
import time

import pytest



def test_hello_progress_done_protocol(trace_run):
    r = trace_run("x = 1\ny = 2\n")
    kinds = [m["t"] for m in r.msgs]
    assert kinds[0] == "hello" and kinds[-1] == "done"
    hello = r.msgs[0]
    assert hello["version"] == 1 and hello["python"].count(".") == 2
    assert r.done == {"t": "done", "status": "ok", "steps": r.trace().count()}
    assert r.msgs[-2] == {"t": "progress", "steps": r.done["steps"]}
    steps = [m["steps"] for m in r.msgs if m["t"] == "progress"]
    assert steps == sorted(steps)


def test_output_is_stored_per_step(trace_run):
    r = trace_run("""
        import sys
        print("one")
        print("two", end="")
        sys.stderr.write("err\\n")
        print("a", "b", sep="-")
    """)
    t = r.trace()
    s2, s3, s4, s5 = (r.step_at_line(n) for n in (2, 3, 4, 5))
    # output written while a line runs belongs to the step of that line
    assert t.output() == [(s2, 1, "one\n"), (s3, 1, "two"), (s4, 2, "err\n"), (s5, 1, "a-b\n")]
    assert [o[2] for o in t.output(s3)] == ["one\n", "two"]


def test_raw_fd_output_goes_to_stderr_not_the_control_channel(trace_run):
    r = trace_run("""
        import os
        os.write(1, b"raw\\n")
        print("py")
    """)
    assert "raw" in r.stderr
    assert [m["t"] for m in r.msgs][-1] == "done"
    assert all(m["t"] in ("hello", "progress", "done") for m in r.msgs)
    assert [o[2] for o in r.trace().output()] == ["py\n"]


def test_input_replies(start):
    r = start("""
        name = input("name? ")
        age = int(input())
        import sys
        line = sys.stdin.readline()
        rest = sys.stdin.read()
        try:
            input()
        except EOFError:
            eof = True
    """)
    def answer(value):
        r.send({"t": "input", "id": request["id"], "value": value})

    request = r.until("input_request")
    assert request["prompt"] == "name? "
    answer("bob")
    request = r.until("input_request")
    assert request["prompt"] == ""
    answer("42")
    for value in ("third", "fourth", None):  # None: EOF ends read(), then input() raises EOFError at once
        request = r.until("input_request")
        answer(value)
    r.drive()
    t = r.trace()
    last = t.state(t.count() - 1)
    g = last["frames"][0]["vars"]
    assert g["name"] == {"v": "bob"} and g["age"] == {"v": 42}
    assert g["line"] == {"v": "third\n"} and g["rest"] == {"v": "fourth\n"}
    assert g["eof"] == {"v": True}
    assert t.output()[0][2] == "name? "


def test_trace_is_committed_before_an_input_request(start):
    r = start("""
        a = 1
        b = 2
        input("go")
        c = 3
    """)
    request = r.until("input_request")
    progress = [m["steps"] for m in r.msgs if m["t"] == "progress"][-1]
    assert progress > 0
    t = r.trace()  # reads the database while the tracer waits for the reply
    assert t.count() == progress
    assert t.rows()[-1]["line"] == 3
    assert t.output() == [(progress - 1, 1, "go")]
    r.send({"t": "input", "id": request["id"], "value": "x"})
    r.drive()
    assert r.done["status"] == "ok"


def test_step_limit_pause_continue_and_stop(start):
    r = start("""
        total = 0
        for i in range(1000):
            total += i
    """, limit=50)
    msg = r.until("limit_reached")
    assert msg == {"t": "limit_reached", "steps": 50}
    assert r.trace().count() == 50  # committed before the message
    r.send({"t": "continue", "limit": 120})
    assert r.until("limit_reached")["steps"] == 120
    assert r.trace().count() == 120
    r.send({"t": "stop"})
    r.drive()
    assert r.done == {"t": "done", "status": "limit", "steps": 120}
    assert r.proc.returncode == 0


def test_no_progress_with_the_paused_count_follows_limit_reached(start):
    # The program swaps in a barrier for Store.dirty: the committer's first check that finds rows holds it
    # until limit_reached is sent (or 1 s passes, when the check holds the lock the pause needs).
    r = start("""
        import sys, threading, time
        store = sys.modules["stepscope_tracer.store"]
        ipc = sys.modules["stepscope_tracer.ipc"]
        sent, held = threading.Event(), []
        real_dirty, real_send = store.Store.dirty, ipc.Channel.send
        def dirty(self):
            found = real_dirty(self)
            if found and not held:
                held.append(1)
                sent.wait(1)
            return found
        def send(self, msg):
            real_send(self, msg)
            if msg["t"] == "limit_reached":
                sent.set()
        store.Store.dirty, ipc.Channel.send = dirty, send
        time.sleep(0.3)  # the committer checks and is held meanwhile
        for i in range(1000):
            pass
    """, limit=300)
    assert r.until("limit_reached")["steps"] == 300
    after = r.messages_within(1.5)
    assert [m for m in after if m["t"] == "progress" and m["steps"] >= 300] == [], after
    r.send({"t": "stop"})
    r.drive()


def test_step_limit_continue_without_limit_runs_to_the_end(trace_run):
    r = trace_run("for i in range(100):\n    pass\n", limit=30, continues=[0])
    assert r.done["status"] == "ok"
    assert r.done["steps"] > 200


def test_limit_zero_means_no_limit(trace_run):
    r = trace_run("for i in range(500):\n    pass\n", limit=0)
    assert r.done["status"] == "ok"


def test_kill_during_infinite_loop_leaves_partial_trace(start):
    r = start("""
        n = 0
        while True:
            n += 1
    """)
    progress = 0
    deadline = time.time() + 30
    while progress < 2000 and time.time() < deadline:
        msg = r.next()
        if msg["t"] == "progress":
            progress = msg["steps"]
    assert progress >= 2000
    t0 = time.time()
    r.kill()
    assert time.time() - t0 < 1
    t = r.trace()
    assert t.count() >= progress  # everything announced by progress is readable
    last = t.count() - 1
    state = t.state(last)
    assert state["frames"][0]["vars"]["n"]["v"] >= 1
    assert [x["idx"] for x in t.rows()] == list(range(t.count()))


def test_progress_is_sent_by_time_for_slow_programs(start):
    r = start("""
        import time
        for i in range(3):
            time.sleep(0.25)
    """)
    r.drive()
    assert len([m for m in r.msgs if m["t"] == "progress"]) >= 3


def test_system_exit_is_not_an_error(trace_run):
    r = trace_run("raise SystemExit(3)\n")
    assert r.done == {"t": "done", "status": "ok", "steps": r.trace().count(), "exit_code": 3}
    assert [e["caught"] for e in r.trace().exceptions()] == [1]
    r = trace_run("import sys\nsys.exit('bye')\n")
    assert r.done["status"] == "ok" and r.done["exit_code"] == 1
    assert r.trace().output() == [(r.trace().count() - 1, 2, "bye\n")]
    assert all(e["caught"] == 1 for e in r.trace().exceptions())
    r = trace_run("import sys\nsys.exit()\n")
    assert r.done["exit_code"] == 0 and r.trace().output() == []


def test_lone_surrogates_in_output_and_messages(trace_run):
    r = trace_run("""
        print("a\\udc80b")
        raise ValueError("\\ud800")
    """)
    t = r.trace()
    assert r.done["status"] == "exception"
    assert t.output()[0][2] == "a\\udc80b\n"
    assert t.exceptions()[-1]["message"] == "\\ud800"


def test_commit_happens_every_100ms_even_without_steps(start):
    r = start("""
        print("before sleep")
        import time
        time.sleep(4)
    """)
    t0 = time.time()
    steps = 0
    while steps < 3:
        msg = r.next()
        if msg["t"] == "progress":
            steps = msg["steps"]
    assert time.time() - t0 < 2  # the program is still sleeping
    assert r.proc.poll() is None
    t = r.trace()
    assert t.count() == steps
    assert t.output()[0][2] == "before sleep\n"
    r.kill()
    assert r.trace().count() >= 3


def test_nul_byte_source_is_a_syntax_error(start):
    r = start("x = 1\0\n")
    r.drive()
    assert r.done["status"] == "syntax_error" and r.done["steps"] == 0


def test_missing_entry_is_an_error_with_a_real_stderr_diagnostic(start):
    r = start({"other.py": "x = 1\n"}, entry="main.py")
    r.drive()
    assert r.done["status"] == "error"
    assert r.proc.returncode == 1
    assert "FileNotFoundError" in r.stderr


def test_database_is_in_wal_mode(trace_run):
    r = trace_run("x = 1\n")
    mode = sqlite3.connect(r.db).execute("PRAGMA journal_mode").fetchone()[0]
    assert mode == "wal"


def test_database_connection_is_not_synchronous(tmp_path):
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from stepscope_tracer.store import Store
    store = Store(str(tmp_path / "t.sqlite"))
    try:
        assert store.conn.execute("PRAGMA synchronous").fetchone()[0] == 0  # OFF (TDD 4.7)
    finally:
        store.close()


def test_commits_every_250_steps_without_waiting_for_the_timer(trace_run):
    r = trace_run("""
        x = 0
        for i in range(5000):
            x += i
    """)
    steps = [m["steps"] for m in r.msgs if m["t"] == "progress"]
    assert r.done["steps"] >= 10000
    assert len(steps) >= 2
    assert all(b - a <= 250 for a, b in zip([0] + steps, steps))


def test_database_schema(trace_run):
    r = trace_run("x = 1\n")
    db = sqlite3.connect(r.db)
    columns = {name: [c[1] for c in db.execute("PRAGMA table_info(%s)" % name)]
               for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert columns == {
        "meta": ["key", "value"],
        "files": ["id", "path", "source"],
        "steps": ["idx", "event", "file_id", "line", "depth", "call_id", "keyframe", "data"],
        "output": ["step", "stream", "text"],
        "calls": ["id", "parent", "func", "file_id", "line", "start_step", "end_step", "ret"],
        "exceptions": ["step", "type", "message", "traceback", "caught", "origin"],
    }
    names = db.execute("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
    indexes = {name: [c[2] for c in db.execute("PRAGMA index_info(%s)" % name)] for (name,) in names.fetchall()}
    assert indexes == {"steps_line": ["file_id", "line", "idx"], "output_step": ["step"],
                       "calls_parent": ["parent", "id"], "exceptions_step": ["step"],
                       "exceptions_origin": ["origin"]}


SHUTDOWN_WORK = {
    "a non-daemon thread": """
        import threading, time
        answer = 42
        def worker():
            time.sleep(0.3)
            import __main__
            print("worker sees", getattr(__main__, "answer", "missing"))
        threading.Thread(target=worker).start()
    """,
    "an atexit callback": """
        import atexit
        answer = 42
        def bye():
            import __main__
            print("worker sees", getattr(__main__, "answer", "missing"))
        atexit.register(bye)
    """,
}


@pytest.mark.parametrize("program", SHUTDOWN_WORK.values(), ids=SHUTDOWN_WORK.keys())
def test_shutdown_work_sees_the_program_and_is_captured_before_done(start, program):
    r = start(program)
    r.drive()
    r.proc.wait(timeout=30)
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["worker sees 42\n"]
    assert r.stderr == ""  # the callback ran once, and none of its output went to the raw stderr


SHUTDOWN_AFTER_END = """
    import atexit, threading, time
    answer = 42
    def worker():
        time.sleep(0.3)
        print("worker done")
    def bye():
        import __main__
        print("bye sees", getattr(__main__, "answer", "missing"))
    atexit.register(bye)
    threading.Thread(target=worker).start()
    %s
"""


def test_shutdown_work_after_an_uncaught_exception_follows_the_traceback(start):
    r = start(SHUTDOWN_AFTER_END % "raise ValueError('x')")
    r.drive()
    r.proc.wait(timeout=30)
    assert r.done["status"] == "exception", r.stderr
    out = r.trace().output()
    texts = [o[2] for o in out]
    assert "ValueError: x" in texts[0] and out[0][1] == 2  # the traceback comes first
    assert "".join(o[2] for o in out if o[1] == 1) == "worker done\nbye sees 42\n"
    assert r.stderr == ""


def test_shutdown_work_after_sys_exit_is_captured_before_done(start):
    r = start(SHUTDOWN_AFTER_END % "import sys; sys.exit(2)")
    r.drive()
    r.proc.wait(timeout=30)
    assert r.done["status"] == "ok" and r.done["exit_code"] == 2, r.stderr
    assert "".join(o[2] for o in r.trace().output()) == "worker done\nbye sees 42\n"
    assert r.stderr == ""


def test_done_waits_for_a_thread_that_is_still_running(start):
    r = start("""
        import threading, time
        threading.Thread(target=time.sleep, args=(1.5,)).start()
    """)
    t0 = time.monotonic()
    r.until("done")
    assert time.monotonic() - t0 > 1


def test_stop_kills_the_run_while_a_non_daemon_thread_keeps_it_open(start):
    r = start("""
        import threading
        def spin():
            while True:
                pass
        threading.Thread(target=spin).start()
        print("main done")
    """)
    while True:
        msg = r.next()
        assert msg is not None and msg["t"] != "done", r.stderr
        if msg["t"] == "progress" and msg["steps"] >= 3:
            break
    assert [m for m in r.messages_within(0.5) if m["t"] == "done"] == []
    t0 = time.monotonic()
    r.kill()
    assert time.monotonic() - t0 < 1
    assert r.done is None
    t = r.trace()
    assert t.count() >= 3
    assert [o[2] for o in t.output()] == ["main done\n"]


EXECUTORS = {
    "threads": """
        from concurrent.futures import ThreadPoolExecutor
        ex = ThreadPoolExecutor(2)
        print(ex.submit(pow, 2, 10).result())
    """,
    "processes": """
        from concurrent.futures import ProcessPoolExecutor
        if __name__ == "__main__":
            ex = ProcessPoolExecutor(1)
            print(ex.submit(pow, 2, 10).result())
    """,
}


@pytest.mark.parametrize("program", EXECUTORS.values(), ids=EXECUTORS.keys())
def test_an_executor_that_is_never_shut_down_does_not_keep_the_run_open(start, program):
    r = start(program)
    r.drive()
    assert r.done["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["1024\n"]


@pytest.mark.skipif(not hasattr(signal, "SIGINT") or not hasattr(signal, "SIGXFSZ"), reason="needs POSIX signals")
def test_sigint_at_a_limit_pause_ends_the_run(start):
    r = start("while True:\n    pass\n", limit=50)
    assert r.until("limit_reached")["steps"] == 50
    r.proc.send_signal(signal.SIGINT)
    done = r.until("done")
    assert done["status"] == "exception"
    assert [m["steps"] for m in r.msgs if m["t"] == "limit_reached"] == [50]
    assert r.trace().exceptions()[-1]["type"] == "KeyboardInterrupt"
    r.proc.wait(timeout=30)


@pytest.mark.skipif(not hasattr(signal, "SIGXFSZ"), reason="needs RLIMIT_FSIZE")
def test_a_failed_write_reports_the_committed_steps_as_a_storage_error(start):
    r = start("""
        for i in range(20000):
            x = [i] * 20
    """, file_size_limit=300 * 1024)
    storage = r.until("storage_error")
    done = r.until("done")
    r.proc.wait(timeout=30)
    count = r.trace().count()
    assert 0 < count < 20000
    assert storage["steps"] == count and done == {"t": "done", "status": "error", "steps": count}
    assert storage["message"] and "Traceback" not in r.stderr
    assert [x["idx"] for x in r.trace().rows()] == list(range(count))


@pytest.mark.skipif(not hasattr(signal, "SIGXFSZ"), reason="needs RLIMIT_FSIZE")
def test_a_failure_creating_the_database_is_a_storage_error_with_no_steps(start):
    r = start("print('hi')\n", file_size_limit=4096)
    storage = r.until("storage_error")
    done = r.until("done")
    r.proc.wait(timeout=30)
    assert storage["steps"] == 0 and storage["message"]
    assert done == {"t": "done", "status": "error", "steps": 0}
    assert "Traceback" not in r.stderr


@pytest.mark.parametrize("hook", ["hooks.append('code')\n                return 3", "raise KeyboardInterrupt"],
                         ids=["returns", "interrupts"])
def test_a_system_exit_subclass_with_a_code_property_is_finished_without_running_it(trace_run, hook):
    r = trace_run("""
        hooks = []
        class Quit(SystemExit):
            @property
            def code(self):
                %s
        import atexit
        atexit.register(lambda: print(hooks))  # after the tracer has read the code
        raise Quit(3)
    """ % hook)
    assert r.done == {"t": "done", "status": "ok", "steps": r.trace().count(), "exit_code": 3}, r.stderr
    assert "".join(text for _, stream, text in r.trace().output() if stream == 1) == "[]\n"
