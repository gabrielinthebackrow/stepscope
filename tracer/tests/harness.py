"""Drives tracer/run.py as a subprocess the way the Rust core does."""
import json
import os
import queue
import sqlite3
import subprocess
import sys
import textwrap
import threading
import time

from reconstruct import Trace

RUN_PY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "run.py")
TIMEOUT = 60


def prepare_child(file_size_limit=None, stack_limit=None):
    """preexec_fn: SIGINT is not inherited as ignored (a test runner started in the background
    ignores it), files cannot grow beyond file_size_limit, so a database write fails without
    filling a disk, and the stack is at most stack_limit bytes."""
    def apply():
        import signal
        signal.signal(signal.SIGINT, signal.SIG_DFL)
        if file_size_limit:
            import resource
            signal.signal(signal.SIGXFSZ, signal.SIG_IGN)  # the write fails with EFBIG instead of a kill
            resource.setrlimit(resource.RLIMIT_FSIZE, (file_size_limit, file_size_limit))
        if stack_limit:
            import resource
            resource.setrlimit(resource.RLIMIT_STACK, (stack_limit, resource.getrlimit(resource.RLIMIT_STACK)[1]))
    return apply


class Run:
    """One tracer process: JSON lines on stdin and stdout, stderr collected."""

    def __init__(self, tmp_path, files, entry="main.py", limit=0, preview=100,
                 primitives="inline", show_stdlib=False, exclude=(), single_file=False,
                 user_args=(), file_size_limit=None, entry_sha256=None, root=None, prepare=None,
                 stack_limit=None):
        if isinstance(files, str):
            files = {entry: files}
        self.root = os.path.join(str(tmp_path), "proj")
        for name, source in files.items():
            path = os.path.join(self.root, name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:  # no CRLF on Windows
                f.write(textwrap.dedent(source).lstrip("\n"))
        if prepare is not None:
            prepare(self.root)  # after the files are written, before the tracer starts
        self.entry = os.path.normpath(os.path.join(self.root, entry))
        self.db = os.path.join(str(tmp_path), "trace.sqlite")
        cmd = [sys.executable, "-X", "utf8", "-u", RUN_PY, "--db", self.db, "--root", root or self.root,
               "--entry", self.entry, "--limit", str(limit), "--preview", str(preview),
               "--primitives", primitives]
        if show_stdlib:
            cmd.append("--show-stdlib")
        if single_file:
            cmd.append("--single-file")
        if entry_sha256 is not None:
            cmd += ["--entry-sha256", entry_sha256]
        for x in exclude:
            cmd += ["--exclude", x]
        cmd += ["--"] + list(user_args)
        self.proc = subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", cwd=self.root,
            env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"),  # as the app starts it
            preexec_fn=None if sys.platform == "win32" else prepare_child(file_size_limit, stack_limit))
        self.msgs = []
        self.done = None
        self.stderr_lines = []
        self._queue = queue.Queue()
        self._trace = None
        threading.Thread(target=self._pump_stdout, daemon=True).start()
        threading.Thread(target=self._pump_stderr, daemon=True).start()

    def _pump_stdout(self):
        for line in self.proc.stdout:
            self._queue.put(json.loads(line))
        self._queue.put(None)

    def _pump_stderr(self):
        for line in self.proc.stderr:
            self.stderr_lines.append(line)

    def rel(self, path):
        """A path of the trace relative to the project root, with "/" on every platform."""
        return os.path.relpath(path, self.root).replace(os.sep, "/")

    @property
    def stderr(self):
        return "".join(self.stderr_lines)

    def next(self, timeout=TIMEOUT):
        """Next message from the tracer; None when its stdout is closed; queue.Empty after timeout."""
        msg = self._queue.get(timeout=timeout)
        if msg is not None:
            self.msgs.append(msg)
            if msg["t"] == "done":
                self.done = msg
        return msg

    def messages_within(self, seconds):
        """Messages that arrive in the next few seconds."""
        msgs = []
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            try:
                msgs.append(self.next(timeout=deadline - time.monotonic()))
            except queue.Empty:
                break
        return msgs

    def until(self, kind):
        """Read messages up to the first one of type kind and return it."""
        while True:
            msg = self.next()
            assert msg is not None, "tracer exited before %r; stderr: %s" % (kind, self.stderr)
            if msg["t"] == kind:
                return msg

    def send(self, msg):
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def drive(self, replies=(), continues=()):
        """Answer input requests and limit pauses until done. continues: limits, 'stop' ends."""
        replies, continues = list(replies), list(continues)
        while self.done is None:
            msg = self.next()
            assert msg is not None, "tracer exited without done; stderr: %s" % self.stderr
            if msg["t"] == "input_request":
                self.send({"t": "input", "id": msg["id"], "value": replies.pop(0) if replies else None})
            elif msg["t"] == "limit_reached":
                nxt = continues.pop(0) if continues else "stop"
                self.send({"t": "stop"} if nxt == "stop" else {"t": "continue", "limit": nxt})
        self.proc.wait(timeout=TIMEOUT)
        return self.done

    def trace(self):
        if self._trace is None:
            self._trace = Trace(self.db)
        return self._trace

    def printed(self, stream):
        """The text written to stream (1 stdout, 2 stderr), joined."""
        return "".join(text for _, s, text in self.trace().output() if s == stream)

    def kill(self):
        self.proc.kill()
        self.proc.wait(timeout=TIMEOUT)
        if sys.platform == "win32":
            # Windows releases the file locks of a killed process a few ms after wait() returns, and
            # until then the first read of its WAL database fails with "disk I/O error".
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                try:
                    probe = Trace(self.db)
                    probe.count()
                    probe.close()
                    break
                except sqlite3.Error:
                    time.sleep(0.02)

    def cleanup(self):
        if self._trace is not None:
            self._trace.close()
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(timeout=TIMEOUT)
        for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            stream.close()

    # ---- state helpers -----------------------------------------------------

    def state_at_line(self, line, nth=0, file_id=0):
        """State at the nth line event of a source line (before that line runs)."""
        t = self.trace()
        steps = t.steps_at(line, "line", file_id)
        return t.state(steps[nth])

    def step_at_line(self, line, nth=0, file_id=0):
        return self.trace().steps_at(line, "line", file_id)[nth]
