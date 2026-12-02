"""Views of library objects (numpy, pandas, opaque). Never imports numpy or pandas.

Every function here may raise: the encoder turns any exception into a type-only
opaque object.
"""
import datetime
import math
import reprlib
from types import MethodType, ModuleType

MAX_SAFE_INT = 2 ** 53
PREVIEW_ROWS = 50
PREVIEW_COLS = 20
REPR_LIMIT = 200

_repr = reprlib.Repr()
_repr.maxother = REPR_LIMIT
EXC_ARGS = BaseException.__dict__["args"]
_REPR_TYPES = (complex, bytes, datetime.date, datetime.time, datetime.timedelta)


def type_name(t):
    module = getattr(t, "__module__", None)
    return t.__qualname__ if module in (None, "builtins") else "%s.%s" % (module, t.__qualname__)


def instance_dict(o):
    """The __dict__ of o without running user code, or None."""
    try:
        d = object.__getattribute__(o, "__dict__")
    except AttributeError:
        return None
    return d if type(d) is dict else None


def summary(v):
    """Inline Value for an attribute of an opaque object (never a reference)."""
    t = type(v)
    if v is None or t is bool or (t is int and -MAX_SAFE_INT <= v <= MAX_SAFE_INT):
        return {"v": v}
    if t is float and math.isfinite(v):
        return {"v": v}
    if t is str:
        return {"v": v[:100]}
    return {"v": "<%s>" % type_name(t), "t": "obj"}


def scalar(x):
    """JSON-safe cell of a numpy or pandas preview. Never calls str on unknown objects."""
    t = type(x)
    if x is None or t in (bool, int, str):
        return x
    if t is float:
        return x if math.isfinite(x) else repr(x)
    if t in (list, tuple):
        return [scalar(i) for i in x]
    if issubclass(t, _REPR_TYPES):
        return str(x)
    return "<%s>" % t.__name__


def arg_repr(a):
    if a is None or type(a) in (bool, int, float, str):
        return repr(a)[:100]
    return "<%s>" % type(a).__name__


def opaque(o, t, preview):
    d = {"k": "opaque", "type": type_name(t)}
    # NOTE: reprlib falls back to repr(), which runs user code for library objects that
    # hold user instances (functools.partial). Exceptions and methods are special-cased.
    try:
        if t is MethodType:
            d["repr"] = "<bound method %s>" % o.__func__.__qualname__
        elif issubclass(t, BaseException):
            d["repr"] = "%s(%s)" % (t.__name__, ", ".join(
                arg_repr(a) for a in EXC_ARGS.__get__(o)))
        else:
            d["repr"] = _repr.repr(o)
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


def ndarray(o):
    shape = [int(n) for n in o.shape]
    ndim = len(shape)
    if ndim == 0:
        preview = scalar(o.tolist())
    elif ndim == 1:
        preview = o[:PREVIEW_ROWS].tolist()
    else:
        # The leading 2D section; sliceable tells that other sections are not included.
        index = (0,) * (ndim - 2) + (slice(0, PREVIEW_ROWS), slice(0, PREVIEW_COLS))
        preview = o[index].tolist()
    return {"k": "ndarray", "shape": shape, "dtype": str(o.dtype),
            "preview": scalar(preview), "sliceable": ndim > 2}


def dataframe(o):
    rows = o.iloc[:PREVIEW_ROWS, :PREVIEW_COLS]
    return {
        "k": "dataframe",
        "shape": [int(n) for n in o.shape],
        "columns": [str(c) for c in rows.columns],
        "dtypes": [str(d) for d in rows.dtypes],
        "index": scalar(rows.index.tolist()),
        "rows": scalar(rows.values.tolist()),
    }


def series(o):
    head = o.iloc[:PREVIEW_ROWS]
    return {
        "k": "series",
        "shape": [int(n) for n in o.shape],
        "columns": [str(o.name) if o.name is not None else ""],
        "dtypes": [str(o.dtype)],
        "index": scalar(head.index.tolist()),
        "rows": [[scalar(v)] for v in head.tolist()],
    }


def bytes_view(o, preview):
    return {"k": "bytes", "len": len(o), "repr": repr(o[:preview])}
