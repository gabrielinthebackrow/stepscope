"""Views of library objects (numpy, pandas, opaque). Never imports numpy or pandas.

Every function here may raise: the encoder turns any exception into a type-only
opaque object.
"""
import datetime
import math
import numbers
import os
import reprlib
import sys
import sysconfig
import weakref
from types import FunctionType, GetSetDescriptorType, MemberDescriptorType, MethodDescriptorType
from types import MethodType, ModuleType, WrapperDescriptorType

MAX_SAFE_INT = 2 ** 53
PREVIEW_ROWS = 50
PREVIEW_COLS = 20
SECTION_CELLS = 2048  # cells stored for one array of 3 or more dimensions, the preview included
REPR_LIMIT = 200

_repr = reprlib.Repr()
_repr.maxother = REPR_LIMIT
CLASS_DICT = type.__dict__["__dict__"]
# Class metadata through the descriptors of type: a metaclass property or __getattribute__ is bypassed.
_MODULE = type.__dict__["__module__"]
_NAME = type.__dict__["__name__"]
QUALNAME = type.__dict__["__qualname__"]
BASES_OF = type.__dict__["__bases__"]
MRO_OF = type.__dict__["__mro__"]
EXC_ARGS = BaseException.__dict__["args"]
_EXC_CAUSE = BaseException.__dict__["__cause__"]
_EXC_CONTEXT = BaseException.__dict__["__context__"]
_EXC_SUPPRESS = BaseException.__dict__["__suppress_context__"]
_REPR_TYPES = (complex, bytes, datetime.date, datetime.time, datetime.timedelta)
_METHOD_FUNC = MethodType.__dict__["__func__"]
_STORAGE = (GetSetDescriptorType, MemberDescriptorType)
_C_METHODS = (WrapperDescriptorType, MethodDescriptorType)
# Python code under these directories is library code, whose repr may be called.
LIB_DIRS = tuple(sorted({p + os.sep for n in ("stdlib", "purelib", "platlib")
                         for p in (sysconfig.get_path(n), os.path.realpath(sysconfig.get_path(n)))}))


class TypeMap:
    """type -> value without hashing or comparing the type, which would run a metaclass __hash__ or __eq__.

    Entries go away with their type, as in a WeakKeyDictionary.
    """

    def __init__(self):
        self.d = {}

    def get(self, t):
        e = self.d.get(id(t))
        return e[1] if e is not None and e[0]() is t else None

    def set(self, t, v):
        i = id(t)
        d = self.d

        def gone(ref):
            e = d.get(i)
            if e is not None and e[0] is ref:
                del d[i]

        d[i] = (weakref.ref(t, gone), v)
        return v


def module_name(t):
    """Module of t when it is a str, else None."""
    m = _MODULE.__get__(t)
    return m if type(m) is str else None


def name_of(t):
    return _NAME.__get__(t)


def type_name(t):
    module = module_name(t)
    qualname = QUALNAME.__get__(t)
    if module is not None and module != "builtins":
        return "%s.%s" % (module, qualname)
    return qualname


def instance_dict(o):
    """The __dict__ of o through the storage descriptor of its class, or None.

    A program defined __dict__ (a property, found by an attribute lookup) is never called:
    the attributes are then not shown.
    """
    for c in MRO_OF.__get__(type(o)):
        desc = CLASS_DICT.__get__(c).get("__dict__")
        if desc is not None:
            if type(desc) not in _STORAGE:
                return None
            try:
                d = desc.__get__(o)
            except (AttributeError, TypeError):
                return None
            return d if type(d) is dict else None
    return None


def tz_safe(x):
    """Whether str() and repr() of x cannot call a program tzinfo."""
    if not issubclass(type(x), (datetime.datetime, datetime.time)):
        return True
    tz = x.tzinfo
    if tz is None or type(tz) is datetime.timezone:
        return True
    zoneinfo = sys.modules.get("zoneinfo")
    return zoneinfo is not None and type(tz) is zoneinfo.ZoneInfo


def library_method(f):
    """Whether f, a special method found in a class, is C code or Python code of the library."""
    if type(f) is FunctionType:
        return f.__code__.co_filename.startswith(LIB_DIRS)
    return type(f) in _C_METHODS


def summary(v):
    """Inline Value for an attribute of an opaque object (never a reference)."""
    t = type(v)
    if v is None or t is bool or (t is int and -MAX_SAFE_INT <= v <= MAX_SAFE_INT):
        return {"v": v}
    if t is float and math.isfinite(v):
        return {"v": v, "t": "float"} if v.is_integer() else {"v": v}
    if t is str:
        return {"v": v[:100]}
    return {"v": "<%s>" % type_name(t), "t": "obj"}


def _library_type(t):
    """Whether str() of t is library code: not a class of the user (pandas Timestamp is one)."""
    module = module_name(t)
    return module is not None and module.split(".")[0] in ("builtins", "datetime", "numpy", "pandas")


def scalar(x):
    """JSON-safe cell of a numpy or pandas preview. Never calls str on unknown objects."""
    t = type(x)
    if t is int:  # beyond 2^53 the JSON number is rounded by the webview's JSON.parse
        return x if -MAX_SAFE_INT <= x <= MAX_SAFE_INT else str(x)
    if x is None or t is bool or t is str:
        return x
    # np.uint64 in an object cell; timedelta64 is an integer subclass too, but int() drops its unit or raises
    if module_name(t) == "numpy" and name_of(t) != "timedelta64" and issubclass(t, numbers.Integral):
        return scalar(int(x))
    if t is float:
        return x if math.isfinite(x) else repr(x)
    if t is list or t is tuple:  # not subclasses: iterating those runs user code
        return [scalar(i) for i in x]
    if issubclass(t, _REPR_TYPES) and _library_type(t) and tz_safe(x):
        return str(x)
    if name_of(t) == "NAType" and _library_type(t):  # pd.NA
        return "<NA>"
    return "<%s>" % name_of(t)


def exception_links(o):
    """(args, cause, context) of an exception instance, as Python prints them: the context only when there is no
    cause and it is not suppressed (`raise ... from`). Read through the descriptors of BaseException: no user code."""
    cause = _EXC_CAUSE.__get__(o)
    context = None if cause is not None or _EXC_SUPPRESS.__get__(o) else _EXC_CONTEXT.__get__(o)
    return EXC_ARGS.__get__(o), cause, context


def arg_repr(a):
    t = type(a)
    if a is None or t is bool or t is int or t is float or t is str:
        return repr(a)[:100]
    return "<%s>" % name_of(type(a))


def fraction_repr(o, t):
    """repr of an exact Fraction from its slots: its own repr formats the components with str(), and they
    can be instances of an int subclass. Only exact ints are formatted."""
    fields = CLASS_DICT.__get__(t)
    parts = []
    for name in ("_numerator", "_denominator"):
        slot = fields.get(name)
        value = slot.__get__(o) if type(slot) is MemberDescriptorType else None
        if type(value) is not int:
            return "<%s>" % name_of(t)
        parts.append(value)
    text = "%s(%d, %d)" % (name_of(t), parts[0], parts[1])
    if len(text) > REPR_LIMIT:  # cut in the middle, as reprlib does
        head = (REPR_LIMIT - 3) // 2
        text = text[:head] + "..." + text[len(text) - (REPR_LIMIT - 3 - head):]
    return text


def opaque(o, t, preview, safe_repr):
    """safe_repr: o is an exact library type of which repr() runs no code of the program."""
    d = {"k": "opaque", "type": type_name(t)}
    try:
        if t is MethodType:
            func = _METHOD_FUNC.__get__(o)
            d["repr"] = "<bound method %s>" % (
                func.__qualname__ if type(func) is FunctionType else name_of(type(func)))
        elif issubclass(t, BaseException):
            d["repr"] = "%s(%s)" % (name_of(t), ", ".join(
                arg_repr(a) for a in EXC_ARGS.__get__(o)))
        elif safe_repr and module_name(t) == "fractions" and name_of(t) == "Fraction":
            d["repr"] = fraction_repr(o, t)
        elif safe_repr and tz_safe(o):
            if t is bytearray or module_name(t) == "array":
                # Encoded at every step: only the start of a buffer is formatted, and a cut text ends in "...".
                text = repr(o[:REPR_LIMIT])
                if len(o) > REPR_LIMIT or len(text) > REPR_LIMIT:
                    text = text[:REPR_LIMIT - 3] + "..."
                d["repr"] = text
            else:
                d["repr"] = _repr.repr(o)
        else:
            d["repr"] = "<%s>" % name_of(t)
    except Exception:
        d["repr"] = ""
    attrs = {}
    instance = None if t is ModuleType else instance_dict(o)
    if instance:
        for k, v in list(instance.items()):
            if type(k) is str and not k.startswith("_"):
                attrs[k] = summary(v)
                if len(attrs) >= preview:
                    break
    d["attrs"] = attrs
    return d


def element_texts(a):
    """Nested lists of str(element): tolist() turns datetime64 and timedelta64 into integers."""
    if a.ndim == 0:
        return str(a[()])
    return [str(x) for x in a] if a.ndim == 1 else [element_texts(r) for r in a]


def leading_indices(shape, limit):
    """The first `limit` indices over `shape` in C order, generated one at a time."""
    at = [0] * len(shape)
    for _ in range(min(limit, math.prod(shape))):
        yield tuple(at)
        for axis in reversed(range(len(at))):
            at[axis] += 1
            if at[axis] < shape[axis]:
                break
            at[axis] = 0


def ndarray(o):
    shape = [int(n) for n in o.shape]
    ndim = len(shape)
    sections = []
    tolist = element_texts if o.dtype.kind in "Mm" else lambda a: a.tolist()
    if ndim == 0:
        preview = scalar(tolist(o))
    elif ndim == 1:
        preview = tolist(o[:PREVIEW_ROWS])
    elif 0 in shape[:-2]:
        preview = []  # no leading section to index
    else:
        # 2D sections in C order over the leading axes: the first is the preview, the next ones fit the
        # cell budget (all sections have the same size; an empty one counts as a cell).
        crop = (slice(0, PREVIEW_ROWS), slice(0, PREVIEW_COLS))
        cells = max(1, min(shape[-2], PREVIEW_ROWS) * min(shape[-1], PREVIEW_COLS))
        sections = [tolist(o[i + crop]) for i in leading_indices(shape[:-2], SECTION_CELLS // cells)]
        preview = sections.pop(0)
    d = {"k": "ndarray", "shape": shape, "dtype": str(o.dtype),
         "preview": scalar(preview), "sliceable": ndim > 2}
    if sections:
        d["sections"] = scalar(sections)
    return d


def dataframe(o):
    rows = o.iloc[:PREVIEW_ROWS, :PREVIEW_COLS]
    # Column by column: values.tolist() would cast a mixed frame to one common dtype.
    columns = [rows.iloc[:, i].tolist() for i in range(len(rows.columns))]
    return {
        "k": "dataframe",
        "shape": [int(n) for n in o.shape],
        "columns": [str(scalar(c)) for c in rows.columns],
        "dtypes": [str(d) for d in rows.dtypes],
        "index": scalar(rows.index.tolist()),
        "rows": scalar([[c[i] for c in columns] for i in range(len(rows))]),
    }


def series(o):
    head = o.iloc[:PREVIEW_ROWS]
    return {
        "k": "series",
        "shape": [int(n) for n in o.shape],
        "columns": [str(scalar(o.name)) if o.name is not None else ""],
        "dtypes": [str(o.dtype)],
        "index": scalar(head.index.tolist()),
        "rows": [[scalar(v)] for v in head.tolist()],
    }


def bytes_view(o, preview):
    return {"k": "bytes", "len": len(o), "repr": repr(o[:preview])}
