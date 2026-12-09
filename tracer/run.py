"""Stepscope tracer entry point, launched by the Rust core (TDD 4.1).

python -X utf8 -u run.py --db <run.sqlite> --root <dir> --entry <file.py> --limit <N|0>
       --preview <N> --primitives inline|heap [--show-stdlib] [--exclude <dir>]...
       [--single-file] -- <user arguments>
"""
import argparse
import hashlib
import os
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from stepscope_tracer import PROTOCOL_VERSION  # noqa: E402
from stepscope_tracer.ipc import Channel  # noqa: E402
from stepscope_tracer.store import Store  # noqa: E402
from stepscope_tracer.tracer import Tracer, print_diagnostic  # noqa: E402


def parse_args(argv):
    p = argparse.ArgumentParser(prog="run.py")
    p.add_argument("--db", required=True)
    p.add_argument("--root", required=True)
    p.add_argument("--entry", required=True)
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--preview", type=int, default=100)
    p.add_argument("--primitives", choices=("inline", "heap"), default="inline")
    p.add_argument("--show-stdlib", action="store_true")
    p.add_argument("--exclude", action="append", default=[])
    p.add_argument("--single-file", action="store_true",
                   help="trace only the entry file (root is its folder)")
    p.add_argument("--entry-sha256", help="SHA-256 (hex) of the entry file as the UI verified it, "
                   "without a byte order mark: any other content is not run")
    p.add_argument("user_args", nargs="*")
    return p.parse_args(argv)


def main():
    opts = parse_args(sys.argv[1:])
    # Behave like "python entry.py": its folder is sys.path[0], ours is not importable.
    sys.path[:] = [os.path.dirname(os.path.abspath(opts.entry))] + [
        p for p in sys.path[1:] if p != HERE]
    sys.argv = [opts.entry] + opts.user_args

    chan = Channel()
    chan.send({"t": "hello", "version": PROTOCOL_VERSION,
               "python": "%d.%d.%d" % sys.version_info[:3]})
    tracer = None
    try:
        try:
            store = Store(opts.db)
        except (sqlite3.Error, OSError) as e:  # no database: no step can be stored
            chan.send({"t": "storage_error", "steps": 0, "message": str(e)})
            chan.send({"t": "done", "status": "error", "steps": 0})
            sys.exit(1)
        for key, value in (("protocol", PROTOCOL_VERSION), ("python", sys.version.split()[0]),
                           ("entry", opts.entry), ("root", opts.root), ("limit", opts.limit),
                           ("preview", opts.preview), ("primitives", opts.primitives)):
            store.set_meta(key, value)
        tracer = Tracer(store, chan, opts)
        run(tracer, opts)
    except Exception:
        if tracer is not None:
            tracer.fail()
        sys.settrace(None)
        print_diagnostic()
        chan.send({"t": "done", "status": "error", "steps": 0})
        sys.exit(1)


def entry_digest(data):
    """SHA-256 of the source as the editor holds it: its text has no byte order mark."""
    return hashlib.sha256(data[3:] if data.startswith(b"\xef\xbb\xbf") else data).hexdigest()


def run(tracer, opts):
    try:
        # The file is read once: what is checked, compiled and stored as the source are these bytes.
        with open(opts.entry, "rb") as f:
            data = f.read()
        if opts.entry_sha256 is not None and entry_digest(data) != opts.entry_sha256.lower():
            tracer.finish("source_changed")  # saved by someone else since the UI checked it: nothing runs
            return
        code = compile(data, opts.entry, "exec")
        tracer.entry_source = data.decode("utf-8", "replace")
    except SyntaxError as e:
        tracer.finish("syntax_error", line=e.lineno, col=e.offset, message=e.msg)
        return
    except ValueError as e:  # source with a NUL byte before Python 3.12
        tracer.finish("syntax_error", line=None, col=None, message=str(e))
        return

    # A real module as __main__ keeps pickle, dataclasses and typing working.
    original_main = sys.modules["__main__"]
    module = types.ModuleType("__main__")
    module.__file__ = opts.entry
    sys.modules["__main__"] = module
    if not opts.single_file:
        tracer.load_project_modules_fresh()
    sys.settrace(tracer.global_trace)
    try:
        exec(code, module.__dict__)
    except SystemExit as exc:
        tracer.stop_tracing()
        tracer.finish_exit(exc)
    except BaseException as exc:
        tracer.stop_tracing()
        tracer.finish_uncaught(exc)
    else:
        tracer.stop_tracing()
        tracer.finish("ok")
    sys.modules["__main__"] = original_main


if __name__ == "__main__":
    main()
