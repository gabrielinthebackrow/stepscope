"""Control channel, output capture and input replacement (TDD 4.6)."""
import builtins
import codecs
import io
import json
import os
import sys
import threading


ERRORS = "surrogatepass"  # a lone surrogate in a reply or in text written survives


class WriterBuffer(io.BufferedIOBase):
    """sys.stdout.buffer / sys.stderr.buffer: the bytes are decoded and go to the writer."""

    def __init__(self, writer):
        self._writer = writer
        self._decoder = codecs.getincrementaldecoder("utf-8")("replace")

    def writable(self):
        return True

    def write(self, b):
        text = self._decoder.decode(bytes(b))
        if text:
            self._writer.write(text)
        return len(b)


class Writer(io.TextIOBase):
    """Replacement for sys.stdout / sys.stderr: every text goes to emit(stream, text)."""

    encoding = "utf-8"

    def __init__(self, emit, stream):
        self._emit = emit
        self._stream = stream
        self.buffer = WriterBuffer(self)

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

    def fileno(self):
        return self._stream  # as the native stream


def decode(b):
    try:
        return b.decode("utf-8", ERRORS)
    except UnicodeDecodeError:  # a byte read stopped inside a character
        return b.decode("utf-8", "replace")


class StdinBuffer(io.BufferedIOBase):
    """sys.stdin.buffer: the bytes of the same buffer as the text reads."""

    def __init__(self, stdin):
        self._stdin = stdin

    def readable(self):
        return True

    def _check(self, name):
        if self.closed:
            raise ValueError("%s of closed file" % name)

    def _take(self, n):
        stdin = self._stdin
        data, stdin._buf = stdin._buf[:n], stdin._buf[n:]
        return data

    def read(self, size=-1):
        self._check("read")
        stdin = self._stdin
        while (size is None or size < 0 or len(stdin._buf) < size) and stdin._fill():
            pass
        return self._take(None if size is None or size < 0 else size)

    def read1(self, size=-1):
        self._check("read")
        stdin = self._stdin
        if size == 0:
            return b""
        if not stdin._buf:
            stdin._fill()
        return self._take(None if size is None or size < 0 else size)

    def readline(self, size=-1):
        self._check("readline")
        stdin = self._stdin
        if size == 0:
            return b""
        while b"\n" not in stdin._buf and stdin._fill():
            pass
        end = stdin._buf.find(b"\n") + 1 or len(stdin._buf)
        return self._take(end if size is None or size < 0 else min(end, size))

    def readinto(self, b):
        self._check("readinto")
        data = self.read1(len(b))
        b[:len(data)] = data
        return len(data)


class Stdin(io.TextIOBase):
    """Replacement for sys.stdin: each line is requested from the control channel."""

    encoding = "utf-8"

    def __init__(self, ask):
        self._ask = ask
        self._buf = b""
        self._eof = False  # an EOF reply ends the input for good, as the end of a native pipe
        self._prompt = threading.local()
        self.buffer = StdinBuffer(self)

    @property
    def prompt(self):
        """Of the input() call that this thread is in: threads in input() do not share it."""
        return getattr(self._prompt, "text", "")

    @prompt.setter
    def prompt(self, text):
        self._prompt.text = text

    def readable(self):
        return True

    def reconfigure(self, **kwargs):
        pass

    @property
    def closed(self):
        return self.buffer.closed  # as a native text stream: closing only the buffer closes it

    def close(self):
        super().close()
        self.buffer.close()

    def _check(self):
        if self.closed or self.buffer.closed:
            raise ValueError("I/O operation on closed file.")

    def _fill(self):
        if self._eof:
            return False
        value = self._ask(self.prompt)
        if value is None:
            self._eof = True
            return False
        self._buf += (value + "\n").encode("utf-8", ERRORS)
        return True

    def readline(self, size=-1):
        self._check()
        if size == 0:
            return ""
        while b"\n" not in self._buf and self._fill():
            pass
        end = self._buf.find(b"\n") + 1 or len(self._buf)
        line, rest = decode(self._buf[:end]), self._buf[end:]
        if size is not None and 0 <= size < len(line):
            line, rest = line[:size], line[size:].encode("utf-8", ERRORS) + rest
        self._buf = rest
        return line

    def read(self, size=-1):
        self._check()
        if size is None or size < 0:
            while self._fill():
                pass
            text, self._buf = decode(self._buf), b""
            return text
        while len(decode(self._buf)) < size and self._fill():
            pass
        text = decode(self._buf)
        self._buf = text[size:].encode("utf-8", ERRORS)
        return text[:size]


class Channel:
    def __init__(self):
        # ctl_out is the private channel to Rust; fd 1 now goes to stderr.
        self.out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
        os.dup2(2, 1)
        # The control input is private too. Until raw stdin is supported (plan step 4) fd 0 is
        # EOF (/dev/null) for the program, so open(0) and os.read(0, n) end and never read the protocol.
        self.inp = os.fdopen(os.dup(0), "r", encoding="utf-8")
        devnull = os.open(os.devnull, os.O_RDONLY)
        os.dup2(devnull, 0)
        os.close(devnull)
        self.send_lock = threading.Lock()
        # One thread reads stdin and routes: input replies by request id, continue to the
        # step-limit pause. So several threads in input() and a pause cannot take each other's replies.
        self.cond = threading.Condition()
        self.replies = {}
        self.continues = []
        self.stopped = False
        self.closed = False
        self.last_id = 0
        self.saved = (sys.stdout, sys.stderr, sys.stdin, builtins.input, sys.__stdin__)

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

    def _route(self):
        while True:
            msg = self.read()
            with self.cond:
                kind = msg and msg.get("t")
                if msg is None:
                    self.closed = True
                elif kind == "stop":
                    self.stopped = True
                elif kind == "input":
                    self.replies[msg.get("id")] = msg
                elif kind == "continue":
                    self.continues.append(msg)
                self.cond.notify_all()
            if msg is None:
                return

    def wait_continue(self):
        """The next `continue` message, or None on stop or EOF."""
        with self.cond:
            while not self.continues and not (self.stopped or self.closed):
                self.cond.wait()
            return None if self.stopped or not self.continues else self.continues.pop(0)

    def ask(self, prompt):
        """Request one input line from Rust. None means EOF (closed, stop, or null value)."""
        # The library frames called from here are not the program's: they must not count towards
        # its recursion limit.
        trace = sys.gettrace()
        sys.settrace(None)
        try:
            return self._ask(prompt)
        finally:
            sys.settrace(trace)

    def _ask(self, prompt):
        self.before_input()
        with self.cond:
            self.last_id += 1
            request = self.last_id
        self.send({"t": "input_request", "id": request, "prompt": prompt})
        with self.cond:
            while request not in self.replies and not (self.stopped or self.closed):
                self.cond.wait()
            msg = self.replies.pop(request, None)
        if msg is None or self.stopped:
            return None
        value = msg.get("value")
        if value is None:
            return None
        value = str(value)
        # As a terminal shows what was typed: recorded in the output, not written to sys.stdout.
        self.emit(1, value + "\n")
        return value

    def install(self, emit, before_input):
        """Replace stdout, stderr, stdin and input(). before_input commits the trace."""
        self.before_input = before_input
        self.emit = emit
        threading.Thread(target=self._route, daemon=True).start()
        sys.stdout = Writer(emit, 1)
        sys.stderr = Writer(emit, 2)
        # sys.__stdin__ is what a program restores after a mock: never the control pipe.
        stdin = sys.stdin = sys.__stdin__ = Stdin(self.ask)
        native_input = builtins.input

        def flush_stdout():
            try:
                sys.stdout.flush()
            except Exception:
                pass

        def stepscope_input(prompt=""):
            if sys.stdin is not stdin:  # the program replaced it: input() reads from that one
                return native_input(prompt)
            prompt = str(prompt)
            flush_stdout()  # as the native input(): what a reassigned stdout holds is recorded now
            if prompt:
                sys.stdout.write(prompt)
            flush_stdout()
            stdin.prompt = prompt
            try:
                line = stdin.readline()
            finally:
                stdin.prompt = ""
            if not line:
                raise EOFError("EOF when reading a line")
            return line[:-1] if line.endswith("\n") else line

        builtins.input = stepscope_input

    def restore(self):
        sys.stdout, sys.stderr, sys.stdin, builtins.input, sys.__stdin__ = self.saved
