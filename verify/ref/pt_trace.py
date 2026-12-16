"""Run a program through Python Tutor's logger (pg_logger) and write PT's trace.

    uv run --no-project --python 3.13 python verify/ref/pt_trace.py <program.py> <out.json> [--input '["a","b"]']

As PT's site does: default options (cumulative mode off, heap primitives not nested, i.e. primitives are
inline), no output-only mode. The logger is the patched copy in verify/ref/pt/ (see README.md). Security
checks are off (exec_script_str_local, as generate_json_trace.py), so any module can be imported.
Output: {"code": source, "trace": [PT steps]}.
"""
import json
import os
import sys
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "pt"))
warnings.simplefilter("ignore")
import pg_logger  # noqa: E402

# pg_encoder shows an object whose module file is an absolute path as "imported" (library code), except
# when the file is generate_json_trace.py. The user code runs with __name__ == "__main__", which is this
# script: without a __file__ the check fails soft and the objects of the program are encoded.
if hasattr(sys.modules["__main__"], "__file__"):
    del sys.modules["__main__"].__file__


def main():
    args = sys.argv[1:]
    replies = None
    if "--input" in args:
        i = args.index("--input")
        replies = args[i + 1]
        del args[i:i + 2]
    prog, out = args
    with open(prog, encoding="utf-8") as f:
        src = f.read()
    result = pg_logger.exec_script_str_local(
        src, replies, False, False, lambda code, trace: dict(code=code, trace=trace), allow_all_modules=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f)
    print("pt_trace: %d steps, last event %s" % (len(result["trace"]), result["trace"][-1]["event"]))


if __name__ == "__main__":
    main()
