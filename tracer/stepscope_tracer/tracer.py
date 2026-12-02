"""sys.settrace based tracer: filtering, events, steps, limit (TDD 4.2, 4.3, 4.8)."""
import dis
import inspect
import os
import sys
import threading
import traceback
import zlib

from . import viewers
from .encoder import NO_RET, Encoder

EV_CALL, EV_LINE, EV_RETURN, EV_EXCEPTION, EV_UNCAUGHT = range(5)
KEYFRAME_EVERY = 200
COMMIT_STEPS = 250
COMMIT_SECONDS = 0.1
PRIMITIVES = (type(None), bool, int, float, str)


class _Holder:
    __slots__ = ("exc",)


_holder = _Holder()
_holder.exc = []
EXC_REFS = sys.getrefcount(_holder.exc)  # one holder and the argument


def _ops(*names):
    return frozenset(dis.opmap[n] for n in names if n in dis.opmap)


# f_lasti opcodes of a frame that returns normally. A suspended generator or coroutine reports
# the yield itself, or what follows it (RESUME on 3.13, the LOAD_CONST before YIELD_FROM on 3.9
# and 3.10). An exception passing through a yield from or await stops at the same opcodes, and
# so does throw(), hence a generator frame only suspends if no exception arrived since its
# last line (Entry.raised).
RETURN_OPS = _ops("RETURN_VALUE", "RETURN_CONST")
SUSPEND_OPS = RETURN_OPS | _ops("YIELD_VALUE", "YIELD_FROM", "SEND", "RESUME", "LOAD_CONST")
GENERATOR_FLAGS = (inspect.CO_GENERATOR | inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR
                   | inspect.CO_ITERABLE_COROUTINE)
REARM_DEPTH = 100
RECURSION_HEADROOM = 100
DEFAULT_EXCLUDES = (".venv", "venv", "env", "site-packages", "__pycache__")


def real(path):
    return os.path.normcase(os.path.realpath(path))


def brief(o):
    """Short text of a return value, without running user code."""
    t = type(o)
    try:
        if o is None or t in (bool, int, float):
            s = repr(o)
        elif t is str:
            s = repr(o[:100])
        else:
            s = "<%s>" % viewers.name_of(t)
    except ValueError:  # huge int
        s = "<int>"
    return s[:100]


def traceback_text(tb, t, message):
    """Traceback of an exception event, built without linecache or str(exc)."""
    lines = ["Traceback (most recent call last):\n"]
    while tb is not None:
        co = tb.tb_frame.f_code
        lines.append('  File "%s", line %d, in %s\n' % (co.co_filename, tb.tb_lineno, co.co_name))
        tb = tb.tb_next
    lines.append("%s: %s\n" % (viewers.name_of(t), message))
    return "".join(lines)


class Entry:
    """A user frame on the tracer stack.

    rows: ids of the exception rows of the exception raised in this frame (this frame's own
    row last) that is not yet known to end here; exc: that exception; handled: a line ran
    after it, so the rows are provisionally caught; raised: an exception event and no line since.
    """
    __slots__ = ("frame", "fid", "file_id", "name", "module", "rows", "exc", "handled", "raised")

    def __init__(self, frame, fid, file_id):
        self.frame = frame
        self.fid = fid
        self.file_id = file_id
        self.name = frame.f_code.co_name
        self.module = self.name == "<module>"
        self.rows = []
        self.exc = None
        self.handled = False
        self.raised = False


class Tracer:
    def __init__(self, store, chan, opts):
        self.store = store
        self.chan = chan
        self.limit = opts.limit
        self.single = opts.single_file
        self.root = real(opts.root)
        self.entry = real(opts.entry)
        self.excluded_paths = [real(os.path.join(opts.root, x)) for x in opts.exclude]
        self.excluded_names = set(DEFAULT_EXCLUDES)
        self.excluded_names.update(x for x in opts.exclude if "/" not in x and os.sep not in x)
        self.user_cache = {}
        self.file_ids = {}
        self.enc = Encoder(opts.preview, opts.primitives == "heap", opts.show_stdlib, self.is_user_file)
        self.stack = []
        self.main = None
        self.n = 0
        self.next_fid = 0
        self.chain = []        # ids of exception rows leaving a frame, not yet absorbed by a caller
        self.chain_exc = None  # the exception object of chain
        self.chan.install(self.output, self.commit)
        self._stop = threading.Event()
        self._committer = threading.Thread(target=self._commit_every, daemon=True)
        self._committer.start()
        self._install_recursion_headroom()

    def _install_recursion_headroom(self):
        """Give the tracer stack room above the program's own recursion limit.

        sys.setrecursionlimit and getrecursionlimit are wrapped so the program keeps seeing
        its own limit, which global_trace enforces on user frames (see there).
        """
        set_limit = sys.setrecursionlimit
        self.max_depth = sys.getrecursionlimit()
        set_limit(self.max_depth + RECURSION_HEADROOM)

        def setrecursionlimit(n):
            set_limit(n + RECURSION_HEADROOM)
            self.max_depth = n

        sys.setrecursionlimit = setrecursionlimit
        sys.getrecursionlimit = lambda: self.max_depth

    # ---- filtering ------------------------------------------------------

    def is_user_file(self, filename):
        r = self.user_cache.get(filename)
        if r is None:
            r = self.user_cache[filename] = self._check_user_file(filename)
        return r

    def _check_user_file(self, filename):
        if filename.startswith("<"):
            return False
        path = real(filename)
        if self.single:
            return path == self.entry
        if not path.startswith(self.root + os.sep):
            return False
        if any(path == x or path.startswith(x + os.sep) for x in self.excluded_paths):
            return False
        directories = path[len(self.root) + 1:].split(os.sep)[:-1]
        return not any(d in self.excluded_names for d in directories)

    def _file_id(self, filename):
        file_id = self.file_ids.get(filename)
        if file_id is None:
            file_id = self.file_ids[filename] = len(self.file_ids)
            try:
                with open(filename, "rb") as f:
                    source = f.read().decode("utf-8", "replace")
            except OSError:
                source = ""
            self.store.add_file(file_id, filename, source)
        return file_id

    # ---- trace functions ------------------------------------------------

    def global_trace(self, frame, event, arg):
        filename = frame.f_code.co_filename
        ok = self.user_cache.get(filename)
        if ok is None:
            ok = self.is_user_file(filename)
        if not ok:
            return None
        if len(self.stack) + 3 > self.max_depth:  # +3: run.py frames and the new frame
            # The program reached its recursion limit. Raising from a trace function
            # switches tracing off, so the profile hook turns it back on.
            sys.setprofile(self._rearm)
            raise RecursionError("maximum recursion depth exceeded")
        try:
            self._on_call(frame)
        except RecursionError:
            self._near_recursion_limit()
            # Trace the frame only if its entry was pushed before the overflow.
            if not self.stack or self.stack[-1].frame is not frame:
                return None
        except Exception:
            self.fail()
        return self.local_trace

    def local_trace(self, frame, event, arg):
        try:
            if self.stack[-1].frame is not frame:
                self._sync(frame)
            if event == "line":
                entry = self.stack[-1]
                entry.raised = False
                if self.chain:  # raised in a callee, caught by library code
                    self._resolve_chain()
                if entry.exc is not None:
                    # Dead: do not keep a caught exception and its frames alive. The encoder
                    # table may hold it as well (it once was in a variable), and on 3.11 and 3.12
                    # the f_locals dict of the frame still holds the variables deleted since
                    # the last step until it is read again.
                    frame.f_locals.get("")
                    refs = EXC_REFS + (id(entry.exc) in self.enc.table)
                    if sys.getrefcount(entry.exc) <= refs:
                        entry.exc = None
                if entry.rows and not entry.handled:  # provisionally caught; a re-raise undoes it
                    self._mark(entry.rows, 1)
                    entry.handled = True
                self._record(EV_LINE)
            elif event == "return":
                self._on_return(frame, arg)
            elif event == "exception":
                self._on_exception(arg)
        except RecursionError:
            self._near_recursion_limit()
        except Exception:
            self.fail()
        return self.local_trace

    def _near_recursion_limit(self):
        """The tracer itself overflowed the stack (deep library frames): skip the event.

        If CPython then switches tracing off, the profile hook re-arms it.
        """
        try:
            sys.setprofile(self._rearm)
        except RecursionError:
            pass

    def _rearm(self, frame, event, arg):
        if sys.gettrace() is None:
            sys.settrace(self.global_trace)
        elif len(self.stack) < REARM_DEPTH:
            sys.setprofile(None)

    def _sync(self, frame):
        """Drop entries of frames that exited while tracing was off (overflow recovery)."""
        if any(e.frame is frame for e in self.stack):
            while self.stack[-1].frame is not frame:
                stale = self.stack.pop()
                self.store.end_call(stale.fid, self.n, None)

    def _on_call(self, frame):
        if self.chain:
            self._resolve_chain()  # library code caught the exception and called back
        self.next_fid += 1
        fid = self.next_fid
        parent = self.stack[-1].fid if self.stack else 0
        code = frame.f_code
        entry = Entry(frame, fid, self._file_id(code.co_filename))
        if self.main is None:
            self.main = entry
        self.stack.append(entry)
        self.store.add_call(fid, parent, code.co_name, entry.file_id, code.co_firstlineno, self.n)
        self._record(EV_CALL)

    def _on_return(self, frame, arg):
        entry = self.stack[-1]
        ret, text = arg, brief(arg)
        if entry.rows and not self._returns_normally(frame):
            # A finally or with block ran and the exception leaves the frame: no return value.
            if entry.handled:
                self._mark(entry.rows, 0)
            self.chain = entry.rows
            self.chain_exc = entry.exc
            ret, text = NO_RET, None
        elif entry.rows or self.chain:
            self._mark(entry.rows + self.chain, 1)  # a normal return: everything was caught
            self._clear_chain()
        entry.rows = []
        entry.exc = None
        self.store.end_call(entry.fid, self.n, text)
        if frame.f_code.co_flags & inspect.CO_GENERATOR and not entry.raised and frame.f_lasti >= 0 \
                and frame.f_code.co_code[frame.f_lasti] not in RETURN_OPS:
            self.enc.suspending = frame
        try:
            self._record(EV_RETURN, ret)
        finally:
            self.stack.pop()

    def _returns_normally(self, frame):
        code = frame.f_code
        if frame.f_lasti < 0:
            return True
        op = code.co_code[frame.f_lasti]
        if not code.co_flags & GENERATOR_FLAGS:
            return op in RETURN_OPS
        if op in RETURN_OPS:
            return True
        return op in SUSPEND_OPS and not self.stack[-1].raised

    def _on_exception(self, arg):
        t, exc, tb = arg
        entry = self.stack[-1]
        if entry.rows and entry.exc is exc:
            # Raised again (bare raise, end of a finally): it is not caught after all.
            if entry.handled:
                self._mark(entry.rows, 0)
                entry.handled = False
        else:
            if entry.rows:  # replaced by another exception: the old one was caught
                self._mark(entry.rows, 1)
            if self.chain and self.chain_exc is not exc:
                self._resolve_chain()
            message = self._message(exc)
            row = self.store.add_exception(self.n, viewers.name_of(t), message, traceback_text(tb, t, message))
            entry.rows = self.chain + [row]  # absorb the rows that propagated into this frame
            self._clear_chain()
            entry.exc = exc
            entry.handled = False
        entry.raised = True
        self._record(EV_EXCEPTION)

    def _mark(self, row_ids, caught):
        self.store.set_caught(row_ids, caught)

    def _clear_chain(self):
        self.chain = []
        self.chain_exc = None

    def _resolve_chain(self):
        self._mark(self.chain, 1)
        self._clear_chain()

    def _message(self, exc):
        """str(exc) without user code: the builtin __str__ only when every argument is a primitive."""
        try:
            args = viewers.EXC_ARGS.__get__(exc)
            if all(type(a) in PRIMITIVES for a in args):
                for c in viewers.MRO_OF.__get__(type(exc)):
                    f = c.__dict__.get("__str__")
                    if f is not None and not self.enc.is_user_type(c):
                        return f(exc)
            return ", ".join(viewers.arg_repr(a) for a in args)
        except Exception:
            return ""

    # ---- steps ----------------------------------------------------------

    def _record(self, event, ret=NO_RET):
        idx = self.n
        stack = self.stack
        # f_lineno is 0 at the call event of module code on newer Pythons
        frames = [(e.fid, e.name, e.file_id, e.frame.f_lineno or e.frame.f_code.co_firstlineno,
                   e.frame.f_locals, e.module) for e in stack]
        keyframe = idx % KEYFRAME_EVERY == 0
        data = self.enc.snapshot(frames, ret, keyframe)
        top = stack[-1]
        self.store.add_step(idx, event, top.file_id, frames[-1][3], len(stack), top.fid,
                            int(keyframe), zlib.compress(data.encode("ascii"), 1))
        self.n = idx + 1
        if len(self.store.steps) >= COMMIT_STEPS:
            self.commit()
        if self.limit and self.n >= self.limit:
            self._pause()

    def output(self, stream, text):
        self.store.add_output(max(self.n - 1, 0), stream, text)

    def commit(self):
        with self.store.lock:
            self.store.commit()
            self.chan.send({"t": "progress", "steps": self.store.step_count})

    def _commit_every(self):
        """Commit pending rows every 100 ms, also while the program is blocked in a library call."""
        while not self._stop.wait(COMMIT_SECONDS):
            try:
                if self.store.dirty():
                    self.commit()
            except Exception:
                self.fail()

    def _pause(self):
        """Step limit reached: wait for continue or stop (TDD 4.8)."""
        self.commit()
        self.chan.send({"t": "limit_reached", "steps": self.n})
        while True:
            msg = self.chan.read()
            if msg is None or msg.get("t") == "stop":
                self.finish("limit")
                os._exit(0)
            if msg.get("t") == "continue":
                self.limit = int(msg.get("limit") or 0)
                return

    # ---- end of run -----------------------------------------------------

    def fail(self):
        """Internal error: diagnostic on the real stderr, done with status error, exit 1."""
        sys.settrace(None)
        traceback.print_exc(file=sys.__stderr__)
        try:
            self.finish("error")
        except Exception:
            traceback.print_exc(file=sys.__stderr__)
            try:
                self.chan.send({"t": "done", "status": "error", "steps": self.n})
            except Exception:
                pass
        finally:
            os._exit(1)

    def finish_uncaught(self, exc):
        """The program ended with an exception: final step, traceback on stderr."""
        tb = exc.__traceback__.tb_next or exc.__traceback__  # skip the exec frame
        text = "".join(traceback.format_exception(type(exc), exc, tb))
        self.stack = [self.main]
        self._record(EV_UNCAUGHT)
        self.store.add_exception(self.n - 1, viewers.name_of(type(exc)), self._message(exc), text)
        sys.stderr.write(text)
        self.finish("exception")

    def finish_exit(self, exc):
        """SystemExit: like CPython, a non-integer code is written to stderr; not an error."""
        code = exc.code
        if code is None:
            code = 0
        elif issubclass(type(code), int):
            code = int.__int__(code)
        else:
            sys.stderr.write((code if type(code) is str else viewers.arg_repr(code)) + "\n")
            code = 1
        self._mark(self.chain, 1)
        self._clear_chain()
        self.finish("ok", exit_code=code)

    def finish(self, status, **extra):
        try:
            self.enc.release_all()
        except Exception:
            pass
        self._stop.set()
        if threading.current_thread() is not self._committer:
            self._committer.join()
        self.store.set_meta("status", status)
        self.store.set_meta("steps", self.n)
        self.commit()
        self.store.close()
        self.chan.restore()
        self.chan.send(dict(extra, t="done", status=status, steps=self.n))
