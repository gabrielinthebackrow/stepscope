"""Independent reference of what CPython holds at every step of a program (TDD section 8, oracle test).

Run as a script by tests/test_oracle.py, with the interpreter under test:
    python oracle.py <program.py>      # JSON on stdout: {"status", "steps": [...]}

sys.settrace on the program's own code only. At every call, line, return and exception event it records
the call stack (own frames only, outermost first), the variables of each frame (module frame: f_globals
merged with the fast locals, so an inlined comprehension variable shows next to the globals), the object
graph reachable from them, the return value and the stdout so far. It does not import the tracer.

It reports what Python holds and applies no rule of Stepscope: every name of a frame (dunders, imported
modules, the `.0` of a genexpr), every entry of a class namespace, the state the generator object reports,
the locals of a generator, the implicit `__class__` cell, the exception instances of the program with args,
__cause__ and __context__. Where Stepscope shows less or differently by design, oracle/allowed.py says so.

A step is {event, line, stack:[{name, vars}], heap, ret, exc, stdout}. A value is {"p": repr} or {"r": id};
ids are numbered in first-reach order (breadth first, from the outermost frame, variables in order).
heap[id] = {type, items | entries | attrs, extra}. A variable of an inlined comprehension (PEP 709) is
the key "comp:<name>" (what the compiler scopes to the comprehension, see Oracle.comprehension_names).
"""
import ast
import builtins
import collections
import dis
import inspect
import io
import json
import os
import re
import sys
import types

PRIM = (type(None), bool, int, float, str)
GEN_STATES = {"GEN_CREATED": "created", "GEN_RUNNING": "running",
              "GEN_SUSPENDED": "suspended", "GEN_CLOSED": "finished"}
ADDR = re.compile(r" at 0x[0-9a-fA-F]+")
MAX_STEPS = 100000
COMP_PREFIX = "comp:"
# CPython 3.12.0 to 3.12.9 write the f_locals dict of a module or class body back to the fast locals after a trace
# call: reading f_locals there while an inlined comprehension runs overwrites its variable with None
# (docs/known-issues.md). The oracle must not change the program, so on these builds it does not read it there and
# cannot tell the value.
WRITE_BACK_BUG = (3, 12) <= sys.version_info[:3] < (3, 12, 10)
UNREADABLE = "<not readable: f_locals write-back bug>"


class Limit(BaseException):
    pass


class Walk:
    """One snapshot: numbers objects in first-reach order and describes each once."""

    def __init__(self):
        self.ids = {}
        self.heap = {}
        self.todo = collections.deque()
        self.keep = []  # keeps every object alive while ids are id()s

    def val(self, o):
        if type(o) in PRIM:
            return {"p": repr(o)}
        n = self.ids.get(id(o))
        if n is None:
            n = self.ids[id(o)] = len(self.ids) + 1
            self.keep.append(o)
            self.todo.append((n, o))
        return {"r": n}

    def drain(self):
        while self.todo:
            n, o = self.todo.popleft()
            self.heap[n] = self.describe(o)

    def is_user(self, t):
        return t.__module__ == "__main__"

    def attrs(self, o, t):
        out = {}
        for c in reversed(t.__mro__):
            for name, d in list(vars(c).items()):
                if type(d) is types.MemberDescriptorType and self.is_user(c):
                    try:
                        out[name] = self.val(d.__get__(o))
                    except AttributeError:
                        pass
        try:
            d = object.__getattribute__(o, "__dict__")
        except AttributeError:
            d = {}
        for k, v in list(d.items()):
            if type(k) is str:
                out[k] = self.val(v)
        if isinstance(o, BaseException):
            out["args"] = self.val(BaseException.args.__get__(o))
            for name in ("__cause__", "__context__"):
                link = getattr(BaseException, name).__get__(o)
                if link is not None:
                    out[name] = self.val(link)
        return out

    def describe(self, o):
        t = type(o)
        if isinstance(o, (list, tuple, set, frozenset, dict, collections.deque)):
            base = next(b for b in (list, tuple, set, frozenset, dict, collections.deque) if isinstance(o, b))
            kind = "list" if base is collections.deque else base.__name__
            if base is dict:
                items = collections.OrderedDict.items(o) if isinstance(o, collections.OrderedDict) else dict.items(o)
                d = {"type": "dict", "entries": [[self.val(k), self.val(v)] for k, v in list(items)]}
            else:
                d = {"type": kind, "items": [self.val(x) for x in list(base.__iter__(o))]}
            if t is not base or base is collections.deque:
                d["extra"] = {"cls": t.__name__}
                a = self.attrs(o, t)
                if a:
                    d["attrs"] = a
            return d
        if t is types.FunctionType:
            return self.function(o)
        if t is types.GeneratorType:
            state = GEN_STATES[inspect.getgeneratorstate(o)]
            held = {k: self.val(v) for k, v in list(o.gi_frame.f_locals.items())} if o.gi_frame is not None else {}
            return {"type": "generator", "extra": {"name": o.__name__, "state": state, "locals": held}}
        if t is types.CellType:
            try:
                return {"type": "cell", "attrs": {"value": self.val(o.cell_contents)}}
            except ValueError:  # empty cell
                return {"type": "cell", "attrs": {}}
        if isinstance(o, type):
            bases = [b.__name__ for b in o.__bases__ if b is not object]
            return {"type": "class", "extra": {"name": o.__name__, "bases": bases},
                    "attrs": {k: self.val(v) for k, v in list(vars(o).items()) if self.is_user(o)}}
        if self.is_user(t):
            return {"type": "instance", "extra": {"cls": t.__name__}, "attrs": self.attrs(o, t)}
        if t is types.MethodType:
            r = "<bound method %s>" % getattr(o.__func__, "__qualname__", "?")
        elif t is types.ModuleType:
            r = "<module %s>" % o.__name__
        else:
            try:
                r = ADDR.sub("", repr(o))
            except Exception:
                r = "<unprintable>"
        name = t.__name__ if t.__module__ == "builtins" else "%s.%s" % (t.__module__, t.__qualname__)
        return {"type": "other", "extra": {"type": name, "repr": r}}

    def function(self, f):
        co = f.__code__
        n = co.co_argcount + co.co_kwonlyargcount
        params = list(co.co_varnames[:n])
        if co.co_flags & inspect.CO_VARARGS:
            params.insert(co.co_argcount, "*" + co.co_varnames[n])
            n += 1
        if co.co_flags & inspect.CO_VARKEYWORDS:
            params.append("**" + co.co_varnames[n])
        defaults = {}
        pos = co.co_varnames[:co.co_argcount]
        for name, v in zip(pos[len(pos) - len(f.__defaults__ or ()):], f.__defaults__ or ()):
            defaults[name] = self.val(v)
        for name, v in (f.__kwdefaults__ or {}).items():
            defaults[name] = self.val(v)
        cells = {name: self.val(cell) for name, cell in zip(co.co_freevars, f.__closure__ or ())}
        return {"type": "function", "extra": {"name": f.__name__, "params": params,
                                              "defaults": defaults, "cells": cells}}


class Comprehensions:
    """The inlined comprehensions (PEP 709, Python 3.12+) of the program: the names each one binds, and where
    in a code object it runs. Before 3.12 a comprehension is a frame of its own and needs none of this.

    The names are the Name targets of its `for` clauses (ast). It runs from the first instruction that has the
    span of the whole comprehension (the save of the names, after the first iterable is evaluated) to the last
    instruction that lies inside that span (dis positions), and in the instructions of its cleanup.
    """

    def __init__(self, tree):
        self.nodes = []
        for n in ast.walk(tree):
            if isinstance(n, (ast.ListComp, ast.SetComp, ast.DictComp)):
                names = {t.id for g in n.generators for t in ast.walk(g.target) if isinstance(t, ast.Name)}
                self.nodes.append(((n.lineno, n.end_lineno, n.col_offset, n.end_col_offset), names))
        self.regions = {}  # code object -> [(first offset, last offset, names)]

    def running(self, code, lasti):
        """The names bound by the comprehensions that are running at instruction lasti of code."""
        if code not in self.regions:
            self.regions[code] = self.find(code)
        return {n for first, last, names in self.regions[code] if first <= lasti <= last for n in names}

    def find(self, code):
        ins = list(dis.get_instructions(code))
        found = []
        for span, names in self.nodes:
            whole = [k for k, i in enumerate(ins) if tuple(i.positions) == span]
            if whole:
                end = whole[0]
                while end + 1 < len(ins) and self.inside(ins[end + 1].positions, span):
                    end += 1
                found.append((ins[whole[0]].offset, ins[end].offset, names))
                # The cleanup after an exception also runs inside the comprehension's span: the names are not given
                # back yet there.
                found += [(ins[k].offset, ins[k].offset, names) for k in whole if k > end]
        return found

    @staticmethod
    def inside(pos, span):
        if pos.lineno is None:
            return True
        return (pos.lineno, pos.col_offset) >= (span[0], span[2]) \
            and (pos.end_lineno, pos.end_col_offset) <= (span[1], span[3])


class Oracle:
    def __init__(self, path, max_steps):
        self.path = path
        self.max_steps = max_steps
        self.steps = []
        self.namespaces = {}  # id of a module or class body frame -> its namespace, seen at the call event
        self.comps = None
        self.unwinding = {}  # id of a frame -> line of its last exception event
        self.last_exc = {}  # id of a frame -> the exception of its last exception event
        self.left = None  # (step, id of the frame) of a return event that no other event has followed yet
        self.out = io.StringIO()

    def own_stack(self, frame):
        frames = []
        while frame is not None:
            if frame.f_code.co_filename == self.path:
                frames.append(frame)
            frame = frame.f_back
        return frames[::-1]

    def frame_vars(self, frame):
        """Every name the frame holds. During an inlined comprehension (3.12+) its variables come last, under
        "comp:<name>": the frame's slot of that name is the comprehension's, and the frame's own value of the
        name is not readable from Python (the interpreter keeps it on its value stack)."""
        code = frame.f_code
        optimized = code.co_flags & inspect.CO_OPTIMIZED
        if optimized:
            held = dict(frame.f_locals)
        else:
            # A module or class body: the namespace dict, which f_locals no longer is while an inlined
            # comprehension runs (3.13: the proxy shows the fast locals only).
            held = dict(self.namespaces[id(frame)])
        comp = {}
        running = self.comps.running(code, frame.f_lasti) if self.comps is not None else ()
        if running and WRITE_BACK_BUG and not optimized:
            comp = {COMP_PREFIX + name: UNREADABLE for name in sorted(running)}
        elif running:
            current = frame.f_locals
            for name in current:
                if name in running:
                    comp[COMP_PREFIX + name] = current[name]
                    if optimized or type(current) is dict:  # not a separate slot
                        held.pop(name, None)
        return {**held, **comp}

    def record(self, event, frames, line, ret=None, has_ret=False, exc=None):
        if len(self.steps) >= self.max_steps:
            raise Limit()
        w = Walk()
        stack = [{"name": f.f_code.co_name, "vars": {k: w.val(v) for k, v in self.frame_vars(f).items()}}
                 for f in frames]
        r = w.val(ret) if has_ret else None
        w.drain()
        self.steps.append({"event": event, "line": line, "stack": stack, "heap": w.heap, "ret": r,
                           "exc": exc, "stdout": self.out.getvalue()})

    def trace(self, frame, event, arg):
        if frame.f_code.co_filename != self.path:
            return None
        if not frame.f_code.co_flags & inspect.CO_OPTIMIZED:
            self.namespaces[id(frame)] = frame.f_locals
        self.last_exc.pop(id(frame), None)
        self.event(frame, event, arg)
        return self.local

    def local(self, frame, event, arg):
        self.event(frame, event, arg)
        return self.local

    def event(self, frame, event, arg):
        if event == "opcode":
            return
        exc = None
        code = frame.f_code
        line = frame.f_lineno or code.co_firstlineno
        # A return event also reports a frame that an exception leaves: it has no return value. It follows the
        # exception event of the frame (3.9 runs the cleanup of `except ... as e` on the line of the raise first),
        # or, after a finally block, it is known by the exception event of the caller that follows (unleave).
        raised = self.unwinding.get(id(frame))
        unwinding = raised is not None
        if event != "line" or line != raised:
            self.unwinding.pop(id(frame), None)
        if event == "exception":
            exc = "%s: %s" % (arg[0].__name__, arg[1])
            self.unwinding[id(frame)] = line
            self.unleave(arg[1])
            self.last_exc[id(frame)] = arg[1]
        else:
            self.left = None
        self.record(event, self.own_stack(frame), line, arg, event == "return" and not unwinding, exc)
        if event == "return":
            self.left = (len(self.steps) - 1, id(frame))

    def unleave(self, exc):
        """The return event just before has no return value if the frame saw the same exception last."""
        if self.left is not None and self.last_exc.pop(self.left[1], None) is exc:
            self.steps[self.left[0]]["ret"] = None
        self.left = None

    def run(self, src):
        g = {"__name__": "__main__", "__file__": self.path, "__builtins__": builtins}
        real_out = sys.stdout
        sys.stdout = self.out
        status = "ok"
        sys.settrace(self.trace)
        try:
            exec(compile(src, self.path, "exec"), g)
        except Limit:
            status = "limit"
        except SystemExit:
            status = "exit"
        except BaseException as e:
            sys.settrace(None)
            status = "exception"
            tb = e.__traceback__
            while tb.tb_frame.f_code.co_filename != self.path:  # skip this script's own frame
                tb = tb.tb_next
            # the exception left the module: the module frame, at the line that raised or called
            self.record("uncaught", [tb.tb_frame], tb.tb_lineno, exc="%s: %s" % (type(e).__name__, e))
        finally:
            sys.settrace(None)
            sys.stdout = real_out
        return status


def main():
    path = os.path.abspath(sys.argv[1])
    with open(path, encoding="utf-8") as f:
        src = f.read()
    sys.path.insert(0, os.path.dirname(path))
    sys.setrecursionlimit(3000)
    o = Oracle(path, MAX_STEPS)
    if sys.version_info >= (3, 12):
        o.comps = Comprehensions(ast.parse(src))
    status = o.run(src)
    json.dump({"status": status, "steps": o.steps}, sys.stdout)


if __name__ == "__main__":
    main()
