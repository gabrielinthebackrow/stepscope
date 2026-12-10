"""stdin, stdout and input() behave like the native streams (review findings tracer#4, rust#6)."""

import pytest

from reconstruct import var


def printed(r):
    return "".join(text for _, stream, text in r.trace().output() if stream == 1)


def test_input_reads_from_a_stdin_the_program_replaced(trace_run):
    r = trace_run("""
        import io, sys
        sys.stdin = io.StringIO("local\\n")
        print(input("name? "))
    """)
    assert r.done["status"] == "ok", r.stderr
    assert not [m for m in r.msgs if m["t"] == "input_request"]
    assert printed(r) == "name? local\n"


def test_input_returns_text_that_a_read_left_in_the_buffer(trace_run):
    r = trace_run("""
        import sys
        first = sys.stdin.read(1)
        print(first, input())
    """, replies=["hello"])
    assert r.done["status"] == "ok", r.stderr
    assert len([m for m in r.msgs if m["t"] == "input_request"]) == 1
    assert printed(r) == "hello\nh ello\n"


def test_stdin_buffer_reads_bytes_from_the_same_buffer(trace_run):
    r = trace_run("""
        import io, sys
        print(sys.stdin.read(1))
        print(sys.stdin.buffer.readline())
        print(sys.stdin.buffer.read(2))
        print(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8").readline())
    """, replies=["h\u00e9llo", "world"])
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "h\u00e9llo\nh\nb'\\xc3\\xa9llo\\n'\nworld\nb'wo'\nrld\n\n"


def test_stdout_and_stderr_buffers_are_captured_without_the_control_pipe(trace_run):
    r = trace_run("""
        import io, sys
        sys.stdout.buffer.write("h\u00e9llo\\n".encode())
        sys.stdout.buffer.flush()
        sys.stderr.buffer.write(b"err\\n")
        w = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\\n", write_through=True)
        w.write("wrapped\\n")
        print("end")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert [o[1:] for o in r.trace().output()] == [
        (1, "h\u00e9llo\n"), (2, "err\n"), (1, "wrapped\n"), (1, "end\n")]
    assert all(m["t"] in ("hello", "progress", "done") for m in r.msgs)


def test_overlapping_input_requests_have_ids_and_are_answered_by_id(start):
    r = start("""
        import threading
        got = {}
        def ask(prompt):
            got[prompt] = input(prompt)
        threads = [threading.Thread(target=ask, args=(p,)) for p in ("a?", "b?")]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        print(sorted(got.items()))
    """)
    first, second = r.until("input_request"), r.until("input_request")
    assert first["id"] != second["id"] and {first["prompt"], second["prompt"]} == {"a?", "b?"}
    # answer in reverse order: each reply is routed by id
    for req in (second, first):
        r.send({"t": "input", "id": req["id"], "value": req["prompt"] + "!"})
    r.drive()
    assert r.done["status"] == "ok", r.stderr
    assert printed(r).endswith("[('a?', 'a?!'), ('b?', 'b?!')]\n")


def test_each_overlapping_input_request_carries_the_prompt_of_its_own_thread(start):
    # Both threads set their prompt before either one reads it: a prompt shared by the threads
    # would send the same text twice. The barrier forces that interleaving.
    r = start("""
        import sys, threading
        barrier = threading.Barrier(2, timeout=10)
        seen = set()
        def closed(self):
            if threading.current_thread() in threads and threading.current_thread() not in seen:
                seen.add(threading.current_thread())
                barrier.wait()
            return False
        type(sys.stdin.buffer).closed = property(closed)
        threads = [threading.Thread(target=input, args=(p,)) for p in ("a?", "b?")]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    """)
    requests = [r.until("input_request"), r.until("input_request")]
    assert sorted(req["prompt"] for req in requests) == ["a?", "b?"]
    for req in requests:
        r.send({"t": "input", "id": req["id"], "value": "x"})
    r.drive()
    assert r.done["status"] == "ok", r.stderr


def test_an_input_request_and_a_limit_pause_do_not_compete_for_replies(start):
    r = start("""
        import threading, time
        def ask():
            print("got", input("t? "))
        t = threading.Thread(target=ask)
        t.start()
        time.sleep(0.5)
        n = 0
        for i in range(40):
            n += i
        t.join()
    """, limit=30)
    request, pause = r.until("input_request"), r.until("limit_reached")
    assert pause["steps"] == 30
    r.send({"t": "continue", "limit": 0})  # answers the pause only
    r.send({"t": "input", "id": request["id"], "value": "x"})
    r.drive()
    assert r.done["status"] == "ok", r.stderr
    assert printed(r).endswith("got x\n")


def test_eof_reply_and_stop_release_every_waiting_request(start):
    r = start("""
        import threading
        res = []
        def ask():
            try:
                input()
            except EOFError:
                res.append("eof")
        threads = [threading.Thread(target=ask) for i in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        print(res)
    """)
    first = r.until("input_request")
    r.until("input_request")
    r.send({"t": "input", "id": first["id"], "value": None})
    r.send({"t": "stop"})  # the other request ends as EOF too
    r.drive()
    assert printed(r) == "['eof', 'eof']\n"


def test_restoring_sys_stdin_from_dunder_stdin_brings_back_the_ui_input(trace_run):
    r = trace_run("""
        import io, sys
        sys.stdin = io.StringIO("5\\n")
        n = int(input())
        sys.stdin = sys.__stdin__
        name = input("name? ")
        rest = sys.stdin.readline()
        print(n, name, rest.strip())
    """, replies=["ada", "tail"])
    assert r.done["status"] == "ok", r.stderr
    assert [m["prompt"] for m in r.msgs if m["t"] == "input_request"] == ["name? ", ""]
    assert printed(r).endswith("5 ada tail\n")


def test_a_wrapped_stdout_is_flushed_at_the_end_of_the_run(trace_run):
    r = trace_run("""
        import io, sys
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\\n")
        print("h\u00e9llo")
        print("second")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "h\u00e9llo\nsecond\n"


def test_a_wrapped_stderr_gets_the_uncaught_traceback_flushed(trace_run):
    r = trace_run("""
        import io, sys
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")
        raise ValueError("x")
    """)
    assert r.done["status"] == "exception", r.stderr
    assert "ValueError: x" in "".join(o[2] for o in r.trace().output() if o[1] == 2)


def requests(r):
    return [m for m in r.msgs if m["t"] == "input_request"]


def test_iterating_sys_stdin_reads_lines_until_eof(trace_run):
    r = trace_run("""
        import sys
        for line in sys.stdin:
            print(repr(line))
        print('end')
    """, replies=["a", "b"])
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "a\n'a\\n'\nb\n'b\\n'\nend\n"
    assert len(requests(r)) == 3  # the third one is answered with EOF


def test_readlines_reads_to_eof_and_asks_no_more(trace_run):
    r = trace_run("""
        import sys
        print(sys.stdin.readlines())
    """, replies=["a", "b"])
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "a\nb\n['a\\n', 'b\\n']\n"
    assert len(requests(r)) == 3


def test_input_flushes_a_reassigned_stdout_like_the_native_one(trace_run):
    r = trace_run("""
        import io, sys
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\\n")
        print("before")
        input("name? ")
        x = 1
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    step = r.step_at_line(4)
    out = r.trace().output()
    assert {o[0] for o in out} == {step} and "".join(o[2] for o in out) == "before\nname? Ada\n"


def test_stdio_replacements_reconfigure_and_stdout_has_a_file_descriptor(trace_run):
    r = trace_run("""
        import sys
        sys.stdin.reconfigure(encoding="utf-8")
        print(sys.stdout.fileno(), sys.stderr.fileno())
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "1 2\n"


def test_stdin_never_hands_out_the_control_pipe_descriptor(trace_run):
    r = trace_run("""
        import io, sys
        try:
            sys.stdin = io.open(sys.stdin.fileno(), "r", encoding="utf-8")
        except io.UnsupportedOperation:
            print("unsupported")
        print(input("name? "))
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "unsupported\nname? Ada\nAda\n"


FLUSHES = {
    "no flush": "",
    "flush raises": "def flush(self):\n                raise OSError('closed')",
}


@pytest.mark.parametrize("flush", FLUSHES.values(), ids=FLUSHES.keys())
def test_input_ignores_a_stdout_that_cannot_be_flushed(trace_run, flush):
    r = trace_run("""
        import sys
        class W:
            def write(self, s):
                pass
            %s
        sys.stdout = W()
        v = input("x? ")
    """ % flush, replies=["a"])
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    assert var(t.state(t.count() - 1), "v") == {"v": "a"}


def input_requests(r):
    return [m for m in r.msgs if m["t"] == "input_request"]


def test_eof_is_remembered_by_the_text_and_binary_views(start):
    r = start("""
        import sys
        print(repr(sys.stdin.read()))
        print(repr(sys.stdin.readline()))
        print(repr(sys.stdin.buffer.read()))
        print(repr(sys.stdin.buffer.readline()))
        print(repr(sys.stdin.read(3)))
        print(repr(sys.stdin.buffer.read1(10)))
        print(sys.stdin.buffer.readinto(bytearray(4)))
        try:
            input()
        except EOFError:
            print("eof")
    """)
    request = r.until("input_request")
    r.send({"t": "input", "id": request["id"], "value": "abc"})
    request = r.until("input_request")
    r.send({"t": "input", "id": request["id"], "value": None})
    assert r.until("done")["status"] == "ok"
    assert len(input_requests(r)) == 2
    assert [o[2] for o in r.trace().output()] == [
        "abc\n", "'abc\\n'\n", "''\n", "b''\n", "b''\n", "''\n", "b''\n", "0\n", "eof\n"]


def test_eof_leaves_the_buffered_data_readable_by_the_other_view(start):
    r = start("""
        import sys
        print(sys.stdin.readline().strip())
        print(sys.stdin.buffer.read())
        print(sys.stdin.readline() == "")
    """)
    request = r.until("input_request")
    r.send({"t": "input", "id": request["id"], "value": "one"})
    request = r.until("input_request")
    r.send({"t": "input", "id": request["id"], "value": None})
    assert r.until("done")["status"] == "ok"
    assert len(input_requests(r)) == 2
    assert [o[2] for o in r.trace().output()] == ["one\none\n", "b''\n", "True\n"]


def test_direct_reads_of_fd_zero_end_at_eof_and_leave_the_control_pipe_alone(start):
    r = start("""
        import os
        print(repr(open(0, closefd=False).readline()))
        print(os.read(0, 10))
        print(input("name? "))
    """)
    first = r.next(timeout=10)
    while first["t"] != "input_request":  # a blocked read never gets here: the pipe stays open
        first = r.next(timeout=10)
    assert first["prompt"] == "name? "
    r.send({"t": "input", "id": first["id"], "value": "Ada"})
    assert r.until("done")["status"] == "ok", r.stderr
    assert [o[2] for o in r.trace().output()] == ["''\n", "b''\n", "name? ", "Ada\nAda\n"]
    assert len(input_requests(r)) == 1


def test_zero_size_reads_return_empty_without_asking_for_input(start):
    r = start("""
        import sys
        print(repr(sys.stdin.readline(0)), repr(sys.stdin.read(0)))
        print(sys.stdin.buffer.readline(0), sys.stdin.buffer.read(0), sys.stdin.buffer.read1(0),
              sys.stdin.buffer.readinto(bytearray()))
        print(input("name? "))
        print(repr(sys.stdin.readline(0)), sys.stdin.buffer.read1(0))
        print(sys.stdin.readline())
    """)
    first = r.until("input_request")  # the zero-size reads did not ask: this is the one of input()
    assert first["prompt"] == "name? "
    r.send({"t": "input", "id": first["id"], "value": "Ada"})
    r.send({"t": "input", "id": first["id"] + 1, "value": "never"})
    assert r.until("done")["status"] == "ok", r.stderr
    assert len(input_requests(r)) == 2  # the second is for the last readline, once the buffer is empty
    assert printed(r) == "'' ''\nb'' b'' b'' 0\nname? Ada\nAda\n'' b''\nnever\nnever\n\n"


def test_reads_of_a_closed_stdin_raise_without_asking_for_input(trace_run):
    r = trace_run("""
        import sys
        sys.stdin.close()
        reads = [input, sys.stdin.readline, sys.stdin.read, sys.stdin.buffer.read,
                 sys.stdin.buffer.readline, sys.stdin.buffer.read1, sys.stdin.readline]
        for read in reads:
            try:
                read()
            except ValueError as e:
                print("ValueError", e)
        print(sys.stdin.closed, sys.stdin.buffer.closed)
    """, replies=["Ada"] * 8)
    assert r.done["status"] == "ok", r.stderr
    assert not input_requests(r)
    closed, text = "ValueError I/O operation on closed file.\n", "ValueError %s of closed file\n"
    assert printed(r) == closed * 3 + text % "read" + text % "readline" + text % "read" + closed + "True True\n"


def test_a_typed_reply_is_echoed_into_the_output_of_the_step_of_the_prompt(trace_run):
    r = trace_run("""
        n = input("Name? ")
        print(n)
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    out = r.trace().output()
    assert "".join(text for _, stream, text in out if stream == 1) == "Name? Ada\nAda\n"
    assert [o[1:] for o in out] == [(1, "Name? "), (1, "Ada\n"), (1, "Ada\n")]
    assert out[1][0] == out[0][0] < out[2][0]  # the echo is on the step of the prompt


def test_the_echo_is_not_written_to_the_program_stdout(trace_run):
    r = trace_run("""
        import io, sys
        real = sys.stdout
        sys.stdout = captured = io.StringIO()
        input("Name? ")
        sys.stdout = real
        print(repr(captured.getvalue()))
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    # The prompt went to the program's own stream; the echo is only in the recorded output.
    assert printed(r) == "Ada\n'Name? '\n"


def test_eof_is_not_echoed(trace_run):
    r = trace_run("""
        try:
            input("Name? ")
        except EOFError:
            print("eof")
    """)
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "Name? eof\n"


def test_a_reply_read_with_stdin_readline_is_echoed(trace_run):
    r = trace_run("""
        import sys
        line = sys.stdin.readline()
        print(repr(line))
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    assert printed(r) == "Ada\n'Ada\\n'\n"


def test_closing_only_the_buffer_closes_stdin_as_natively(trace_run):
    r = trace_run("""
        import sys
        print(sys.stdin.closed, sys.stdin.buffer.closed)
        sys.stdin.buffer.close()
        print(sys.stdin.closed, sys.stdin.buffer.closed)
        try:
            sys.stdin.readline()
        except ValueError as e:
            print("ValueError", e)
    """, replies=["Ada"])
    assert r.done["status"] == "ok", r.stderr
    assert not input_requests(r)
    assert printed(r) == "False False\nTrue True\nValueError I/O operation on closed file.\n"


def test_zero_size_reads_return_empty_when_the_buffer_holds_text(trace_run):
    r = trace_run("""
        import sys
        print(sys.stdin.read(1))
        print(repr(sys.stdin.readline(0)), repr(sys.stdin.read(0)))
        print(sys.stdin.buffer.readline(0), sys.stdin.buffer.read(0), sys.stdin.buffer.read1(0),
              sys.stdin.buffer.readinto(bytearray()))
        print(repr(sys.stdin.readline()))
    """, replies=["abc"])
    assert r.done["status"] == "ok", r.stderr
    assert len(input_requests(r)) == 1  # the zero-size reads did not ask, and the buffer had the rest
    assert printed(r) == "abc\na\n'' ''\nb'' b'' b'' 0\n'bc\\n'\n"


ROW_CHARS = 16384


def rows_by_step(r):
    steps = {}
    for step, stream, text in r.trace().output():
        steps.setdefault((step, stream), []).append(text)
    return steps


def test_a_long_write_is_split_into_rows_of_at_most_row_chars(trace_run):
    r = trace_run("""
        print("x" * (1 << 20))
        print("\u00e9" * 40000, end="")
    """)
    assert r.done["status"] == "ok", r.stderr
    out = r.trace().output()
    assert all(len(text) <= ROW_CHARS for _, _, text in out)
    # Each step holds the text of its own print, whole and in order.
    assert ["".join(texts) for texts in rows_by_step(r).values()] == ["x" * (1 << 20) + "\n", "\u00e9" * 40000]
    # Rows of one step and stream stay in order and fill the bound before a new row starts.
    for texts in rows_by_step(r).values():
        assert all(len(t) == ROW_CHARS for t in texts[:-1])


def test_many_small_writes_of_one_step_fill_the_rows_of_the_store(tmp_path):
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from stepscope_tracer.store import Store
    store = Store(str(tmp_path / "t.sqlite"))
    try:
        for i in range(10000):
            store.add_output(0, 1, str(i))
        expected = "".join(str(i) for i in range(10000))
        assert [text for _, _, text in store.output] == [
            expected[i:i + ROW_CHARS] for i in range(0, len(expected), ROW_CHARS)]
    finally:
        store.close()


def test_many_small_writes_of_one_step_still_coalesce(trace_run):
    r = trace_run("""
        from functools import partial
        list(map(partial(print, end=""), range(10000)))
    """)
    assert r.done["status"] == "ok", r.stderr
    expected = "".join(str(i) for i in range(10000))
    steps = rows_by_step(r)
    assert len(steps) == 1
    (texts,) = steps.values()
    assert "".join(texts) == expected
    # A row is final once committed (readers cache pages and read new rows by rowid), and the 100 ms
    # committer can run in the middle of the step: each commit (one `progress` message each) may cut one row
    # short. Without coalescing there would be 10000 rows.
    commits = len([m for m in r.msgs if m["t"] == "progress"])
    assert len(texts) <= -(-len(expected) // ROW_CHARS) + commits
