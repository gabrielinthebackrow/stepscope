"""Generate reference traces under fixtures/traces/ (TDD section 8, row "Formato").

For each small program it runs the real tracer and dumps one JSON file with the files,
the steps (metadata plus the decoded data payload), output, calls, exceptions and the fully
reconstructed state of a few steps. The frontend reconstruction must reproduce
expected_states from steps. Some states depend on the interpreter (generator state, exception
details), so the reference is the bundled CPython 3.13. Run from the repository root:
uv run --no-project --python 3.13 python scripts/gen_fixtures.py
"""
import json
import os
import shutil
import sys
import tempfile
import textwrap

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "tracer", "tests"))

from harness import Run  # noqa: E402

OUT = os.path.join(ROOT, "fixtures", "traces")
PROJECT = "/project"

PROGRAMS = {
    "aliasing_copy": dict(source="""
        a = [1, 2, 3]
        b = a
        c = a.copy()
        a.append(4)
        d = {"list": a, "copy": c}
        t = (a, "text", 2.5, None, True)
    """),
    "recursion": dict(source="""
        def fact(n):
            if n <= 1:
                return 1
            return n * fact(n - 1)

        def fib(n):
            if n < 2:
                return n
            return fib(n - 1) + fib(n - 2)

        print(fact(5))
        print(fib(8))
    """),
    "exception": dict(source="""
        def risky(items, i):
            return items[i]

        values = [10, 20]
        try:
            risky(values, 5)
        except IndexError as err:
            print("caught", err)
        risky(values, 9)
    """),
    "input_reply": dict(source="""
        name = input("Name? ")
        greeting = "Hello, " + name
        print(greeting)
    """, replies=["Ada"]),
    "class_instances": dict(source="""
        class Point:
            kind = "point"

            def __init__(self, x, y):
                self.x = x
                self.y = y

            def moved(self, dx):
                return Point(self.x + dx, self.y)

        class Slotted:
            __slots__ = ("v",)

            def __init__(self):
                self.v = [1]

        p = Point(1, 2)
        q = p.moved(3)
        s = Slotted()
        alias = p
        p.x = 10
        gen = (i * i for i in range(3))
        first = next(gen)
        f = lambda z: z + 1
    """),
    "primitives_heap": dict(source="""
        a = 5
        b = a
        s = "hi"
        t = s
        f = 1.5
        items = [a, s, f]
        a = a + 1
    """, primitives="heap"),
}


def pick_steps(count):
    """A handful of steps: ends, keyframe boundaries and a spread in the middle."""
    picks = {0, count - 1, count // 4, count // 2, (3 * count) // 4}
    for k in (200, 400):
        picks.update(i for i in (k - 1, k, k + 1) if 0 <= i < count)
    return sorted(picks)


def build(name, spec, workdir):
    run = Run(workdir, spec["source"], primitives=spec.get("primitives", "inline"))
    try:
        run.drive(replies=spec.get("replies", ()))
        assert run.done["status"] in ("ok", "exception"), run.done
        trace = run.trace()
        count = trace.count()
        steps = []
        for row in trace.rows():
            steps.append(dict(row, data=trace.data(row["idx"])))
        fixture = {
            "name": name,
            "options": {"primitives": spec.get("primitives", "inline"), "preview": 100},
            "replies": list(spec.get("replies", ())),
            "status": run.done["status"],
            "files": trace.files(),
            "steps": steps,
            "output": [{"step": s, "stream": k, "text": t} for s, k, t in trace.output()],
            "calls": trace.calls(),
            "exceptions": trace.exceptions(),
            "expected_states": {str(i): trace.state(i) for i in pick_steps(count)},
        }
        text = json.dumps(fixture, separators=(",", ":"), sort_keys=False)
        return text.replace(json.dumps(run.root)[1:-1], PROJECT)
    finally:
        run.cleanup()


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, spec in PROGRAMS.items():
        workdir = tempfile.mkdtemp(prefix="stepscope-fixture-")
        try:
            text = build(name, dict(spec, source=textwrap.dedent(spec["source"])), workdir)
        finally:
            shutil.rmtree(workdir)
        path = os.path.join(OUT, name + ".json")
        with open(path, "w", encoding="utf-8") as f:
            f.write(text + "\n")
        print("%-16s %7d bytes" % (name, len(text)))


if __name__ == "__main__":
    main()
