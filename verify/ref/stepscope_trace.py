"""Trace a program with the Stepscope tracer the way scripts/gen_fixtures.py does, without touching fixtures/.

    uv run --no-project --python 3.13 python verify/ref/stepscope_trace.py <program.py> <out.json>

The output is a gen_fixtures trace (steps with keyframes and deltas, output, calls, exceptions) for
normalize.from_stepscope. Needs no numpy or pandas.
"""
import os
import sys
import tempfile

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import gen_fixtures  # noqa: E402  (sets PYTHONHASHSEED=0 for the traced child, does not write anything)


def main():
    prog, out = sys.argv[1:]
    with open(prog, encoding="utf-8") as f:
        spec = dict(source=f.read())
    workdir = tempfile.mkdtemp(prefix="stepscope-ref-")
    try:
        text = gen_fixtures.build(os.path.basename(prog), spec, workdir)
    finally:
        import shutil
        shutil.rmtree(workdir)
    with open(out, "w", encoding="utf-8") as f:
        f.write(text + "\n")
    print("stepscope_trace: %s" % out)


if __name__ == "__main__":
    main()
