"""sys.settrace based tracer: filtering, events, steps, limit (TDD 4.2, 4.3, 4.8)."""
import ast
import atexit
import builtins
import dis
import importlib.machinery
import inspect
import linecache
import operator
import os
import sqlite3
import sys
import sysconfig
import threading
import traceback
import zlib
from types import CellType

try:
    import ctypes
except ImportError:  # no ctypes: every C level is charged, as before
    ctypes = None

from . import viewers
from .encoder import NO_RET, Encoder

EV_CALL, EV_LINE, EV_RETURN, EV_EXCEPTION, EV_UNCAUGHT = range(5)
KEYFRAME_EVERY = 200
COMMIT_STEPS = 250
COMMIT_SECONDS = 0.1
EXC_TRACEBACK = BaseException.__dict__["__traceback__"]
EXC_CONTEXT = BaseException.__dict__["__context__"]
EXC_CAUSE = BaseException.__dict__["__cause__"]
EXC_SUPPRESS = BaseException.__dict__["__suppress_context__"]
EXIT_CODE = SystemExit.__dict__["code"]  # not exc.code: a program property would run
GROUP = getattr(builtins, "BaseExceptionGroup", None)  # 3.11+
GROUP_MESSAGE = GROUP.__dict__["message"] if GROUP else None  # built-in descriptors: no program property runs
GROUP_CHILDREN = GROUP.__dict__["exceptions"] if GROUP else None
GROUP_SHOWN = 10  # sub-exceptions shown per group
GROUP_DEPTH = 5  # nested groups shown
GROUP_BUDGET = 50  # sub-exceptions shown in all
EXC_TEXT_ARGS = 10  # arguments shown in the text of an exception in flight
EXC_TEXT_CHARS = 200
# winerror (Windows only) comes last: when it is set, str() shows it instead of the errno
OSERROR_FIELDS = {name: OSError.__dict__[name]
                  for name in ("errno", "strerror", "filename", "filename2", "winerror") if name in OSError.__dict__}
DIRECT_CAUSE = "\nThe above exception was the direct cause of the following exception:\n\n"
DURING_HANDLING = "\nDuring handling of the above exception, another exception occurred:\n\n"
PRIMITIVES = frozenset(id(t) for t in (type(None), bool, int, float, str))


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
RAISE_OPS = _ops("RAISE_VARARGS", "RERAISE")
# The instruction of a frame that finishes a yield from or an await: YIELD_FROM on 3.9 and 3.10, SEND
# on 3.11, END_SEND on 3.12 and later. The StopIteration of the delegate's return is an event there.
DELEGATION_OPS = _ops("YIELD_FROM", "SEND", "END_SEND")
RERAISE_OPS = _ops("RERAISE")
CLEANUP_OPS = _ops("COPY", "POP_EXCEPT", "LOAD_CONST", "STORE_FAST", "DELETE_FAST", "STORE_DEREF", "DELETE_DEREF")
FOR_ITER = dis.opmap["FOR_ITER"]
CACHE = dis.opmap.get("CACHE", -1)
GET_ANEXT = dis.opmap["GET_ANEXT"]  # the instruction two before the SEND of an async for
HANDLER_OPS = _ops("SETUP_FINALLY", "SETUP_WITH", "SETUP_ASYNC_WITH")  # 3.9 and 3.10: later versions have a table
SUSPEND_OPS = RETURN_OPS | _ops("YIELD_VALUE", "YIELD_FROM", "SEND", "RESUME", "LOAD_CONST")
GENERATOR_FLAGS = (inspect.CO_GENERATOR | inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR
                   | inspect.CO_ITERABLE_COROUTINE)
REARM_DEPTH = 100
# CPython 3.12.0 to 3.12.9: after a trace call, the interpreter writes back the f_locals dict that was read
# during it. For a module or class body with inlined comprehension variables (PEP 709) the dict lacks
# the variable that is bound at that moment, so it is overwritten with None (the program then computes
# with None, or prints a RuntimeWarning). Read while the variable is still unbound, it is harmless.
LOCALS_WRITE_BACK_BUG = (3, 12) <= sys.version_info[:3] < (3, 12, 10)
COUNT_C_CALLS = sys.version_info[:2] == (3, 11) and ctypes is not None
BUILTIN_FUNCTION = type(len)
METH_FASTCALL = 0x80  # the flags of a builtin function: VARARGS 1, NOARGS 4, O 8, FASTCALL 0x80, METHOD 0x200
METH_CALLING = 0x1 | 0x4 | 0x8 | METH_FASTCALL | 0x200
RECURSION_HEADROOM = 100
WATCH_STACK = sys.version_info >= (3, 14)  # a C stack overflow can remove the trace and the profile hooks
WATCH_TOOL = 4  # a sys.monitoring tool id: an error in a callback does not remove it
PROFILE_ROOM = 10  # 3.11: interpreter levels that the profile hook needs below its limit
PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__)) + os.sep
DEFAULT_EXCLUDES = (".venv", "venv", "env", "site-packages", "dist-packages", "__pycache__")


def ends_iteration(t, tb, frame):
    """Whether the exception is the end of a yield from, an await, a for or an async for, raised by the
    interpreter or by the __next__ or __anext__ it called: not a problem. A for consumes the StopIteration
    that arrives at its FOR_ITER, if the interpreter or a __next__ raised it. A StopIteration raised by
    other program code (a function called by map, say) has a traceback that ends elsewhere; so does the
    StopAsyncIteration of an async __anext__."""
    at = frame.f_lasti
    if at < 0:
        return False
    code = frame.f_code.co_code
    if t is StopIteration:
        if code[at] == FOR_ITER:
            while tb is not None and tb.tb_next is not None:
                tb = tb.tb_next
            return tb is None or tb.tb_frame.f_code.co_name == "__next__"
        return tb is None and code[at] in DELEGATION_OPS
    while at and code[at] == CACHE:  # 3.12 and later: f_lasti may be on the cache entry that follows the SEND
        at -= 2
    return t is StopAsyncIteration and tb is not None \
        and code[at] in DELEGATION_OPS and at >= 4 and code[at - 4] == GET_ANEXT


def only_reraises(code, target):
    """Whether the handler at target only cleans up and re-raises (the exit of an except clause: COPY, POP_EXCEPT,
    the name of an except as, RERAISE): it catches nothing."""
    for ins in dis.get_instructions(code):
        if ins.offset >= target:
            if ins.opcode in RERAISE_OPS:
                return True
            if ins.opcode not in CLEANUP_OPS:
                return False
    return False


def has_handler(frame):
    """Whether the running frame may catch what is raised at its current instruction: a try or with block
    around it. 3.9 and 3.10 have no table of the blocks: any in the function counts. From 3.11 the exit of an
    except clause (it only re-raises) is not one. From 3.12 the wrapper
    around a generator or coroutine body (its entries all lead to the last handler) is not one."""
    code = frame.f_code
    if not hasattr(code, "co_exceptiontable"):
        return any(op in HANDLER_OPS for op in code.co_code[::2])
    if not code.co_exceptiontable:
        return False
    parse = getattr(dis, "_parse_exception_table", None)
    if parse is None:
        return True
    entries = parse(code)
    wrapper = max(e.target for e in entries) if sys.version_info >= (3, 12) and code.co_flags & GENERATOR_FLAGS else -1
    at = frame.f_lasti
    return any(e.start <= at < e.end and e.target != wrapper and not only_reraises(code, e.target) for e in entries)


# CPython 3.12 and later run a list, set or dict comprehension in the frame that holds it (PEP 709): its variables
# are fast locals of that frame, saved by LOAD_FAST_AND_CLEAR at the start and restored at the end.
INLINES_COMPREHENSIONS = sys.version_info >= (3, 12)
LOAD_FAST_AND_CLEAR = dis.opmap.get("LOAD_FAST_AND_CLEAR", -1)
COMPREHENSION_SPANS = {}  # code object -> spans, see comprehension_spans


def restored_names(insts, i):
    """(names, offset of the RERAISE) of the handler at insts[i] if it gives names back to the frame (SWAP, POP_TOP,
    an optional SWAP, STORE_FAST for each name, RERAISE: what the interpreter runs when an inlined comprehension
    raises), else None."""
    ops = [x.opname for x in insts[i:i + 3]]
    if ops[:2] != ["SWAP", "POP_TOP"]:
        return None
    j = i + 2 + (ops[2:] == ["SWAP"])
    names = []
    while j < len(insts) and insts[j].opname == "STORE_FAST":
        names.append(insts[j].argval)
        j += 1
    return (names, insts[j].offset) if names and j < len(insts) and insts[j].opname == "RERAISE" else None


def stored_names(insts, start, end):
    """The names that the instructions from offset start up to end store into (a fast local or a cell)."""
    names = set()
    for x in insts:
        if start <= x.offset < end:
            if x.opname == "STORE_FAST_STORE_FAST":
                names.update(x.argval)
            elif x.opname == "STORE_FAST_LOAD_FAST":
                names.add(x.argval[0])
            elif x.opname in ("STORE_FAST", "STORE_DEREF"):
                names.add(x.argval)
    return names


def comprehension_spans(code):
    """[(start, end, names)] of the inlined comprehensions of the code: while f_lasti is in start..end the names are
    the comprehension's own, not the frame's. The names are in the order of the code (the outer loop variable
    first), and the comprehensions are in the order of their start, so that a nested one comes after the one that
    holds it. The table of the handlers tells: a comprehension is the try block whose handler restores the names
    that it saved. The span goes up to the first instruction after the block, where the variable still holds the
    last value, and the handler's code is a span too (a comprehension that raised has not given its names back
    yet). A name that the comprehension only reads (the interpreter also saves those of a class body that it must
    not see) is not its own. Nested comprehensions have spans of their own."""
    spans = COMPREHENSION_SPANS.get(code)
    if spans is None:
        spans = COMPREHENSION_SPANS[code] = []
        if INLINES_COMPREHENSIONS and code.co_exceptiontable and LOAD_FAST_AND_CLEAR in code.co_code[::2]:
            insts = list(dis.get_instructions(code))
            index = {x.offset: i for i, x in enumerate(insts)}
            entries = dis._parse_exception_table(code)
            targets = {e.target for e in entries}
            body = {}  # handler -> (start, end) over the entries that lead to it, the handlers' own code left out
            for e in entries:
                if e.start not in targets and e.target in index:
                    first, last = body.get(e.target, (e.start, e.end))
                    body[e.target] = (min(first, e.start), max(last, e.end))
            for target, (start, end) in sorted(body.items(), key=lambda item: item[1]):
                restored = restored_names(insts, index[target])  # the handler stores the names in reverse
                stored = restored and stored_names(insts, start, end)
                names = restored and [n for n in reversed(restored[0]) if n in stored]
                if names:
                    spans += [(start, end, names), (target, restored[1], names)]
    return spans


def ends_loop(t, tb, frame):
    """Whether the exception raised in this frame (the __next__ or __anext__ of a class) is the end of the for
    or async for that called it: raised here, in a function that has no handler to catch it, so the loop
    gets it. Not a generator, whose StopIteration becomes a RuntimeError."""
    caller = frame.f_back
    return tb is not None and tb.tb_next is None and caller is not None \
        and frame.f_code.co_name in ("__next__", "__anext__") \
        and not frame.f_code.co_flags & (inspect.CO_GENERATOR | inspect.CO_ASYNC_GENERATOR) \
        and ends_iteration(t, tb, caller) and not has_handler(frame)


def real(path):
    return os.path.normcase(os.path.realpath(path))


def with_sep(path):
    """path ending with exactly one separator: '/' and 'E:\\' already do, '/a' does not."""
    return path if path.endswith(os.sep) else path + os.sep


# The running interpreter's library folders are never the user's files, whatever the project root.
# path in _check_user_file is already a real path, so the real path of each folder is what matches.
LIBRARY_PREFIXES = tuple(
    {with_sep(real(sysconfig.get_path(n))) for n in ("stdlib", "platstdlib", "purelib", "platlib")})


def plain(a, budget):
    """Whether repr(a) runs no program code: primitives and bytes, and exact tuples and lists of
    them. budget is a one item list: the number of items that may still be looked at."""
    t = type(a)
    if id(t) in PRIMITIVES or t is bytes:
        return True
    if t is tuple or t is list:
        budget[0] -= len(a)
        return budget[0] >= 0 and all(plain(x, budget) for x in a)
    return False


def brief(o):
    """Short text of a return value, without running user code."""
    t = type(o)
    try:
        if o is None or t is bool or t is int or t is float:
            s = repr(o)
        elif t is str:
            s = repr(o[:100])
        else:
            s = "<%s>" % viewers.name_of(t)
    except ValueError:  # huge int
        s = "<int>"
    return s[:100]


def uncounted(f):
    """3.11: 1 if the interpreter does not count the call of builtin function f once specialized, else 0.

    Only a METH_FASTCALL builtin (with or without keywords: sum, sorted, print) is called directly.
    METH_O (any, all), METH_VARARGS (max, min, reduce) and the others keep their count.
    The flags are read from the PyMethodDef of the PyCFunctionObject: the header, then m_ml.
    """
    if type(f) is not BUILTIN_FUNCTION:
        return 0
    size = ctypes.sizeof(ctypes.c_void_p)
    ml = ctypes.c_void_p.from_address(id(f) + 2 * size).value
    flags = ctypes.c_int.from_address(ml + 2 * size).value  # ml_name, ml_meth, ml_flags
    return int(flags & METH_CALLING == METH_FASTCALL)


def frame_line(tb):
    return '  File "%s", line %d, in %s\n' % (tb.tb_frame.f_code.co_filename, tb.tb_lineno, tb.tb_frame.f_code.co_name)


def frame_lines(tb):
    lines = []
    while tb is not None:
        lines.append(frame_line(tb))
        tb = tb.tb_next
    return lines


def tail_line(t, message):
    """The last line of a traceback: the exception type and its message."""
    name = viewers.type_name(t)
    name = name[len("__main__."):] if name.startswith("__main__.") else name
    return "%s: %s\n" % (name, message) if message else name + "\n"


def exception_text(exc):
    """What repr(exc) shows, from the built-in fields: the type and its arguments (a plain value as repr
    prints it, anything else as <Type>). No __repr__ or __str__ of the program runs."""
    name = viewers.name_of(type(exc))
    try:
        args = viewers.EXC_ARGS.__get__(exc)
        shown = [viewers.arg_repr(a) for a in args[:EXC_TEXT_ARGS]]
        text = "%s(%s%s)" % (name, ", ".join(shown), ", ..." if len(args) > EXC_TEXT_ARGS else "")
    except Exception:
        text = name + "(...)"
    return text if len(text) <= EXC_TEXT_CHARS else text[:EXC_TEXT_CHARS - 3] + "..."


TRY_STAR = getattr(ast, "TryStar", ast.Try)  # 3.11+
INLINED_COMPREHENSIONS = sys.version_info >= (3, 12)  # PEP 709: no frame of their own
# a line kind: cleanup only right after an exception event or another such line (one per nested level)
COMPREHENSION = "comprehension"


def named_value(node, frame):
    """What a Name or Attribute in an except clause stands for, read without running program code: the locals,
    the globals and the builtins; an attribute only from the dict of a module or of a class and its bases.
    None when it is not found there."""
    if isinstance(node, ast.Name):
        for scope in (frame.f_locals, frame.f_globals, builtins.__dict__):
            try:
                return scope[node.id]
            except KeyError:
                pass
    elif isinstance(node, ast.Attribute):
        owner = named_value(node.value, frame)
        if type(owner) is type(sys):
            scopes = [owner.__dict__]
        else:
            scopes = [b.__dict__ for b in owner.__mro__] if isinstance(owner, type) else []
        for scope in scopes:
            if node.attr in scope:
                return scope[node.attr]
    return None


def handler_matches(exc, node, frame):
    """Whether an except clause naming `node` (a class, an attribute or a tuple of them) catches the exception:
    the types are tested against the MRO of its class, as CPython does. None when a name cannot be resolved."""
    classes = []
    for n in node.elts if isinstance(node, ast.Tuple) else [node]:
        value = named_value(n, frame)
        classes.extend(value if isinstance(value, tuple) else [value])  # a name can hold a tuple of classes
    if not all(isinstance(c, type) and issubclass(c, BaseException) for c in classes):
        return None
    return any(c in type(exc).__mro__ for c in classes)


def cleanup_lines(source):
    """The lines of a file that run while an exception passes through the frame, not handled: {line: True} for a
    finally block and the exit of a with statement (the lines of its body, which come before it), {line: False} for an
    except clause, the innermost wins (the line of its header holds the expression of the exception types it names:
    it catches the exception only if they match it), COMPREHENSION for the other lines of an inlined comprehension
    (3.12+: its cleanup handler runs the line again while the exception unwinds)."""
    kinds = {}
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return kinds
    for node in ast.walk(tree):  # outer nodes first
        if isinstance(node, (ast.Try, TRY_STAR)):
            for handler in node.handlers:
                kinds.update(dict.fromkeys(range(handler.lineno, handler.end_lineno + 1), False))
                if handler.type is not None and type(node) is ast.Try:  # a bare except, and except*, always end the row
                    kinds.update(dict.fromkeys(range(handler.lineno, handler.type.end_lineno + 1), handler.type))
            if node.finalbody:
                kinds.update(dict.fromkeys(range(node.finalbody[0].lineno, node.finalbody[-1].end_lineno + 1), True))
        elif isinstance(node, (ast.With, ast.AsyncWith)):
            # the exit call has the line of the statement (3.10+), reached from its body: not the line that enters it
            last = max(n.lineno for stmt in node.body for n in ast.walk(stmt) if isinstance(n, ast.stmt))
            end = max(stmt.end_lineno for stmt in node.body)  # the last statement can span several lines
            kinds[node.lineno] = (node.body[0].lineno, end)
            if sys.version_info < (3, 10):  # ... or of the last statement of the body (3.9)
                kinds[last] = True
        elif INLINED_COMPREHENSIONS and isinstance(node, (ast.ListComp, ast.SetComp, ast.DictComp)):
            for line in range(node.lineno, node.end_lineno + 1):
                if kinds.get(line) in (None, False):  # inside an except clause too: the comprehension is the innermost
                    kinds[line] = COMPREHENSION
    return kinds


def traceback_text(tb, t, message, source=False, extra=""):
    """Traceback of an exception, built from the built-in metadata: no str(exc) and no hook of the
    program. source: also the source lines, read from the files (an event row does not need them);
    extra: lines for the end of the frames (the file of a SyntaxError)."""
    lines = ["Traceback (most recent call last):\n"] if tb is not None else []
    last, repeats = None, 0
    while tb is not None:
        co = tb.tb_frame.f_code
        key = (co.co_filename, tb.tb_lineno, co.co_name)
        repeats = repeats + 1 if key == last else 1
        last = key
        if repeats <= 3:  # as CPython, a line that repeats is shown three times
            lines.append(frame_line(tb))
            if source:
                text = linecache.getline(co.co_filename, tb.tb_lineno).strip()  # no module globals: no loader
                if text:
                    lines.append("    %s\n" % text)
        tb = tb.tb_next
        if repeats > 3 and (tb is None or (tb.tb_frame.f_code.co_filename, tb.tb_lineno,
                                            tb.tb_frame.f_code.co_name) != key):
            more = repeats - 3
            lines.append("  [Previous line repeated %d more time%s]\n" % (more, "" if more == 1 else "s"))
    lines.append(extra)
    lines.append(tail_line(t, message))
    return "".join(lines)


def syntax_error_parts(e):
    """The file lines of a SyntaxError and its bare message as CPython prints them, or None."""
    if not issubclass(type(e), SyntaxError):
        return None
    args = viewers.EXC_ARGS.__get__(e)
    if len(args) != 2 or type(args[0]) is not str or type(args[1]) is not tuple:
        return None
    detail = args[1]
    if len(detail) < 4 or type(detail[0]) is not str or type(detail[1]) is not int:
        return None
    text = '  File "%s", line %d\n' % detail[:2]
    line = detail[3]
    if type(line) is str and line.strip():
        text += "    %s\n" % line.strip()
        offset = detail[2]
        lead = len(line) - len(line.lstrip())
        if type(offset) is int and offset > lead:
            text += "    %s^\n" % (" " * (offset - 1 - lead))
    return text, args[0]


def scrub_limit_error(tb):
    """Cut what the recursion check left at the end of a traceback: the callee that never started and
    global_trace, which raised. What remains ends at the line that made the call, as natively."""
    while tb is not None:
        callee = tb.tb_next
        if callee is not None and callee.tb_next is not None \
                and callee.tb_next.tb_frame.f_code is GLOBAL_TRACE_CODE:
            tb.tb_next = None
            return
        tb = callee


def scrub_own_frames(tb, is_user_file):
    """Unlink from a traceback what the tracer added: its own frames (the input replacement, the
    limit pause) and the library frames they called. Program frames after them stay (a __str__
    called from the prompt), with the library frames that they called. The first frame is never ours: it is the
    program's."""
    inside = False
    while tb.tb_next is not None:
        filename = tb.tb_next.tb_frame.f_code.co_filename
        inside = filename.startswith(PACKAGE_DIR) or (inside and not is_user_file(filename))
        if inside and not is_user_file(filename):
            tb.tb_next = tb.tb_next.tb_next
        else:
            tb = tb.tb_next


def print_diagnostic():
    """The current exception on the real stderr; formatting it may run program code that raises."""
    try:
        traceback.print_exc(file=sys.__stderr__)
    except Exception:
        pass


class Held:
    """An exception whose frame is still handling it (a finally or except block) while another is raised."""
    __slots__ = ("rows", "exc", "handled")

    def __init__(self, rows, exc, handled):
        self.rows = rows
        self.exc = exc
        self.handled = handled


class Entry:
    """A user frame on the tracer stack.

    rows: ids of the exception rows of the exception raised in this frame (this frame's own
    row last) that is not yet known to end here; exc: that exception; handled: a line ran
    after it, so the rows are provisionally caught; raised: an exception event and no line since;
    tb: id of the traceback of that exception at its last event (a raise of the same instance
    again has a new one, a bare raise does not); pending: Held exceptions raised before it;
    flight: the text of the exception in flight in this frame (shown on its card), from its exception
    event until a line runs that is not a finally block or the exit of a with, or the frame ends.
    """
    __slots__ = ("frame", "fid", "file_id", "name", "module", "rows", "exc", "handled", "raised",
                 "tb", "pending", "depth", "namespace", "ends_loop", "outer", "flight", "prev_line", "unwinding")

    def __init__(self, frame, fid, file_id, depth):
        self.frame = frame
        self.depth = depth  # of the program, as the recursion limit counts it
        self.fid = fid
        self.file_id = file_id
        self.name = frame.f_code.co_name
        self.module = self.name == "<module>"
        self.rows = []
        self.exc = None
        self.handled = False
        self.raised = False
        self.tb = 0
        self.pending = []
        self.namespace = None
        self.flight = None
        self.prev_line = 0  # the line that ran before the current one
        self.unwinding = False  # the last line was a comprehension line that kept the row (see COMPREHENSION)
        self.ends_loop = False  # the frame leaves with the StopIteration that ends a for (no row, no return value)
        self.outer = {}  # function frame: the values that its names, which a comprehension also binds, had before it

    def variables(self):
        """The dict of the variables of the frame. From 3.12 the dict of a module or class body is read once, at its
        first step, and kept: it is the same live dict for the whole life of the frame, and f_locals is not it while an
        inlined comprehension runs (3.13: only the comprehension's variables; 3.12.0 to 3.12.9: reading it also
        overwrites those variables, see LOCALS_WRITE_BACK_BUG)."""
        frame = self.frame
        if INLINES_COMPREHENSIONS and not frame.f_code.co_flags & inspect.CO_OPTIMIZED:
            if self.namespace is None:
                self.namespace = frame.f_locals
            return self.namespace
        return frame.f_locals

    def scopes(self):
        """(variables, comp): the variables of the frame and, apart, the ones of an inlined comprehension that is
        running in it (None if none). A comprehension variable is not a variable of the frame, even where it has the
        name of one: a function's own x keeps the value that it had before the comprehension, a module's or class's
        own names stay as they are. The comprehension's variables of a module or class body cannot be read where
        LOCALS_WRITE_BACK_BUG is."""
        frame = self.frame
        code = frame.f_code
        spans = comprehension_spans(code) if INLINES_COMPREHENSIONS else None
        if not spans:
            return self.variables(), None
        active = dict.fromkeys(n for start, end, names in spans if start <= frame.f_lasti <= end for n in names)
        if not code.co_flags & inspect.CO_OPTIMIZED:
            if not active or LOCALS_WRITE_BACK_BUG:
                return self.variables(), None
            namespace = self.variables()
            held = frame.f_locals
            if held is namespace:  # all of the comprehension's variables are unbound: f_locals is the namespace itself
                return namespace, None
            comp = {n: held[n] for n in active if n in held}
            return namespace, comp or None
        held = frame.f_locals
        if not active:
            self.outer = {n: held[n] for _, _, names in spans for n in names if n in held}
            return held, None
        own = {}
        comp = {n: held[n] for n in active if n in held}  # the order of the code, not the one of the slots
        for n in code.co_varnames:  # the order of the slots, which is the one of f_locals
            if n in active:
                if n in self.outer:
                    own[n] = self.outer[n]
            elif n in held:
                own[n] = held[n]
        own.update((n, v) for n, v in held.items() if n not in own and n not in active)  # cells and free variables
        return own, comp or None


class FreshSourceLoader(importlib.machinery.SourceFileLoader):
    """Loads a project module from the bytes of its file now, never from a .pyc whose recorded size and
    mtime second happen to match, and keeps those bytes as the source that the tracer stores."""

    sources = None  # path -> decoded source, shared with the tracer

    def get_code(self, fullname):
        path = self.get_filename(fullname)
        data = self.get_data(path)
        self.sources[path] = data.decode("utf-8", "replace")
        return self.source_to_code(data, path)


class ProjectFinder:
    """Finds modules as usual, but loads the ones that are the project's files with FreshSourceLoader."""

    def __init__(self, tracer):
        self.tracer = tracer

    def find_spec(self, name, path=None, target=None):
        spec = importlib.machinery.PathFinder.find_spec(name, path, target)
        loader = spec.loader if spec is not None else None
        if type(loader) is importlib.machinery.SourceFileLoader and self.tracer.is_user_file(loader.path):
            spec.loader = FreshSourceLoader(loader.name, loader.path)
        return spec


class Tracer:
    def __init__(self, store, chan, opts):
        self.store = store
        self.chan = chan
        self.limit = opts.limit
        self.single = opts.single_file
        self.root_prefix = with_sep(real(opts.root))
        self.entry = real(opts.entry)
        self.entry_source = None  # the bytes that run.py compiled, decoded: the stored source of the entry
        self.excluded_paths = [real(os.path.join(opts.root, x)) for x in opts.exclude]
        self.excluded_names = set(DEFAULT_EXCLUDES)
        self.excluded_names.update(x for x in opts.exclude if "/" not in x and os.sep not in x)
        self.user_cache = {}
        self.module_sources = {}  # path -> source of the project modules, as FreshSourceLoader read it
        self.file_ids = {}
        self.sources = {}  # file_id -> source
        self.cleanup = {}  # file_id -> cleanup_lines(source)
        self.enc = Encoder(opts.preview, opts.primitives == "heap", opts.show_stdlib, self.is_user_file)
        self.stack = []
        self.main = None
        self.n = 0
        self.next_fid = 0
        self.scopes = {}       # id(globals) -> (fid, name, globals) of the modules shown as scopes
        # (row ids, exception, frames of the stack below) of what a frame raised, when it exited with one
        self.chain = []
        self.chain_top = 0     # the greatest of those depths
        self.chan.install(self.output, self.commit)
        self._stop = threading.Event()
        self._committer = threading.Thread(target=self._commit_every, daemon=True)
        self._committer.start()
        self._install_recursion_headroom()

    def _install_recursion_headroom(self):
        """Give the tracer stack room above the program's own recursion limit.

        The interpreter limit is the program's plus RECURSION_HEADROOM. The program's own limit
        is enforced by global_trace, which measures the interpreter's depth at every call, so
        frames of untraced modules and the C calls that count in the interpreter count here too.
        sys.setrecursionlimit and getrecursionlimit are replaced to keep the program's view.
        """
        real_set = self.real_set = sys.setrecursionlimit
        self.max_depth = sys.getrecursionlimit()
        real_set(self.max_depth + RECURSION_HEADROOM)
        self.call_depth = 0  # of the frame global_trace is looking at
        self.base = None  # before 3.12: the interpreter's depth minus the program's, in global_trace
        self.rearm = False  # the profile hook turns tracing back on after an overflow
        self.watching = False
        # 3.11: METH_FASTCALL builtin functions running, which the interpreter does not charge once specialized
        self.c_levels = 0
        if COUNT_C_CALLS:
            sys.setprofile(self._profile)
        self.frames_below = None  # Python frames under the program's module frame (run.py)

        def setrecursionlimit(n):
            try:
                limit = operator.index(n)
            except TypeError:
                limit = 0
            if limit < 1:
                real_set(n)  # raises what the interpreter raises for this argument
            # The interpreter's check: the depth of the caller, plus the C call before Python 3.12.
            depth = -self.frames_below
            frame = sys._getframe(1)
            while frame is not None:
                depth += 1
                frame = frame.f_back
            if sys.version_info < (3, 12):
                depth += 1
            # Python 3.9.0 to 3.9.9 compare the depth with the low-water mark of the new limit.
            mark = limit
            if sys.version_info < (3, 9, 10):
                mark = limit - 50 if limit > 200 else 3 * (limit >> 2)
            if depth >= mark:
                raise RecursionError("cannot set the recursion limit to %i at the recursion depth %i: "
                                     "the limit is too low" % (limit, depth))
            real_set(limit + RECURSION_HEADROOM)
            self.max_depth = limit

        sys.setrecursionlimit = setrecursionlimit
        sys.getrecursionlimit = lambda: self.max_depth

    def _depth(self, frame):
        """The depth the program has for this frame at its call event, as in the interpreter.

        Before 3.12 C calls count (a builtin, a rich comparison, on 3.11 the C wrapper of an
        lru_cache), so the interpreter's own depth is read, from the error of a call that must
        fail. From 3.12 only Python frames count.
        """
        if self.frames_below is None:  # the first frame is the module frame of the program: depth 1
            self.frames_below = -1
            below = frame
            while below is not None:
                self.frames_below += 1
                below = below.f_back
        if sys.version_info < (3, 12):
            try:
                self.real_set(1)
            except RecursionError as e:
                text = e.args[0]
                start = text.index("depth ") + 6
                depth = int(text[start:text.index(":", start)])
            if self.base is None:
                self.base = depth - 1 - self.c_levels
            virtual = depth - self.base - self.c_levels
            if COUNT_C_CALLS and depth > self.max_depth + RECURSION_HEADROOM - PROFILE_ROOM:
                # The levels that are not charged took the interpreter to its own limit before the
                # program's. Stop here: an overflow in the profile hook removes it and loses c_levels.
                return max(virtual, self.max_depth + 1)
            return virtual
        stack = self.stack
        top = stack[-1].frame if stack else None
        n = 0
        while frame is not None and frame is not top:
            n += 1
            frame = frame.f_back
        return n - self.frames_below if frame is None else stack[-1].depth + n

    def load_project_modules_fresh(self):
        """Project mode: import the project's modules from their current source."""
        FreshSourceLoader.sources = self.module_sources
        at = sys.meta_path.index(importlib.machinery.PathFinder)
        sys.meta_path.insert(at, ProjectFinder(self))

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
        if not path.startswith(self.root_prefix) or path.startswith(LIBRARY_PREFIXES):
            return False
        if any(path == x or path.startswith(x + os.sep) for x in self.excluded_paths):
            return False
        directories = path[len(self.root_prefix):].split(os.sep)[:-1]
        return not any(d in self.excluded_names for d in directories)

    def _file_id(self, filename):
        file_id = self.file_ids.get(filename)
        if file_id is None:
            file_id = self.file_ids[filename] = len(self.file_ids)
            if self.entry_source is not None and real(filename) == self.entry:
                source = self.entry_source
            elif filename in self.module_sources:
                source = self.module_sources[filename]
            else:
                try:
                    with open(filename, "rb") as f:
                        source = f.read().decode("utf-8", "replace")
                except OSError:
                    source = ""
            self.sources[file_id] = source
            self.store.add_file(file_id, filename, source)
        return file_id

    # ---- trace functions ------------------------------------------------

    def global_trace(self, frame, event, arg):
        filename = frame.f_code.co_filename
        if filename.startswith(PACKAGE_DIR):  # the tracer's own frames called by the program (print, ...)
            return None
        depth = self.call_depth = self._depth(frame)
        if depth > self.max_depth:
            # The program reached its recursion limit. Raising from a trace function
            # switches tracing off, so the profile hook turns it back on.
            self._arm()
            raise RecursionError("maximum recursion depth exceeded")
        ok = self.user_cache.get(filename)
        if ok is None:
            ok = self.is_user_file(filename)
        if not ok:
            return None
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
            if not self.stack:  # not one of ours (3.11: a frame resumed by a throw into a delegating generator)
                return self.local_trace
            if self.stack[-1].frame is not frame:
                self._sync(frame)
                if self.stack[-1].frame is not frame:
                    return self.local_trace
            if event == "line":
                entry = self.stack[-1]
                raised, entry.raised = entry.raised, False
                unwinding, entry.unwinding = entry.unwinding, False
                if self._chain_reached():  # raised in a callee, caught by library code
                    self._resolve_chain()
                if entry.exc is not None and not self._alive(entry):
                    entry.exc = None  # dead: do not keep a caught exception and its frames alive
                if entry.pending:  # no longer handled: dead, so not held
                    entry.pending = [h for h in entry.pending if sys.getrefcount(h.exc) > EXC_REFS
                                     + (id(h.exc) in self.enc.table)]
                if entry.rows and not entry.handled:  # provisionally caught; a re-raise undoes it
                    self._mark(entry.rows, 1)
                    entry.handled = True
                if entry.flight is not None and not (
                        entry.exc is not None and self._in_cleanup(entry, frame.f_lineno, raised or unwinding)):
                    entry.flight = None
                entry.prev_line = frame.f_lineno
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
            self._arm()
        except RecursionError:
            pass

    def _arm(self):
        self.rearm = True
        sys.setprofile(self._profile)

    def _watch(self):
        """3.14 stops a call of the trace function whose C stack is used up, and the trace and profile
        hooks with it, on a small stack (Windows) before the recursion limit. From a deep stack on,
        the first call of a function turns tracing back on."""
        monitoring = sys.monitoring
        try:
            monitoring.use_tool_id(WATCH_TOOL, "stepscope")
        except ValueError:
            return
        self.watching = True
        self.watched_thread = threading.get_ident()  # the callback runs in every thread: only this is traced
        monitoring.register_callback(WATCH_TOOL, monitoring.events.PY_START, self._restart)
        monitoring.set_events(WATCH_TOOL, monitoring.events.PY_START)

    def _restart(self, code, offset):
        if threading.get_ident() != self.watched_thread:
            return
        if sys.gettrace() is None:
            sys.settrace(self.global_trace)
        elif len(self.stack) < REARM_DEPTH:
            self._unwatch()

    def _unwatch(self):
        self.watching = False
        sys.monitoring.set_events(WATCH_TOOL, 0)
        sys.monitoring.free_tool_id(WATCH_TOOL)

    def stop_tracing(self):
        """The program is over: no more steps, whatever runs next (atexit callbacks, cleanup)."""
        self.rearm = False
        sys.settrace(None)
        if self.watching:
            self._unwatch()

    def _profile(self, frame, event, arg):
        """3.11: count the builtin functions that run (c_levels). While armed: turn tracing back on."""
        if COUNT_C_CALLS and event == "c_call":
            self.c_levels += uncounted(arg)
        elif COUNT_C_CALLS and (event == "c_return" or event == "c_exception"):
            self.c_levels -= uncounted(arg)
        elif self.rearm:
            if sys.gettrace() is None:
                sys.settrace(self.global_trace)
            elif len(self.stack) < REARM_DEPTH:
                self.rearm = False
                sys.setprofile(self._profile if COUNT_C_CALLS else None)

    def _sync(self, frame):
        """Drop entries of frames that exited while tracing was off (overflow recovery)."""
        if any(e.frame is frame for e in self.stack):
            while self.stack[-1].frame is not frame:
                stale = self.stack.pop()
                self.store.end_call(stale.fid, self.n, None)

    def _on_call(self, frame):
        if self._chain_reached() and frame.f_back is self.stack[-1].frame:
            self._resolve_chain()  # the frame that the exceptions were heading to went on: they were caught
        if self.stack and self.stack[-1].flight is not None and sys.exc_info()[1] is None:
            self.stack[-1].flight = None  # called from the exit of a with that follows one that swallowed it
        self.next_fid += 1
        fid = self.next_fid
        parent = self.stack[-1].fid if self.stack else 0
        code = frame.f_code
        entry = Entry(frame, fid, self._file_id(code.co_filename), self.call_depth)
        if self.main is None:
            self.main = entry
        self.stack.append(entry)
        if WATCH_STACK and not self.watching and len(self.stack) >= REARM_DEPTH:
            self._watch()
        self.store.add_call(fid, parent, code.co_name, entry.file_id, code.co_firstlineno, self.n)
        self._record(EV_CALL)

    def _alive(self, entry):
        """Whether something other than the tracer still holds the exception of the frame. The encoder
        table may hold it as well (it once was in a variable), and on 3.11 and 3.12 the f_locals dict of
        the frame still holds the variables deleted since the last step until it is read again."""
        entry.variables().get("")
        return sys.getrefcount(entry.exc) > EXC_REFS + (id(entry.exc) in self.enc.table)

    def _in_cleanup(self, entry, line, after_raise):
        """Whether the line is in a finally block or is the exit of a with: the exception still passes through."""
        kinds = self.cleanup.get(entry.file_id)
        if kinds is None:
            kinds = self.cleanup[entry.file_id] = cleanup_lines(self.sources.get(entry.file_id, ""))
        kind = kinds.get(line)
        if kind == COMPREHENSION:  # each level of nested comprehensions runs the line: one after the other
            entry.unwinding = after_raise
            return after_raise
        if isinstance(kind, tuple):
            return kind[0] <= entry.prev_line <= kind[1]
        if isinstance(kind, ast.expr):  # the header of an except clause: the exception goes on if it does not match
            return handler_matches(entry.exc, kind, entry.frame) is False
        return kind is True

    def _on_return(self, frame, arg):
        entry = self.stack[-1]
        if entry.flight is not None and self._returns_normally(frame):  # a return in a finally: it was swallowed
            entry.flight = None
        if type(arg) is CellType and not frame.f_code.co_flags & inspect.CO_OPTIMIZED:
            arg = None  # the cell `__class__` of its methods is not a value: the body ends as any class body
        ret, text = (NO_RET, None) if entry.ends_loop else (arg, brief(arg))
        if entry.rows and not self._returns_normally(frame):
            # A finally or with block ran and an exception leaves the frame: no return value. Which of
            # the exceptions raised here it is, is known when it arrives somewhere (_on_exception): one
            # that is still alive may have been handled, and the last one raised may have been replaced.
            # What reached this frame without an exception event (a contextmanager that lets the exception
            # through) continues here when it is the same exception; the rest was caught.
            # What is still heading to a frame below (this one is a callback) stays.
            entry.rows = entry.rows + self._resolve_chain(entry.exc)
            # raised again in an except clause (no event, in most versions): it is on its way out
            if entry.flight is None and entry.exc is not None and self._alive(entry):
                entry.flight = exception_text(entry.exc)
            leaving = [(entry.rows, entry.exc, entry.handled)] + [(h.rows, h.exc, h.handled) for h in entry.pending]
            for rows, exc, handled in leaving:
                if handled:
                    self._mark(rows, 0)
            depth = len(self.stack) - 1
            self._drop_dead_chain()
            self.chain += [(rows, exc, depth) for rows, exc, _ in leaving]
            self.chain_top = max(self.chain_top, depth)
            ret, text = NO_RET, None
        elif entry.rows or self._chain_reached():
            held = [r for h in entry.pending for r in h.rows]
            self._mark(entry.rows + held, 1)  # a normal return: everything was caught
            if self._chain_reached():
                self._resolve_chain()
        entry.rows = []
        entry.exc = None
        entry.pending = []
        self.store.end_call(entry.fid, self.n, text)
        if frame.f_code.co_flags & inspect.CO_GENERATOR and not entry.raised and frame.f_lasti >= 0 \
                and frame.f_code.co_code[frame.f_lasti] not in RETURN_OPS:
            self.enc.suspending = frame
            self.enc.yielding = True  # this return step is a yield (or the suspension of a yield from)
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
        if ends_iteration(t, tb, entry.frame):
            return
        if ends_loop(t, tb, entry.frame):
            entry.ends_loop = True
            return
        if t is RecursionError:
            scrub_limit_error(tb)
        if entry.rows and entry.exc is exc and (id(tb) == entry.tb or self._came_back(entry.frame, tb, entry.tb)):
            # Raised again (bare raise, end of a finally, a helper that re-raises): it is not caught after all.
            if entry.handled:
                self._mark(entry.rows, 0)
                entry.handled = False
        else:
            if entry.rows:
                if entry.exc is not None and EXC_CONTEXT.__get__(exc) is entry.exc:
                    entry.pending.append(Held(entry.rows, entry.exc, entry.handled))  # still being handled
                else:  # replaced by another exception: the old one was caught
                    self._mark(entry.rows, 1)
            absorbed = []
            if self._chain_reached():  # what left the callee: this exception propagated, the rest did not
                absorbed = self._resolve_chain(exc)
            message = self._message(exc)
            if not absorbed and self._delegated(exc, tb):
                entry.rows = []  # the frame that holds it takes it back in its own event
            else:
                # absorbed[0] is the row written where this exception was raised, whatever happened in between.
                row = self.store.add_exception(self.n, viewers.name_of(t), message,
                                               lambda: traceback_text(tb, t, message),
                                               absorbed[0] if absorbed else None,
                                               (frame_lines(tb), tail_line(t, message)))
                entry.rows = absorbed + [row]
            entry.exc = exc
            entry.handled = False
        entry.raised = True
        entry.tb = id(tb)
        entry.flight = exception_text(exc)
        self._record(EV_EXCEPTION)

    def _came_back(self, frame, tb, last_tb):
        """The exception comes back to `frame` from a call that raised it again with a bare `raise`
        (a helper, an __exit__): no frame of the call had an event, `frame` is not raising, and the
        traceback still ends with last_tb, the one of the event before. An explicit `raise e` has an
        event of its own, or is raised in `frame`."""
        if tb is None or self._chain_reached() or frame.f_lasti < 0:
            return False
        op = frame.f_code.co_code[frame.f_lasti]
        if op in RAISE_OPS or op in SUSPEND_OPS:  # raised here, or thrown into a generator
            return False
        tb = tb.tb_next
        while tb is not None:
            if id(tb) == last_tb:
                return True
            tb = tb.tb_next
        return False

    def _delegated(self, exc, tb):
        """The exception that arrives in the running frame is one that a frame below holds, raised
        again by a bare `raise` further up: no row of its own."""
        frame = self.stack[-1].frame
        return tb is not None and tb.tb_next is not None and any(
            e.rows and e.exc is exc and self._came_back(frame, tb, e.tb) for e in self.stack[:-1])

    def _mark(self, row_ids, caught):
        self.store.set_caught(row_ids, caught)

    def _chain_reached(self):
        """Whether the frame that is running is one that exceptions of the chain were heading to.

        A callback that the unwinding library frames run is above it: those exceptions are still
        on their way.
        """
        return bool(self.chain) and self.chain_top >= len(self.stack)

    def _drop_dead_chain(self):
        """Mark caught what only the chain still holds: a swallowed exception cannot propagate any more,
        and keeping it would keep its traceback and frames alive (a library call can swallow thousands)."""
        alive = []
        for item in self.chain:
            if item[1] is not None and sys.getrefcount(item[1]) > EXC_REFS + (id(item[1]) in self.enc.table):
                alive.append(item)
            else:
                self._mark(item[0], 1)
        self.chain = alive
        self.chain_top = max((item[2] for item in alive), default=0)

    def _resolve_chain(self, propagating=None):
        """Mark the reached part of the chain caught, except the latest raise of the propagating exception:
        its rows are returned. An earlier raise of the same instance was handled (and raised again).
        """
        kept, remaining = [], []
        for item in self.chain:
            rows, exc, depth = item
            if depth < len(self.stack):
                remaining.append(item)
            elif exc is not None and not kept and (exc is propagating or self._leftover_of(exc, propagating)):
                kept = rows
            else:
                self._mark(rows, 1)
        self.chain = remaining
        self.chain_top = max((item[2] for item in remaining), default=0)
        return kept

    def _leftover_of(self, pending, exc):
        """Whether exc is what `except*` left of the group pending: a new group of the same child objects
        (only the unhandled ones), whose traceback continues the one of pending."""
        a, b = self._group(pending), self._group(exc) if exc is not None else None
        if a is None or b is None or not b[1]:
            return False
        tb = EXC_TRACEBACK.__get__(pending)
        ids = {id(c) for c in a[1]}
        if tb is None or not all(id(c) in ids for c in b[1]):
            return False
        t = EXC_TRACEBACK.__get__(exc)
        while t is not None and t is not tb:
            t = t.tb_next
        return t is tb

    def _message(self, exc):
        """str(exc) without user code: the builtin __str__ only when the arguments are plain values."""
        try:
            group = self._group(exc)
            if group is not None:
                n = len(group[1])
                return "%s (%d sub-exception%s)" % (group[0], n, "" if n == 1 else "s")
            args = viewers.EXC_ARGS.__get__(exc)
            budget = [100]
            if all(plain(a, budget) for a in args):
                for c in viewers.MRO_OF.__get__(type(exc)):
                    f = viewers.CLASS_DICT.__get__(c).get("__str__")
                    if f is not None and not self.enc.is_user_type(c):
                        if viewers.library_method(f):
                            if issubclass(type(exc), OSError):  # its __str__ also formats filename and filename2
                                return self._oserror_text(exc, f)
                            return f(exc)
                        break
            return ", ".join(viewers.arg_repr(a) for a in args)
        except Exception:
            return ""

    def _oserror_text(self, exc, builtin_str):
        """str(exc) of an OSError: the built-in one when its errno, strerror, filenames and winerror
        are plain values (its str formats all of them), else the same text with the type of each other one."""
        errno, strerror, filename, filename2, *winerror = fields = [
            OSERROR_FIELDS[n].__get__(exc) for n in OSERROR_FIELDS]
        if all(plain(f, [20]) for f in fields):
            return builtin_str(exc)
        name = viewers.name_of

        def show(v, text):
            return ("%s" if text else "%r") % (v,) if plain(v, [20]) else "<%s>" % name(type(v))

        label, code = ("WinError", winerror[0]) if winerror and winerror[0] is not None else ("Errno", errno)
        head = "[%s %s] %s" % (label, show(code, True), show(strerror, True))
        if filename is None:
            return head
        text = head + ": " + show(filename, False)
        return text + " -> " + show(filename2, False) if filename2 is not None else text

    def _group(self, exc):
        """(message, sub-exceptions) of an exception group from its built-in fields, or None."""
        if GROUP is None or not issubclass(type(exc), GROUP):
            return None
        message, children = GROUP_MESSAGE.__get__(exc), GROUP_CHILDREN.__get__(exc)
        if type(message) is str and type(children) is tuple:
            return message, children
        return None

    def _children_text(self, exc, depth=0, budget=None):
        """The sub-exceptions of an exception group, each with its own traceback, as CPython's indented
        blocks. Bounded in depth, per group and in all; what is left out is counted."""
        group = self._group(exc)
        if group is None:
            return ""
        budget = [GROUP_BUDGET] if budget is None else budget
        children = [c for c in group[1] if issubclass(type(c), BaseException)]
        out, shown = [], 0
        for child in children[:GROUP_SHOWN]:
            if depth >= GROUP_DEPTH or budget[0] <= 0:
                break
            budget[0] -= 1
            shown += 1
            etb = EXC_TRACEBACK.__get__(child)
            if etb is not None:
                scrub_own_frames(etb, self.is_user_file)
            body = traceback_text(etb, type(child), self._message(child), source=True)
            body += self._children_text(child, depth + 1, budget)
            out.append("  +---------------- %d ----------------\n" % shown)
            out.extend("  | %s\n" % line for line in body.splitlines())
        left = len(children) - shown
        if left:
            out.append("  | and %d more sub-exception%s not shown\n" % (left, "" if left == 1 else "s"))
        return "".join(out)

    # ---- steps ----------------------------------------------------------

    def _record(self, event, ret=NO_RET):
        idx = self.n
        stack = self.stack
        # f_lineno is 0 at the call event of module code on newer Pythons
        frames = []
        flights = {}  # fid -> the exception in flight in the frame
        shown = set()  # globals of the module frames and scopes in the list
        for e in stack:
            frame = e.frame
            if e.flight is not None:
                flights[e.fid] = e.flight
            if e.module:
                shown.add(id(frame.f_globals))
            elif id(frame.f_globals) not in shown:  # a function of another module: its globals come first
                shown.add(id(frame.f_globals))
                frames.append(self._scope(frame, e.file_id))
            variables, comp = e.scopes()
            frames.append((e.fid, e.name, e.file_id, frame.f_lineno or frame.f_code.co_firstlineno,
                           variables, e.module, comp, frame.f_code))
        keyframe = idx % KEYFRAME_EVERY == 0
        data = self.enc.snapshot(frames, ret, keyframe, flights)
        top = stack[-1]
        self.store.add_step(idx, event, top.file_id, frames[-1][3], len(stack), top.fid,
                            int(keyframe), zlib.compress(data.encode("ascii"), 1))
        self.n = idx + 1
        if len(self.store.steps) >= COMMIT_STEPS:
            self.commit()
        if self.limit and self.n >= self.limit:
            self._pause()

    def _scope(self, frame, file_id):
        """The globals of the module of a function, shown as a frame of that module."""
        g = frame.f_globals
        known = self.scopes.get(id(g))
        if known is None:
            self.next_fid += 1  # an id like the ones of calls, for a frame that is not a call
            name = dict.get(g, "__name__")
            known = self.scopes[id(g)] = (self.next_fid, name if type(name) is str else "<module>", g)
        return (known[0], known[1], file_id, frame.f_code.co_firstlineno, g, True, None)

    def output(self, stream, text):
        self.store.add_output(max(self.n - 1, 0), stream, text)

    def commit(self):
        with self.store.lock:
            try:
                self.store.commit()
            except sqlite3.Error as e:
                self.storage_failed(e)
            self.chan.send({"t": "progress", "steps": self.store.committed})

    def _commit_every(self):
        """Commit pending rows every 100 ms, also while the program is blocked in a library call."""
        while not self._stop.wait(COMMIT_SECONDS):
            try:
                # the check and the commit are one: a pause that committed first leaves nothing to send
                with self.store.lock:
                    if self.store.dirty():
                        self.commit()
            except Exception:
                self.fail()

    def _pause(self):
        """Step limit reached: wait for continue or stop (TDD 4.8)."""
        self.commit()
        self.chan.send({"t": "limit_reached", "steps": self.n})
        msg = self.chan.wait_continue()
        if msg is None:
            self.finish("limit")
            os._exit(0)
        self.limit = int(msg.get("limit") or 0)

    # ---- end of run -----------------------------------------------------

    def storage_failed(self, error):
        """A commit failed (disk full, I/O error): report the steps that are stored and exit."""
        sys.settrace(None)
        steps = self.store.committed
        self.chan.send({"t": "storage_error", "steps": steps, "message": str(error)})
        self.chan.send({"t": "done", "status": "error", "steps": steps})
        os._exit(1)

    def fail(self):
        """Internal error: diagnostic on the real stderr, done with status error, exit 1."""
        sys.settrace(None)
        print_diagnostic()
        try:
            self.finish("error")
        except Exception:
            print_diagnostic()
            try:
                self.chan.send({"t": "done", "status": "error", "steps": self.n})
            except Exception:
                pass
        finally:
            os._exit(1)

    def finish_uncaught(self, exc):
        """The program ended with an exception: final step, traceback on stderr."""
        self.limit = 0  # the program is over: no pause (a KeyboardInterrupt at a pause ends up here)
        tb = EXC_TRACEBACK.__get__(exc)  # not exc.__traceback__: a program property would run
        tb = tb.tb_next or tb  # skip the exec frame
        scrub_own_frames(tb, self.is_user_file)
        try:
            text = self._uncaught_text(exc, tb)
        except Exception:
            text = traceback_text(tb, type(exc), self._message(exc))
        self.stack = []
        # What the frames raised and handled on the way is caught; the rows kept are this exception's.
        raised = self._resolve_chain(exc)
        self.stack = [self.main]
        self.main.flight = exception_text(exc)
        self._record(EV_UNCAUGHT)
        self.store.add_exception(self.n - 1, viewers.name_of(type(exc)), self._message(exc), lambda: text,
                                 raised[0] if raised else None)
        self.output(2, text)  # not sys.stderr: the program may have replaced it
        self.finish("exception")

    def _uncaught_text(self, exc, tb):
        """What CPython prints for an uncaught exception, with its causes and contexts.

        Built from the built-in metadata only, so no property, __str__ or other hook of the program runs.
        """
        chain = []  # (exception, traceback, why the older one is shown) from the last exception back
        seen, e = {id(exc)}, exc
        while True:
            etb = tb if e is exc else EXC_TRACEBACK.__get__(e)
            if e is not exc and etb is not None:
                scrub_own_frames(etb, self.is_user_file)
            cause, context = EXC_CAUSE.__get__(e), EXC_CONTEXT.__get__(e)
            if cause is not None:
                why, older = DIRECT_CAUSE, cause
            elif context is not None and not EXC_SUPPRESS.__get__(e):
                why, older = DURING_HANDLING, context
            else:
                why, older = None, None
            chain.append((e, etb, why))
            if older is None or id(older) in seen:
                break
            seen.add(id(older))
            e = older
        parts = []
        for i, (e, etb, why) in enumerate(reversed(chain)):
            if i:
                parts.append(why)
            message, extra = self._message(e), ""
            shown = syntax_error_parts(e)
            if shown is not None:
                extra, message = shown
            parts.append(traceback_text(etb, type(e), message, source=True, extra=extra))
            parts.append(self._children_text(e))
        return "".join(parts)

    def finish_exit(self, exc):
        """SystemExit: like CPython, a non-integer code is written to stderr; not an error."""
        code = EXIT_CODE.__get__(exc)
        if code is None:
            code = 0
        elif issubclass(type(code), int):
            code = int.__int__(code)
        else:
            self.output(2, (code if type(code) is str else viewers.arg_repr(code)) + "\n")
            code = 1
        self.stack = []
        self._resolve_chain()
        self.finish("ok", exit_code=code)

    def run_shutdown_work(self):
        """What the interpreter does when the main module is over: threading's shutdown, then atexit.

        Done before `done`, while the program's modules and the capture are still in place.
        """
        threading._shutdown()  # the hooks of concurrent.futures, then the joins: as the interpreter does
        atexit._run_exitfuncs()

    def finish(self, status, **extra):
        if status in ("ok", "exception"):
            try:
                self.run_shutdown_work()
            except Exception:
                print_diagnostic()
        for stream in (sys.stdout, sys.stderr):  # what the program installed (a TextIOWrapper): as CPython at exit
            try:
                stream.flush()
            except Exception:
                pass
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


GLOBAL_TRACE_CODE = Tracer.global_trace.__code__
