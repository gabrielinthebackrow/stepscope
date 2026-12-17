"""Independent reference of what CPython holds at every step of a program (TDD section 8, oracle test).

Run as a script by tests/test_oracle.py, with the interpreter under test:
    python oracle.py <program.py>      # JSON on stdout: {"status", "steps": [...]}

sys.settrace on the program's own code only. At every call, line, return and exception event it records
the call stack (own frames only, outermost first), the variables of each frame (module frame: f_globals
merged with the fast locals, so an inlined comprehension variable shows next to the globals), the object
graph reachable from them, the return value and the stdout so far. It does not import the tracer.

A step is {event, line, stack:[{name, vars}], heap, ret, exc, stdout}. A value is {"p": repr} or {"r": id};
ids are numbered in first-reach order (breadth first, from the outermost frame, variables in order).
heap[id] = {type, items | entries | attrs, extra}.
"""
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
GEN_FLAGS = inspect.CO_GENERATOR | inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR


def dunder(name):
    return name.startswith("__") and name.endswith("__")


class Limit(BaseException):
    pass


class Walk:
    """One snapshot: numbers objects in first-reach order and describes each once."""

    def __init__(self, main_file, yielding=None):
        self.main_file = main_file
        self.yielding = yielding  # the frame that is at a yield: its generator is suspended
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
                if type(d) is types.MemberDescriptorType and not dunder(name):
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
            # Before 3.13 and on 3.14 the generator still counts as running at its yield event.
            state = "suspended" if o.gi_frame is not None and o.gi_frame is self.yielding \
                else GEN_STATES[inspect.getgeneratorstate(o)]
            return {"type": "generator", "extra": {"name": o.__name__, "state": state}}
        if isinstance(o, type):
            bases = [b.__name__ for b in o.__bases__ if b is not object]
            return {"type": "class", "extra": {"name": o.__name__, "bases": bases},
                    "attrs": {k: self.val(v) for k, v in list(vars(o).items())
                              if self.is_user(o) and not dunder(k) and type(v) is not types.MemberDescriptorType}}
        if self.is_user(t) and not isinstance(o, BaseException):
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
        cells = {}
        for name, cell in zip(co.co_freevars, f.__closure__ or ()):
            try:
                cells[name] = self.val(cell.cell_contents)
            except ValueError:  # empty cell
                pass
        return {"type": "function", "extra": {"name": f.__name__, "params": params,
                                              "defaults": defaults, "cells": cells}}


def hidden_global(v, path):
    """Imported library objects of the module frame (as the other two sources, they are not shown)."""
    if isinstance(v, (types.ModuleType, types.BuiltinFunctionType)):
        return True
    if type(v) is types.FunctionType:
        return v.__code__.co_filename != path
    return isinstance(v, type) and v.__module__ != "__main__"


def frame_vars(frame, path):
    if frame.f_code.co_name == "<module>":
        d = dict(frame.f_globals)
        loc = frame.f_locals
        if loc is not frame.f_globals:  # 3.13: the proxy holds the fast locals of an inlined comprehension
            d.update(dict(loc))
        d = {k: v for k, v in d.items() if not hidden_global(v, path)}
    else:
        d = dict(frame.f_locals)
    return {k: v for k, v in d.items() if not dunder(k) and type(v) is not types.ModuleType}


class Oracle:
    def __init__(self, path, max_steps):
        self.path = path
        self.max_steps = max_steps
        self.steps = []
        self.unwinding = {}  # id of a frame -> line of its last exception event
        self.out = io.StringIO()

    def own_stack(self, frame):
        frames = []
        while frame is not None:
            if frame.f_code.co_filename == self.path:
                frames.append(frame)
            frame = frame.f_back
        return frames[::-1]

    def record(self, event, frames, line, ret=None, has_ret=False, exc=None, yielding=None):
        if len(self.steps) >= self.max_steps:
            raise Limit()
        w = Walk(self.path, yielding)
        stack = [{"name": f.f_code.co_name, "vars": {k: w.val(v) for k, v in frame_vars(f, self.path).items()}}
                 for f in frames]
        r = w.val(ret) if has_ret else None
        w.drain()
        self.steps.append({"event": event, "line": line, "stack": stack, "heap": w.heap, "ret": r,
                           "exc": exc, "stdout": self.out.getvalue()})

    def trace(self, frame, event, arg):
        if frame.f_code.co_filename != self.path:
            return None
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
        # exception event of the frame (3.9 runs the cleanup of `except ... as e` on the line of the raise first).
        raised = self.unwinding.get(id(frame))
        unwinding = raised is not None
        if event != "line" or line != raised:
            self.unwinding.pop(id(frame), None)
        if event == "exception":
            exc = "%s: %s" % (arg[0].__name__, arg[1])
            self.unwinding[id(frame)] = line
        # Before 3.13 and on 3.14 the generator still counts as running at its yield event.
        yielding = frame if event == "return" and not unwinding and code.co_flags & GEN_FLAGS \
            and "YIELD_VALUE" in dis.opname[code.co_code[frame.f_lasti]] else None
        self.record(event, self.own_stack(frame), line, arg, event == "return" and not unwinding, exc, yielding)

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
    status = o.run(src)
    json.dump({"status": status, "steps": o.steps}, sys.stdout)


if __name__ == "__main__":
    main()
