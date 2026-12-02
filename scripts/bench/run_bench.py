"""Run the tracer on each benchmark program with several interpreters.

Usage: python scripts/bench/run_bench.py
Prints steps/s, total time and database size per program and interpreter. Exits with 1 if
the bundled Python 3.13 is below N5 (10,000 steps/s) on any program.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
RUN_PY = os.path.join(HERE, "..", "..", "tracer", "run.py")
MIN_STEPS_PER_SECOND = 10000  # N5, bundled Python 3.13 only
PROGRAMS = ("fib.py", "list100k.py", "dicts.py", "objects.py", "retained.py", "bigint.py", "library.py", "opaque.py")


def interpreters():
    found = [("system", shutil.which("python3") or sys.executable)]
    try:
        out = subprocess.run(["uv", "python", "find", "3.13"], capture_output=True, text=True)
    except FileNotFoundError:
        sys.exit("uv not found: Python 3.13 is needed to check N5")
    if out.returncode != 0:
        sys.exit("Python 3.13 not found by uv: N5 cannot be checked")
    found.append(("uv 3.13", out.stdout.strip()))
    return found


def version(python):
    return subprocess.check_output(
        [python, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"], text=True).strip()


def run_one(python, program, workdir):
    db = os.path.join(workdir, "bench.sqlite")
    entry = os.path.join(HERE, program)
    cmd = [python, "-X", "utf8", "-u", RUN_PY, "--db", db, "--root", HERE, "--entry", entry,
           "--limit", "0", "--preview", "100", "--primitives", "inline", "--"]
    start = time.perf_counter()
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True)
    done = None
    for line in proc.stdout:
        msg = json.loads(line)
        if msg["t"] == "done":
            done = msg
    proc.wait()
    elapsed = time.perf_counter() - start
    assert done is not None and done["status"] == "ok", done
    size = sum(os.path.getsize(db + s) for s in ("", "-wal", "-shm") if os.path.exists(db + s))
    return done["steps"], elapsed, size


def main():
    workdir = tempfile.mkdtemp(prefix="stepscope-bench-")
    slow = []
    try:
        print("%-14s %-10s %10s %9s %9s %10s" % ("interpreter", "program", "steps", "time s", "steps/s", "db MB"))
        for name, python in interpreters():
            for program in PROGRAMS:
                steps, elapsed, size = run_one(python, program, workdir)
                print("%-14s %-10s %10d %9.2f %9.0f %10.1f" % (
                    "%s %s" % (name, version(python)), program, steps, elapsed,
                    steps / elapsed, size / 1e6))
                if name == "uv 3.13" and steps / elapsed < MIN_STEPS_PER_SECOND:
                    slow.append(program)
    finally:
        shutil.rmtree(workdir)
    if slow:
        sys.exit("below %d steps/s on 3.13: %s" % (MIN_STEPS_PER_SECOND, ", ".join(slow)))


if __name__ == "__main__":
    main()
