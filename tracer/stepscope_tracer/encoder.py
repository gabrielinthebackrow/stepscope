"""State model, object identity and delta encoding (TDD 4.4, 4.5, 4.7).

Encoding never runs user code: containers are read through the unbound methods of
their builtin base class, instances through __dict__ and slot descriptors, and user
class instances are never repr'd.
"""
import gc
import inspect
import json
import math
import sys
from collections import OrderedDict, deque
from itertools import chain, islice
from operator import is_
from types import CellType, CodeType, FrameType, FunctionType, GeneratorType, MemberDescriptorType, ModuleType
from types import BuiltinFunctionType

from . import viewers
from .viewers import CLASS_DICT, MAX_SAFE_INT, QUALNAME

NO_RET = object()
COMP_PREFIX = "comp:"  # the key of a comprehension variable in a frame's vars: not the name of any variable
STR_LIMIT = 1000
# Contents (references included) of these exact types never change after creation.
IMMUTABLE = frozenset(id(t) for t in (tuple, str, bytes, frozenset, range, int, float))
BASES = {"list": list, "tuple": tuple, "set": set, "frozenset": frozenset,
         "deque": deque, "dict": dict}
MUTABLE_SIZED = ("list", "dict", "set", "deque")
GEN_STATES = {"GEN_CREATED": "created", "GEN_RUNNING": "running",
              "GEN_SUSPENDED": "suspended", "GEN_CLOSED": "finished"}
UNSET = object()
SWEEP_ITEMS = 10000  # containers longer than this are not searched when an object leaves the display
DROP_WORK = 300      # references looked at per step, for objects that just left the display
SWEEP_WORK = 3000    # same, per periodic check of the retained objects
SWEEP_WORK_MAX = 2000000  # the most a periodic check looks at, after growing
SWEEP_ITEMS_MAX = 1000000  # containers longer than this are never searched
SWEEP_CHUNK = 200    # retained objects checked per periodic check
SWEEP_RATE = 32      # periodic checks cost at most this many references per step on average
SWEEP_MIN_WAIT = 8   # steps between periodic checks, at least
YOUNG_STEPS = 16     # steps a newly retained object is looked at every step
YOUNG_MAX = 64
SHRINK_ENTRIES = 5000  # retained entries looked at when a displayed long container gets shorter
# Library classes (module, name) whose instances never change after creation: encoded once.
FROZEN_LIBRARY = frozenset(
    [("datetime", n) for n in ("date", "datetime", "time", "timedelta", "timezone")]
    + [("decimal", "Decimal"), ("fractions", "Fraction"), ("uuid", "UUID"), ("builtins", "complex")]
    + [(m, n) for m in ("pathlib", "pathlib._local")
       for n in ("PurePath", "PurePosixPath", "PureWindowsPath", "Path", "PosixPath", "WindowsPath")])
# Other exact library types (module, name) whose repr is shown: it only formats numbers and bytes.
REPR_LIBRARY = frozenset([("builtins", "bytearray"), ("array", "array")])
# NumPy numeric scalars (exact types of the module numpy): their repr formats one number, and the
# print options of the program only apply to the repr of arrays.
NUMPY_SCALARS = frozenset(["bool", "bool_"] + ["%s%d" % (k, n) for k in ("int", "uint", "float", "complex")
                                               for n in (8, 16, 32, 64, 128, 256)])
# Exact key types that the lookups of an OrderedDict iteration hash and compare without code of the program.
ODICT_KEY_TYPES = frozenset((str, int, float, bytes, bool, type(None)))
ODICT_KEYS = 1000    # an OrderedDict with more keys is not iterated (the check reads every key)
CONTAINERS = (list, tuple, dict, set, frozenset, deque)
NOT_EXPANDED = (ModuleType, CodeType, BuiltinFunctionType)


def _refs(entry):
    return sys.getrefcount(entry[1])


# References to an object held by its (oid, obj) entry alone, measured the same way as in snapshot.
BASE_REFS = _refs((0, []))


def _is_library_type(t, module, name):
    """Whether t is the class that the library module publishes under that name, not a lookalike."""
    m = sys.modules.get(module)
    return type(m) is ModuleType and m.__dict__.get(name) is t


def too_long(o, limit):
    t = type(o)
    return any(issubclass(t, base) and base.__len__(o) > limit for base in CONTAINERS)


CLASS_CELLS = ("__classcell__", "__classdictcell__")


def is_dunder(name):
    return name.startswith("__") and name.endswith("__")


def unexpected(o):
    return "<%s>" % viewers.name_of(type(o))


class Encoder:
    def __init__(self, preview, heap_prims, show_stdlib, is_user_file):
        self.preview = preview
        self.heap_prims = heap_prims
        self.show_stdlib = show_stdlib
        self.is_user_file = is_user_file
        # Types are looked up by id: hashing one would run a metaclass __hash__.
        self.inline = frozenset(id(t) for t in (
            (type(None), bool) if heap_prims else (type(None), bool, int, float, str)))
        # allow_nan=False: a stray NaN raises and the object degrades to opaque.
        self.dumps = json.JSONEncoder(separators=(",", ":"), check_circular=False,
                                      allow_nan=False, default=unexpected).encode
        self.suspending = None  # frame of a generator that is yielding at this step
        self.yielding = False  # the return step of this snapshot is a yield
        self.next_oid = 0
        self.near_powers = {}  # id(huge int) -> (the int, its digits), a few
        self.table = {}        # id(obj) -> (oid, obj): every object that got an oid and is still alive
        self.shown = {}        # the entries displayed at the previous step
        self.retained = {}     # alive entries that are not displayed: keep their oid (TDD 4.5)
        self.sweep_wait = SWEEP_MIN_WAIT
        self.sweep_budget = SWEEP_WORK
        self.young = {}        # id -> age of the entries retained most recently
        self.shrunk = False    # a container longer than its preview got shorter in this step
        self.shrink_wait = 0   # steps before the retained entries are looked at for that again
        self.sweep_queue = []  # ids of retained entries still to check in this round
        # Per type caches are weak: a class made in a function must stay collectable.
        self.ours = viewers.TypeMap()  # type -> is it defined by the tracer
        self.cache = {}        # oid -> (json, child entries) for immutable objects
        self.mcache = {}       # oid -> (fingerprint, json, child entries) for lists, dicts, sets, instances
        self.lengths = {}      # oid -> length shown at the previous step, for every list, dict, set and deque
        self.last = {}         # oid -> json at the previous step
        self.last_frames = {}  # fid -> json at the previous step
        self.last_stack = []
        self.kinds = viewers.TypeMap()         # type -> kind
        self.frozen = set()    # ids of the library types of FROZEN_LIBRARY seen (they live as long as the run)
        self.reprable = set()  # same, with REPR_LIBRARY: the types whose repr is shown
        self.builtin_kinds = {id(t): self._kind(t) for t in (  # these live forever: a plain dict is faster
            list, tuple, dict, set, frozenset, deque, int, float, str, bytes, range, FunctionType, CellType,
            GeneratorType)}
        self.slots = viewers.TypeMap()         # type -> slot names (a descriptor would keep its type alive)
        self.user_types = viewers.TypeMap()    # class -> bool
        self.builders = {
            "prim": self._prim_obj, "bytes": self._bytes, "range": self._range,
            "function": self._function, "cell": self._cell, "generator": self._generator, "class": self._class,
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
            module = viewers.module_name(c)
            if module == "__main__":
                r = True
            else:
                path = getattr(sys.modules.get(module), "__file__", None) if module is not None else None
                r = type(path) is str and self.is_user_file(path)
            self.user_types.set(c, r)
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

    def _digits_near_power(self, o, a, n):
        """Digits of a, which is close to 10 ** n. Building 10 ** n is slow: kept per int object."""
        c = self.near_powers.get(id(o))
        if c is None or c[0] is not o:
            if len(self.near_powers) >= 8:
                del self.near_powers[next(iter(self.near_powers))]
            c = self.near_powers[id(o)] = (o, n + 1 if a >= 10 ** n else n)
        return c[1]

    def _prim(self, o, t):
        if t is str:
            return {"v": o} if len(o) <= STR_LIMIT else {"v": o[:STR_LIMIT], "len": len(o)}
        if t is int:
            if -MAX_SAFE_INT <= o <= MAX_SAFE_INT:
                return {"v": o}
            try:
                s = str(o)
            except ValueError:  # beyond the interpreter digit limit
                a = abs(o)
                x = math.log10(a)
                n = round(x)
                if abs(x - n) < 1e-6:  # near a power of ten the float is not exact enough
                    digits = self._digits_near_power(o, a, n)
                else:
                    digits = math.floor(x) + 1
                return {"v": "", "t": "int", "len": digits + (o < 0)}  # str() counts the sign
            return {"v": s[:STR_LIMIT], "t": "int", "len": len(s)}
        if t is float:
            if o - o != 0:  # nan or inf are not valid JSON numbers
                return {"f": repr(o)}
            if o.is_integer():  # JSON writes 5.0 as 5: tag it, or the reader cannot tell it from an int
                return {"v": o, "t": "float"}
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
        if id(t) in self.inline:
            return self._prim(o, t)
        e = self._enter(o)
        self.kids.append(e)
        return {"r": e[0]}

    # ---- heap objects ---------------------------------------------------

    def _kind(self, t):
        if t is int or t is float or t is str:
            return "prim"
        if t is bytes:
            return "bytes"
        if t is range:
            return "range"
        if t is FunctionType:
            return "function"
        if t is CellType:
            return "cell"
        if t is GeneratorType:
            return "generator"
        for name, base in BASES.items():
            if issubclass(t, base):
                return name
        if issubclass(t, type):
            return "class"
        module = viewers.module_name(t)
        if module is not None:
            name = viewers.name_of(t)
            if type(name) is str and ((module, name) in FROZEN_LIBRARY | REPR_LIBRARY
                                      or module == "numpy" and name in NUMPY_SCALARS) \
                    and _is_library_type(t, module, name) and not self.is_user_type(t):
                self.reprable.add(id(t))
                if (module, name) in FROZEN_LIBRARY:
                    self.frozen.add(id(t))
            if module == "numpy" and name == "ndarray":
                return "ndarray"
            if (module == "pandas" or module.startswith("pandas.")) and name in ("DataFrame", "Series"):
                return name.lower()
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
        if kind == "function":  # the name, the code and the defaults can be assigned
            d = o.__defaults__ or ()
            return len(d), (o.__name__, o.__qualname__, o.__code__, *d,
                            *chain.from_iterable((o.__kwdefaults__ or {}).items()))
        if kind == "cell":  # the cell objects are the identities of the closure; the contents change
            try:
                return 0, (o.cell_contents,)
            except ValueError:
                return 0, (UNSET,)
        if kind == "instance":
            parts = [t]  # __class__ can be assigned
            if issubclass(t, BaseException):  # what the card shows besides the attributes: args, cause, context
                parts.extend(viewers.exception_links(o))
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
        fp = m = None
        try:
            kind = self.builtin_kinds.get(id(t)) or self.kinds.get(t) or self.kinds.set(t, self._kind(t))
            fp = self._fingerprint(o, t, kind)
            if fp is not None:
                m = self.mcache.get(oid)
                if m is not None and m[0][0] == fp[0] and len(m[0][1]) == len(fp[1]) \
                        and all(map(is_, m[0][1], fp[1])):
                    for child in m[2]:
                        self._revisit(child)
                    return m[1]
            d = self.builders[kind](o, t, kind)
            if kind in MUTABLE_SIZED:  # not from the fingerprint: a subclass has none
                n = BASES[kind].__len__(o)
                if self.lengths.get(oid, 0) > max(n, self.preview):
                    self.shrunk = True
                self.lengths[oid] = n
        except Exception:
            d = {"k": "opaque", "type": viewers.type_name(t)}
            fp = None
        s = self.dumps(d)
        if id(t) in IMMUTABLE or id(t) in self.frozen:
            self.cache[oid] = (s, self.kids)
        elif fp is not None:
            self.mcache[oid] = (fp, s, self.kids)
        return s

    def _prim_obj(self, o, t, kind):
        d = {"k": viewers.name_of(t)}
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
        d = {"k": "function", "name": o.__name__, "qualname": o.__qualname__,
             "params": params, "line": co.co_firstlineno}
        defaults = self._defaults(o, co)
        if defaults:
            d["defaults"] = defaults
        # name -> the cell object; the cell `__class__` that super() needs is an implementation detail
        cells = {name: self.value(cell) for name, cell in zip(co.co_freevars, o.__closure__ or ())
                 if name != "__class__"}
        if cells:
            d["cells"] = cells
        return d

    def _cell(self, o, t, kind):
        try:
            return {"k": "cell", "value": self.value(o.cell_contents)}
        except ValueError:  # empty: the variable is not bound yet
            return {"k": "cell"}

    def _defaults(self, o, co):
        """{parameter: value} of the defaults, in parameter order: positional, then keyword-only."""
        pos = co.co_varnames[:co.co_argcount]
        given = o.__defaults__ or ()
        found = dict(zip(pos[max(0, len(pos) - len(given)):], given[max(0, len(given) - len(pos)):]))
        kw = o.__kwdefaults__ or {}
        for name in co.co_varnames[co.co_argcount:co.co_argcount + co.co_kwonlyargcount]:
            if name in kw:
                found[name] = kw[name]
        return {name: self.value(v) for name, v in found.items()}

    def _generator(self, o, t, kind):
        # Before 3.13 (and on 3.14) a generator still counts as running at its yield step.
        frame = o.gi_frame
        if frame is not None and frame is self.suspending:
            state = "suspended"
        else:
            state = GEN_STATES[inspect.getgeneratorstate(o)]
        return {"k": "generator", "name": o.__name__, "state": state}

    def _container(self, o, t, kind):
        base = BASES[kind]
        n = self.preview
        if kind == "dict":
            entries = self._odict_entries(o) if issubclass(t, OrderedDict) else list(islice(base.items(o), n))
            # the namespace of a class body has the cell of `__class__` (super()) and, on 3.14, of the namespace
            shown = [e for e in entries if not (type(e[0]) is str and e[0] in CLASS_CELLS and type(e[1]) is CellType)]
            d = {"k": "dict", "entries": [[self.value(k), self.value(v)] for k, v in shown],
                 "len": base.__len__(o) - (len(entries) - len(shown))}
        else:
            if kind in ("list", "tuple"):
                items = base.__getitem__(o, slice(0, n))
            else:
                items = list(islice(base.__iter__(o), n))
            d = {"k": "list" if kind == "deque" else kind,
                 "items": [self.value(x) for x in items], "len": base.__len__(o)}
        if t is not base or kind == "deque":  # keep the class name and any extra attributes
            d["cls"] = viewers.name_of(t)
            attrs = self._attrs(o, t)
            if attrs:
                d["attrs"] = attrs
        return d

    def _odict_entries(self, o):
        """The entries in the order of the OrderedDict (move_to_end changes it, not the dict under it).

        Iterating it looks every key up in the dict, which hashes and compares keys: only when every key
        is of an exact builtin type can that not run code of the program. Otherwise no entries, so that
        the order of the dict under it is not shown as the real one.
        """
        if dict.__len__(o) > ODICT_KEYS:
            return []
        for key in dict.__iter__(o):
            if type(key) not in ODICT_KEY_TYPES:
                return []
        return list(islice(OrderedDict.items(o), self.preview))

    def _slot_descriptors(self, t):
        names = self.slots.get(t)
        if names is None:
            names = self.slots.set(t, [
                name for c in reversed(viewers.MRO_OF.__get__(t))
                for name, desc in list(CLASS_DICT.__get__(c).items())
                if type(desc) is MemberDescriptorType and not is_dunder(name)])
        r = []
        for name in names:
            for c in viewers.MRO_OF.__get__(t):
                desc = CLASS_DICT.__get__(c).get(name)
                if type(desc) is MemberDescriptorType:
                    r.append((name, desc))
                    break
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
        attrs = self._attrs(o, t)
        if issubclass(t, BaseException):  # args, then the cause or the context that Python prints
            args, cause, context = viewers.exception_links(o)
            attrs = {"args": self.value(args), **attrs}
            if cause is not None:
                attrs["__cause__"] = self.value(cause)
            if context is not None:
                attrs["__context__"] = self.value(context)
        return {"k": "instance", "cls": viewers.name_of(t), "attrs": attrs}

    def _class(self, o, t, kind):
        attrs = {}
        if self.is_user_type(o):
            for k, v in list(CLASS_DICT.__get__(o).items()):
                if type(k) is str and not is_dunder(k) and type(v) is not MemberDescriptorType:
                    attrs[k] = self.value(v)
        return {"k": "class", "name": viewers.name_of(o),
                "bases": [viewers.name_of(b) for b in viewers.BASES_OF.__get__(o) if b is not object], "attrs": attrs}

    def _opaque(self, o, t, kind):
        # Only the repr of an exact library type that is verified (FROZEN_LIBRARY, REPR_LIBRARY) is shown: the repr
        # of any other object may read attributes or call hooks of the program, however deep.
        return viewers.opaque(o, t, self.preview, id(t) in self.reprable)

    def _is_ours(self, o):
        """Objects of the tracer itself (never searched: they reach all of its state)."""
        t = type(o)
        v = self.ours.get(t)
        if v is None:
            module = viewers.module_name(t)
            v = self.ours.set(t, module is not None and module.split(".")[0] == "stepscope_tracer")
        return v

    def _referents(self, o, items):
        """What o references (gc.get_referents runs no user code), or None to not look.

        Module level classes and functions are kept alive by their module, so they are not
        followed; neither are globals and the trace function of frames.
        """
        t = type(o)
        if too_long(o, items):
            return None
        skip = ()
        if t is FunctionType:
            if "<locals>" not in o.__qualname__:
                return None
            skip = (o.__globals__, getattr(o, "__builtins__", None))
        elif t is FrameType:
            skip = (o.f_globals, o.f_builtins, o.f_back, o.f_trace)
        elif issubclass(t, type) and "<locals>" not in QUALNAME.__get__(o):
            return None
        refs = gc.get_referents(o)
        if skip:
            refs = [r for r in refs if not any(r is x for x in skip)]
        return refs

    def _release(self, entries, budget, items):
        """Forget entries that only the tracer keeps alive, garbage cycles among them included.

        Graph search over the entries and what they reach, looking at no more than budget
        references: a reference count above the tracer's own means a live holder, unless the
        holder is another object of the graph (those references are subtracted). Whatever is
        not reachable from an object with an outside holder is garbage. Whatever was not
        looked at (budget, long containers, tracer objects) only makes objects stay.
        Returns the number of references looked at and whether the search was cut short.
        """
        nodes = {id(e[1]): e for e in entries}
        edges = {}
        todo = list(nodes)
        work = 0
        cut = False
        while todo and work < budget:
            i = todo.pop()
            try:
                refs = self._referents(nodes[i][1], items)
            except Exception:
                refs = None
            work += 1
            if not refs:
                continue
            if len(refs) > budget - work:  # the rest is not looked at: those objects stay
                refs = refs[:budget - work]
                cut = True
            work += len(refs)
            ids = edges[i] = []
            for r in refs:
                j = id(r)
                if j in nodes:
                    ids.append(j)
                    continue
                e = self.table.get(j)  # the table's own tuple: its reference is not an outside holder
                if e is None:
                    if not gc.is_tracked(r) or issubclass(type(r), NOT_EXPANDED) or self._is_ours(r):
                        continue
                    e = (0, r)
                ids.append(j)
                nodes[j] = e
                if not issubclass(type(r), NOT_EXPANDED):
                    todo.append(j)
            refs = r = e = None  # temporary references would count as holders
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
        for i, e in nodes.items():
            if e[0] and i not in seen:  # garbage that is in the table, in entries or not
                self.table.pop(i, None)
                self.retained.pop(i, None)
        for e in entries:
            i = id(e[1])
            if i in seen:
                self.retained[i] = e
        return work, cut or bool(todo)

    def _free_unheld(self):
        """Forget entries in self.pending that nobody but the tracer references. Returns the rest."""
        todo = self.pending
        self.pending = None
        known = {id(e[1]): e for e in todo}  # entries that may be freed (a freed one is removed)
        queued = set(known)
        rest = {}
        while todo:
            e = todo.pop()
            i = id(e[1])
            queued.discard(i)
            if _refs(e) > BASE_REFS:
                rest[i] = e
                continue
            known.pop(i, None)
            self.table.pop(i, None)
            self.retained.pop(i, None)
            kids = self._retained_below(e[1], known)
            e = None  # the object dies here, and its children are looked at next
            for k in kids:
                j = id(k[1])
                if j not in queued:
                    queued.add(j)
                    rest.pop(j, None)
                    known[j] = k
                    todo.append(k)
            kids = k = None
        return list(rest.values())

    def _retained_below(self, o, known):
        """Entries (retained or in known) that o holds, directly or through objects that are not entries."""
        found = []
        if not self.retained and not known:
            return found
        seen = {id(o)}
        todo = [o]
        work = 0
        while todo and work < DROP_WORK:
            refs = self._referents(todo.pop(), SWEEP_ITEMS) or ()
            if work:  # what o itself holds is looked at in full: o is being freed, once
                refs = refs[:DROP_WORK - work]
            for r in refs:
                work += 1
                j = id(r)
                if j in seen:
                    continue
                seen.add(j)
                e = known.get(j) or self.retained.get(j)
                if e is not None:
                    found.append(e)
                elif gc.is_tracked(r) and not issubclass(type(r), NOT_EXPANDED) and not self._is_ours(r):
                    todo.append(r)
        return found

    def _free_after_shrink(self):
        """A container that showed only a preview of its items got shorter (a clear, a pop): what it
        held past the preview may have lost its last holder. Nothing says which retained entries it
        held, so up to SHRINK_ENTRIES of them are looked at, and then not again for a time in
        proportion to that (about SWEEP_RATE entries per step on average)."""
        self.shrunk = False
        if self.shrink_wait <= 0 and self.retained:
            self.pending = list(islice(self.retained.values(), SHRINK_ENTRIES))
            self.shrink_wait = len(self.pending) // SWEEP_RATE
            self._free_unheld()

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
            self.lengths.pop(e[0], None)
        e = None
        self.shown = new
        self.new = None
        if dropped:
            self.pending = dropped
            dropped = None
            rest = self._free_unheld()
            if rest:
                self._release(rest, DROP_WORK, SWEEP_ITEMS)
                for e in rest:
                    i = id(e[1])
                    if i in self.retained:
                        self.young[i] = 0
                while len(self.young) > YOUNG_MAX:
                    del self.young[next(iter(self.young))]
            rest = e = None
        if self.shrunk:
            self._free_after_shrink()
        self.shrink_wait -= 1
        # The retained objects are checked a few at a time, and the less often the more
        # work a check was, so the cost per step stays bounded.
        self.sweep_wait -= 1
        if self.sweep_wait <= 0 and self.retained:
            tracked = len(self.table)
            work, cut = self._release(self._next_chunk(), self.sweep_budget, SWEEP_ITEMS_MAX)
            # A structure larger than the budget is searched with a larger one next time.
            self.sweep_budget = min(self.sweep_budget * 2, SWEEP_WORK_MAX) \
                if cut and len(self.table) == tracked else SWEEP_WORK
            self.sweep_wait = max(SWEEP_MIN_WAIT, work // SWEEP_RATE)

    def release_all(self):
        """End of the run: one unbounded release, so that finalizers of dead objects run now."""
        entries = list(self.retained.values())
        self.young.clear()
        if entries:
            self._release(entries, sys.maxsize, sys.maxsize)
        entries = None

    # ---- snapshot -------------------------------------------------------

    def _shown(self, local_vars, is_module):
        variables = {}
        for k, v in list(local_vars.items()):
            if type(k) is not str or is_dunder(k) or k.startswith("."):
                continue
            if is_module and not self.show_stdlib and self._hidden(v):
                continue
            variables[k] = self.value(v)
        return variables

    def snapshot(self, frames, ret, keyframe, flights=None):
        """Encode one step.

        frames: [(fid, name, file_id, line, locals, is_module, comp, code)] from global to current; comp: the variables
        of an inlined comprehension running in the frame (PEP 709) or None, listed in vars as COMP_PREFIX + name;
        code: the code object of the frame, or None (it may be left out).
        ret: return value of the last frame, or NO_RET.
        flights: {fid: text} of the exceptions in flight in the frames.
        Returns the JSON text of the keyframe or delta payload.
        """
        self.new = {}
        self.queue = []
        self.kids = []
        frame_json = []
        last = len(frames) - 1
        for i, (fid, name, file_id, line, local_vars, is_module, comp, *code) in enumerate(frames):
            variables = self._shown(local_vars, is_module)
            if comp:  # after the frame's own, under keys that no variable has
                variables.update((COMP_PREFIX + k, v) for k, v in self._shown(comp, is_module).items())
            frame = {"fid": fid, "name": name, "file_id": file_id, "line": line, "vars": variables}
            co = code[0] if code else None
            if co is not None and (co.co_cellvars or co.co_freevars):  # shared with a closure: not a plain local
                kept = [k for k in variables if k in co.co_cellvars or k in co.co_freevars]
                if kept:
                    frame["remembered"] = kept
            if i == last and ret is not NO_RET:
                frame["ret"] = self.value(ret)
                if self.yielding:
                    frame["yielded"] = True
            if flights and fid in flights:
                frame["exc"] = flights[fid]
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
        self.suspending = None
        self.yielding = False
        self.last_stack = stack
        self.last_frames = dict(frame_json)
        self.last = cur
        return text
