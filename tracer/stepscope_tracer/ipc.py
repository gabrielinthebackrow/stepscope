"""Control channel, output capture and input replacement (TDD 4.6)."""
import builtins
import io
import json
import os
import sys
import threading


class Writer(io.TextIOBase):
    """Replacement for sys.stdout / sys.stderr: every text goes to emit(stream, text)."""

    encoding = "utf-8"

    def __init__(self, emit, stream):
        self._emit = emit
        self._stream = stream

    def writable(self):
        return True

    def write(self, s):
        if not isinstance(s, str):
            raise TypeError("write() argument must be str, not %s" % type(s).__name__)
        if s:
            self._emit(self._stream, s)
        return len(s)

    def reconfigure(self, **kwargs):
        pass


class Stdin(io.TextIOBase):
    """Replacement for sys.stdin: each line is requested from the control channel."""

    def __init__(self, ask):
        self._ask = ask
        self._buf = ""
        self._eof = False

    def readable(self):
        return True

    def _fill(self):
        if self._eof:
            return False
        value = self._ask("")
        if value is None:
            self._eof = True
            return False
        self._buf += value + "\n"
        return True

    def readline(self, size=-1):
        while "\n" not in self._buf and self._fill():
            pass
        end = self._buf.find("\n") + 1 or len(self._buf)
        if size is not None and size >= 0:
            end = min(end, size)
        line, self._buf = self._buf[:end], self._buf[end:]
        return line

    def read(self, size=-1):
        while (size is None or size < 0 or len(self._buf) < size) and self._fill():
            pass
        end = len(self._buf) if size is None or size < 0 else min(size, len(self._buf))
        text, self._buf = self._buf[:end], self._buf[end:]
        return text


class Channel:
    def __init__(self):
        # ctl_out is the private channel to Rust; fd 1 now goes to stderr.
        self.out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
        os.dup2(2, 1)
        self.inp = sys.stdin
        self.send_lock = threading.Lock()
        self.saved = (sys.stdout, sys.stderr, sys.stdin, builtins.input)

    def send(self, msg):
        with self.send_lock:
            self.out.write(json.dumps(msg) + "\n")
            self.out.flush()

    def read(self):
        """Next JSON object from stdin, or None at EOF."""
        while True:
            line = self.inp.readline()
            if not line:
                return None
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if isinstance(msg, dict):
                return msg

    def ask(self, prompt):
        """Request one input line from Rust. None means EOF (closed, stop, or null value)."""
        self.before_input()
        self.send({"t": "input_request", "prompt": prompt})
        while True:
            msg = self.read()
            if msg is None or msg.get("t") == "stop":
                return None
            if msg.get("t") == "input":
                value = msg.get("value")
                return None if value is None else str(value)

    def install(self, emit, before_input):
        """Replace stdout, stderr, stdin and input(). before_input commits the trace."""
        self.before_input = before_input
        sys.stdout = Writer(emit, 1)
        sys.stderr = Writer(emit, 2)
        sys.stdin = Stdin(self.ask)

        def stepscope_input(prompt=""):
            prompt = str(prompt)
            if prompt:
                sys.stdout.write(prompt)
            value = self.ask(prompt)
            if value is None:
                raise EOFError("EOF when reading a line")
            return value

        builtins.input = stepscope_input

    def restore(self):
        sys.stdout, sys.stderr, sys.stdin, builtins.input = self.saved
