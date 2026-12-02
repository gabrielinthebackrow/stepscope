"""State model, object identity and delta encoding (TDD 4.4, 4.5, 4.7).

Encoding never runs user code: containers are read through the unbound methods of
their builtin base class, instances through __dict__ and slot descriptors, and user
class instances are never repr'd.
"""
import gc
import inspect
import json
import os
import sys
from collections import deque
from itertools import chain, islice
from operator import is_
from types import CodeType, FrameType, FunctionType, GeneratorType, MemberDescriptorType, ModuleType
from types import BuiltinFunctionType, MethodType

from . import viewers

NO_RET = object()
MAX_SAFE_INT = 2 ** 53
STR_LIMIT = 1000
# Contents (references included) of these exact types never change after creation.
IMMUTABLE = frozenset((tuple, str, bytes, frozenset, FunctionType, range, int, float))
BASES = {"list": list, "tuple": tuple, "set": set, "frozenset": frozenset,
         "deque": deque, "dict": dict}
GEN_STATES = {"GEN_CREATED": "created", "GEN_RUNNING": "running",
              "GEN_SUSPENDED": "suspended", "GEN_CLOSED": "finished"}
CLASS_DICT = type.__dict__["__dict__"]
UNSET = object()
SWEEP_ITEMS = 1000   # containers longer than this are not searched for garbage cycles
DROP_WORK = 300      # references looked at per step, for objects that just left the display
SWEEP_WORK = 3000    # same, per periodic check of the retained objects
SWEEP_CHUNK = 200    # retained objects checked per periodic check
SWEEP_RATE = 32      # periodic checks cost at most this many references per step on average
SWEEP_MIN_WAIT = 8   # steps between periodic checks, at least
YOUNG_STEPS = 16     # steps a newly retained object is looked at every step
YOUNG_MAX = 64
TRACER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + os.sep
CONTAINERS = (list, tuple, dict, set, frozenset, deque)
NOT_EXPANDED = (ModuleType, CodeType, BuiltinFunctionType)
QUALNAME = type.__dict__["__qualname__"]


def _refs(entry):
    return sys.getrefcount(entry[1])


# References to an object held by its (oid, obj) entry alone, measured the same way as in snapshot.
BASE_REFS = _refs((0, []))


def is_dunder(name):
    return name.startswith("__") and name.endswith("__")


def unexpected(o):
    return "<%s>" % type(o).__name__


class Encoder:
    def __init__(self, preview, heap_prims, show_stdlib, is_user_file):
        self.preview = preview
        self.heap_prims = heap_prims
        self.show_stdlib = show_stdlib
        self.is_user_file = is_user_file
        self.inline = frozenset((type(None), bool) if heap_prims else (type(None), bool, int, float, str))
        # allow_nan=False: a stray NaN raises and the object degrades to opaque.
        self.dumps = json.JSONEncoder(separators=(",", ":"), check_circular=False,
                                      allow_nan=False, default=unexpected).encode
        self.next_oid = 0
        self.table = {}        # id(obj) -> (oid, obj): every object that got an oid and is still alive
        self.shown = {}        # the entries displayed at the previous step
        self.retained = {}     # alive entries that are not displayed: keep their oid (TDD 4.5)
        self.sweep_wait = SWEEP_MIN_WAIT
        self.young = {}        # id -> age of the entries retained most recently
        self.sweep_queue = []  # ids of retained entries still to check in this round
        self.ours = {}         # type -> is it defined by the tracer
        self.cache = {}        # oid -> (json, child entries) for immutable objects
        self.mcache = {}       # oid -> (fingerprint, json, child entries) for lists, dicts, sets, instances
        self.last = {}         # oid -> json at the previous step
        self.last_frames = {}  # fid -> json at the previous step
        self.last_stack = []
        self.kinds = {}        # type -> kind
        self.slots = {}        # type -> [(name, member descriptor)]
        self.user_types = {}   # class -> bool
        self.builders = {
            "prim": self._prim_obj, "bytes": self._bytes, "range": self._range,
            "function": self._function, "generator": self._generator, "class": self._class,
            "instance": self._instance, "opaque": self._opaque,
            "ndarray": lambda o, t, k: viewers.ndarray(o),
            "dataframe": lambda o, t, k: viewers.dataframe(o),
            "series": lambda o, t, k: viewers.series(o),
        }
        for name in BASES:
            self.builders[name] = self._container

    # ---- user type test -------------------------------------------------

    def is_user_type(self, c):
        r = self.user_types.get(c)
        if r is None:
            module = getattr(c, "__module__", None)
            if module == "__main__":
                r = True
            else:
                path = getattr(sys.modules.get(module), "__file__", None) if isinstance(module, str) else None
                r = isinstance(path, str) and self.is_user_file(path)
            self.user_types[c] = r
        return r

    def _hidden(self, v):
        """Global-frame values hidden unless --show-stdlib: modules and non-user functions and classes."""
        t = type(v)
        if t is ModuleType or t is BuiltinFunctionType:
            return True
        if t is FunctionType:
            return not self.is_user_file(v.__code__.co_filename)
        if issubclass(t, type):
            return not self.is_user_type(v)
        return False

    # ---- values ---------------------------------------------------------

    def _prim(self, o, t):
        if t is str:
            return {"v": o} if len(o) <= STR_LIMIT else {"v": o[:STR_LIMIT], "len": len(o)}
        if t is int:
            if -MAX_SAFE_INT <= o <= MAX_SAFE_INT:
                return {"v": o}
            try:
                s = str(o)
            except ValueError:  # beyond the interpreter digit limit
                return {"v": "", "t": "int", "len": int(o.bit_length() * 0.30103) + 1}
            return {"v": s[:STR_LIMIT], "t": "int", "len": len(s)}
        if t is float and o - o != 0:  # nan or inf are not valid JSON numbers
            return {"f": repr(o)}
        return {"v": o}

    def _enter(self, o):
        i = id(o)
        e = self.new.get(i)
        if e is None:
            e = self.table.get(i)
            if e is None:
                self.next_oid += 1
                e = (self.next_oid, o)
                self.table[i] = e
            else:
                self.retained.pop(i, None)
            self.new[i] = e
            self.queue.append(e)
        return e

    def _revisit(self, e):
        i = id(e[1])
        if i not in self.new:
            self.retained.pop(i, None)
            self.new[i] = e
            self.queue.append(e)

    def value(self, o):
        t = type(o)
        if t in self.inline:
            return self._prim(o, t)
        e = self._enter(o)
        self.kids.append(e)
        return {"r": e[0]}

    # ---- heap objects ---------------------------------------------------

    def _kind(self, t):
        if t in (int, float, str):
            return "prim"
        if t is bytes:
            return "bytes"
        if t is range:
            return "range"
        if t is FunctionType:
            return "function"
        if t is GeneratorType:
            return "generator"
        for name, base in BASES.items():
            if issubclass(t, base):
                return name
        if issubclass(t, type):
            return "class"
        module = getattr(t, "__module__", None)
        if isinstance(module, str):
            if module == "numpy" and t.__name__ == "ndarray":
                return "ndarray"
            if (module == "pandas" or module.startswith("pandas.")) and t.__name__ in ("DataFrame", "Series"):
                return t.__name__.lower()
        return "instance" if self.is_user_type(t) else "opaque"

    def _fingerprint(self, o, t, kind):
        """(n, identities of what the encoding reads) for cheap change detection, or None."""
        n = self.preview
        if t is list:
            return list.__len__(o), tuple(list.__getitem__(o, slice(0, n)))
        if t is dict:
            return dict.__len__(o), tuple(chain.from_iterable(islice(dict.items(o), n)))
        if t is set or t is deque:
            return BASES[kind].__len__(o), tuple(islice(BASES[kind].__iter__(o), n))
        if kind == "instance":
            parts = [t]  # __class__ can be assigned
            for name, desc in self._slot_descriptors(t):
                parts.append(name)
                try:
                    parts.append(desc.__get__(o))
                except AttributeError:
                    parts.append(UNSET)
            d = viewers.instance_dict(o)
            if d:
                parts.extend(chain.from_iterable(list(d.items())))
            return 0, tuple(parts)
        return None

    def _encode(self, e):
        oid, o = e
        cached = self.cache.get(oid)
        if cached is not None:
            for child in cached[1]:
                self._revisit(child)
            return cached[0]
        t = type(o)
        self.kids = []
        fp = None
        try:
            kind = self.kinds.get(t) or self.kinds.setdefault(t, self._kind(t))
            fp = self._fingerprint(o, t, kind)
            if fp is not None:
                m = self.mcache.get(oid)
                if m is not None and m[0][0] == fp[0] and len(m[0][1]) == len(fp[1]) \
                        and all(map(is_, m[0][1], fp[1])):
                    for child in m[2]:
                        self._revisit(child)
                    return m[1]
            d = self.builders[kind](o, t, kind)
        except Exception:
            d = {"k": "opaque", "type": viewers.type_name(t)}
            fp = None
        s = self.dumps(d)
        if t in IMMUTABLE:
            self.cache[oid] = (s, self.kids)
        elif fp is not None:
            self.mcache[oid] = (fp, s, self.kids)
        return s

    def _prim_obj(self, o, t, kind):
        d = {"k": t.__name__}
        d.update(self._prim(o, t))
        return d

    def _bytes(self, o, t, kind):
        return viewers.bytes_view(o, self.preview)

    def _range(self, o, t, kind):
        return {"k": "range", "repr": repr(o)}

    def _function(self, o, t, kind):
        co = o.__code__
        n = co.co_argcount + co.co_kwonlyargcount
        params = list(co.co_varnames[:n])
        if co.co_flags & 4:  # *args
            params.insert(co.co_argcount, "*" + co.co_varnames[n])
            n += 1
        if co.co_flags & 8:  # **kwargs
            params.append("**" + co.co_varnames[n])
        return {"k": "function", "name": o.__name__, "qualname": o.__qualname__,
                "params": params, "line": co.co_firstlineno}

    def _generator(self, o, t, kind):
        return {"k": "generator", "name": o.__name__,
                "state": GEN_STATES[inspect.getgeneratorstate(o)]}

    def _container(self, o, t, kind):
        base = BASES[kind]
        n = self.preview
        if kind == "dict":
            entries = list(islice(base.items(o), n))
            d = {"k": "dict", "entries": [[self.value(k), self.value(v)] for k, v in entries],
                 "len": base.__len__(o)}
        else:
            if kind in ("list", "tuple"):
                items = base.__getitem__(o, slice(0, n))
            else:
                items = list(islice(base.__iter__(o), n))
            d = {"k": "list" if kind == "deque" else kind,
                 "items": [self.value(x) for x in items], "len": base.__len__(o)}
        if t is not base or kind == "deque":  # keep the class name and any extra attributes
            d["cls"] = t.__name__
            attrs = self._attrs(o, t)
            if attrs:
                d["attrs"] = attrs
        return d

    def _slot_descriptors(self, t):
        r = self.slots.get(t)
        if r is None:
            r = []
            for c in reversed(t.__mro__):
                for name, desc in list(c.__dict__.items()):
                    if type(desc) is MemberDescriptorType and not is_dunder(name):
                        r.append((name, desc))
            self.slots[t] = r
        return r

    def _attrs(self, o, t):
        attrs = {}
        for name, desc in self._slot_descriptors(t):
            try:
                attrs[name] = self.value(desc.__get__(o))
            except AttributeError:  # slot not set
                pass
        d = viewers.instance_dict(o)
        if d:
            for k, v in list(d.items()):
                if type(k) is str:
                    attrs[k] = self.value(v)
        return attrs

    def _instance(self, o, t, kind):
        return {"k": "instance", "cls": t.__name__, "attrs": self._attrs(o, t)}

    def _class(self, o, t, kind):
        attrs = {}
        if self.is_user_type(o):
            for k, v in list(CLASS_DICT.__get__(o).items()):
                if type(k) is str and not is_dunder(k) and type(v) is not MemberDescriptorType:
                    attrs[k] = self.value(v)
        return {"k": "class", "name": o.__name__,
                "bases": [b.__name__ for b in o.__bases__ if b is not object], "attrs": attrs}

    def _opaque(self, o, t, kind):
        return viewers.opaque(o, t, self.preview)

    def _is_ours(self, o):
        """Objects of the tracer itself (never searched: they reach all of its state)."""
        t = type(o)
        v = self.ours.get(t)
        if v is None:
            module = CLASS_DICT.__get__(t).get("__module__")
            v = self.ours[t] = isinstance(module, str) and module.split(".")[0] == "stepscope_tracer"
        if v:
            return True
        if t is MethodType:
            return self._is_ours(o.__self__) or self._is_ours(o.__func__)
        if t is FunctionType:
            return o.__code__.co_filename.startswith(TRACER_DIR)
        if t is FrameType:
            return o.f_code.co_filename.startswith(TRACER_DIR)
        return False

    def _referents(self, o):
        """What o references (gc.get_referents runs no user code), or None to not look.

        Module level classes and functions are kept alive by their module, so they are not
        followed; neither are globals and the trace function of frames.
        """
        t = type(o)
        for base in CONTAINERS:
            if issubclass(t, base) and base.__len__(o) > SWEEP_ITEMS:
                return None
        skip = ()
        if t is FunctionType:
            if "<locals>" not in o.__qualname__:
                return None
            skip = (o.__globals__, getattr(o, "__builtins__", None))
        elif t is FrameType:
            skip = (o.f_globals, o.f_builtins, o.f_back, o.f_trace)
        elif isinstance(o, type) and "<locals>" not in QUALNAME.__get__(o):
            return None
        refs = gc.get_referents(o)
        if skip:
            refs = [r for r in refs if not any(r is x for x in skip)]
        return refs

    def _release(self, entries, budget):
        """Forget entries that only the tracer keeps alive, garbage cycles among them included.

        Graph search over the entries and what they reach, looking at no more than budget
        references: a reference count above the tracer's own means a live holder, unless the
        holder is another object of the graph (those references are subtracted). Whatever is
        not reachable from an object with an outside holder is garbage. Whatever was not
        looked at (budget, long containers, tracer objects) only makes objects stay.
        Returns the number of references looked at.
        """
        nodes = {id(e[1]): e for e in entries}
        edges = {}
        todo = list(nodes)
        work = 0
        while todo and work < budget:
            i = todo.pop()
            try:
                refs = self._referents(nodes[i][1])
            except Exception:
                refs = None
            work += 1
            if not refs:
                continue
            work += len(refs)
            ids = edges[i] = []
            for r in refs:
                j = id(r)
                if j in nodes:
                    ids.append(j)
                elif gc.is_tracked(r) and not isinstance(r, NOT_EXPANDED) and not self._is_ours(r):
                    ids.append(j)
                    nodes[j] = (0, r)
                    todo.append(j)
            refs = r = None  # temporary references would count as holders
        outside = {i: _refs(e) - BASE_REFS for i, e in nodes.items()}
        for ids in edges.values():
            for j in ids:
                outside[j] -= 1
        alive = [i for i, n in outside.items() if n > 0]
        seen = set(alive)
        while alive:
            for j in edges.get(alive.pop(), ()):
                if j not in seen:
                    seen.add(j)
                    alive.append(j)
        for e in entries:
            i = id(e[1])
            if i in seen:
                self.retained[i] = e
            else:
                self.table.pop(i, None)
                self.retained.pop(i, None)
        return work

    def _free_unheld(self):
        """Forget entries in self.pending that nobody but the tracer references. Returns the rest."""
        entries = self.pending
        self.pending = None
        while True:
            rest = []
            for e in entries:
                if _refs(e) > BASE_REFS:
                    rest.append(e)
                else:
                    i = id(e[1])
                    self.table.pop(i, None)
                    self.retained.pop(i, None)
            e = None
            if len(rest) == len(entries):
                return rest
            entries = rest  # the freed objects released their children: look again

    def _recheck_young(self):
        """Whatever held a just retained object (a dead frame, an exception) is often gone a step later."""
        young = self.young
        self.pending = [self.retained[i] for i in young if i in self.retained]
        alive = {id(e[1]) for e in self._free_unheld()}
        for i in list(young):
            if i in alive and young[i] < YOUNG_STEPS:
                young[i] += 1
            else:
                del young[i]

    def _next_chunk(self):
        queue = self.sweep_queue
        if not queue:
            queue.extend(self.retained)
        chunk = []
        while queue and len(chunk) < SWEEP_CHUNK:
            e = self.retained.get(queue.pop())
            if e is not None:
                chunk.append(e)
        return chunk

    def _forget_undisplayed(self):
        """End of a step: entries that left the display keep their oid only while alive."""
        if self.young:
            self._recheck_young()
        new = self.new
        dropped = [e for i, e in self.shown.items() if i not in new]
        for e in dropped:
            self.cache.pop(e[0], None)
            self.mcache.pop(e[0], None)
        e = None
        self.shown = new
        self.new = None
        if dropped:
            self.pending = dropped
            dropped = None
            rest = self._free_unheld()
            if rest:
                self._release(rest, DROP_WORK)
                for e in rest:
                    i = id(e[1])
                    if i in self.retained:
                        self.young[i] = 0
                while len(self.young) > YOUNG_MAX:
                    del self.young[next(iter(self.young))]
            rest = e = None
        # The retained objects are checked a few at a time, and the less often the more
        # work a check was, so the cost per step stays bounded.
        self.sweep_wait -= 1
        if self.sweep_wait <= 0 and self.retained:
            work = self._release(self._next_chunk(), SWEEP_WORK)
            self.sweep_wait = max(SWEEP_MIN_WAIT, work // SWEEP_RATE)

    # ---- snapshot -------------------------------------------------------

    def snapshot(self, frames, ret, keyframe):
        """Encode one step.

        frames: [(fid, name, file_id, line, locals, is_module)] from global to current.
        ret: return value of the last frame, or NO_RET.
        Returns the JSON text of the keyframe or delta payload.
        """
        self.new = {}
        self.queue = []
        self.kids = []
        frame_json = []
        last = len(frames) - 1
        for i, (fid, name, file_id, line, local_vars, is_module) in enumerate(frames):
            variables = {}
            for k, v in list(local_vars.items()):
                if type(k) is not str or is_dunder(k) or k.startswith("."):
                    continue
                if is_module and not self.show_stdlib and self._hidden(v):
                    continue
                variables[k] = self.value(v)
            frame = {"fid": fid, "name": name, "file_id": file_id, "line": line, "vars": variables}
            if i == last and ret is not NO_RET:
                frame["ret"] = self.value(ret)
            frame_json.append((fid, self.dumps(frame)))

        cur = {}
        queue = self.queue
        while queue:
            e = queue.pop()
            cur[e[0]] = self._encode(e)

        self._forget_undisplayed()
        self.kids = []

        stack = [fid for fid, _ in frame_json]
        if keyframe:
            text = '{"frames":[%s],"heap":{%s}}' % (
                ",".join(f for _, f in frame_json),
                ",".join('"%d":%s' % (oid, s) for oid, s in cur.items()))
        else:
            parts = []
            if stack != self.last_stack:
                parts.append('"frames":' + json.dumps(stack))
            fset = [(fid, f) for fid, f in frame_json if self.last_frames.get(fid) != f]
            if fset:
                parts.append('"fset":{%s}' % ",".join('"%d":%s' % p for p in fset))
            last_heap = self.last
            hset = [(oid, s) for oid, s in cur.items() if last_heap.get(oid) != s]
            if hset:
                parts.append('"hset":{%s}' % ",".join('"%d":%s' % p for p in hset))
            hdel = [oid for oid in last_heap if oid not in cur]
            if hdel:
                parts.append('"hdel":' + json.dumps(hdel))
            text = "{%s}" % ",".join(parts)
        self.last_stack = stack
        self.last_frames = dict(frame_json)
        self.last = cur
        return text
