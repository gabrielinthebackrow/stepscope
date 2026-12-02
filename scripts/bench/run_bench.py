"""Run the tracer on each benchmark program with several interpreters.

Usage: python scripts/bench/run_bench.py
Prints steps/s, total time and database size per program and interpreter.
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
PROGRAMS = ("fib.py", "list100k.py", "dicts.py", "objects.py", "retained.py")


def interpreters():
    found = [("system", shutil.which("python3") or sys.executable)]
    out = subprocess.run(["uv", "python", "find", "3.13"], capture_output=True, text=True)
    if out.returncode == 0:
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
    try:
        print("%-14s %-10s %10s %9s %9s %10s" % ("interpreter", "program", "steps", "time s", "steps/s", "db MB"))
        for name, python in interpreters():
            for program in PROGRAMS:
                steps, elapsed, size = run_one(python, program, workdir)
                print("%-14s %-10s %10d %9.2f %9.0f %10.1f" % (
                    "%s %s" % (name, version(python)), program, steps, elapsed,
                    steps / elapsed, size / 1e6))
    finally:
        shutil.rmtree(workdir)


if __name__ == "__main__":
    main()
