"""Generate reference traces under fixtures/traces/ (TDD section 8, row "Formato").

For each small program it runs the real tracer and dumps one JSON file with the files,
the steps (metadata plus the decoded data payload), output, calls, exceptions and the fully
reconstructed state of a few steps. The frontend reconstruction must reproduce
expected_states from steps. Some states depend on the interpreter (generator state, exception
details), so the reference is the bundled CPython 3.13. Run from the repository root:
uv run --no-project --python 3.13 --with numpy --with pandas python scripts/gen_fixtures.py [name ...]
Without names every fixture is regenerated. A "source" that is a dict maps file names to sources
(main.py is the entry, or the "entry" of the spec).
The programs of the visualizer fix round (VIZBUGS) are read from fixtures/programs/<name>.py, one fixture per file.
The "libs" program needs numpy and pandas in the interpreter that generates it.
"""
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
import textwrap

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "tracer", "tests"))

from harness import Run  # noqa: E402

OUT = os.path.join(ROOT, "fixtures", "traces")
# The traced program is a child process: a fixed hash seed fixes the iteration order of a set of strings (grafo).
os.environ["PYTHONHASHSEED"] = "0"
PROJECT = "/project"
PROGRAMS_DIR = os.path.join(ROOT, "fixtures", "programs")

# Programs whose layout and arrows the visualizer checks replay (fixture name = program name).
VIZBUGS = [
    "descrittori_meta", "albero_bst", "ciclo_weakref_with", "banca", "lista_concatenata", "lru", "bst_da_lista",
    "matrici", "record_json", "aliasing", "chiusure", "min_heap",
    "hanoi", "gerarchia", "bst_passi", "lista_doppia", "pila_coda", "trie", "union_find", "grafo",
    "comprehension", "valori_predefiniti", "variabili_ricordate", "eccezioni_utente",
]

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
    # A generator that yields, receives a value with send, delegates with yield from and returns (C6): the step of a
    # yield is labelled "Yield", the return of a generator "Returns".
    "generator_yield": dict(source="""
        def average():
            total = 0
            n = 0
            mean = None
            while True:
                x = yield mean
                total += x
                n += 1
                mean = total / n

        def inner():
            yield 1
            return "fine"

        def outer():
            r = yield from inner()
            yield r

        g = average()
        next(g)
        print(g.send(10))
        g.close()
        print(list(outer()))
    """),
    # An exception in flight (C4): through a finally and two frames, swallowed by a with block, re-raised in an except,
    # raised in a comprehension, also a nested one (3.12+ runs its line again, once per level, while the
    # exception unwinds), an except clause that does not match followed by a finally.
    "exception_flight": dict(source="""
        def inner(log, n):
            try:
                return 10 // n
            finally:
                log.append("cleanup")
                log.append("done")

        def outer(log, n):
            return inner(log, n)

        class Quiet:
            def __enter__(self):
                return self

            def __exit__(self, kind, value, tb):
                return True

        log = []
        try:
            outer(log, 0)
        except ZeroDivisionError as err:
            print("caught", err)
        with Quiet():
            raise ValueError("swallowed")
        try:
            try:
                raise KeyError("k")
            except KeyError:
                raise
        except KeyError as again:
            print("again", again)

        def convert(items):
            return [int(item) for item in items]

        try:
            convert(["1", "x"])
        except ValueError as bad:
            print("bad", bad)

        def matrix(rows):
            return [[int(item) for item in row] for row in rows]

        try:
            matrix([["1"], ["x"]])
        except ValueError as worse:
            print("worse", worse)

        def other():
            try:
                raise ValueError("w")
            except TypeError:
                print("not here")
            finally:
                done = 3

        try:
            other()
        except ValueError as last:
            print("last", last)
        print(log)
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
        n = float("inf")
        big = 2 ** 70
        whole = 10 / 2
    """, primitives="heap"),
    "value_kinds": dict(source="""
        import collections
        import types
        s = {1, 2}
        fs = frozenset([3])
        r = range(5)
        bs = b"abc"
        err = ValueError("boom", 1)
        nan = float("nan")
        inf = float("inf")
        ninf = -inf
        big = 2 ** 70
        long_text = "x" * 1500
        dq = collections.deque([1, 2])
        ns = types.SimpleNamespace(big=2 ** 70, nan=float("nan"), name="y" * 150, items=[1], ok=3)
        whole = 10 / 2
    """),
    "syntax_error": dict(source="""
        x = (
    """),
    "limit_pause": dict(source="""
        for i in range(100):
            pass
    """, limit=20),
    "system_exit": dict(source="""
        import sys
        sys.exit(3)
    """),
    "project": dict(source={
        "main.py": """
            import util
            total = util.double(2)
            print(total)
        """,
        "util.py": "def double(x):\n    return x * 2\n",
    }),
    "mutual_imports": dict(entry="a.py", source={
        "a.py": """
            import b


            def ping(n):
                return n if n == 0 else b.pong(n - 1)


            if __name__ == "__main__":
                print(b.pong(3))
        """,
        "b.py": """
            import a


            def pong(n):
                return n if n == 0 else a.ping(n - 1)
        """,
    }),
    "libs": dict(source="""
        import numpy as np
        import pandas as pd
        cube = np.arange(24).reshape(2, 3, 4)
        grid = np.zeros((60, 30))
        vec = np.array([1.0, float("nan")])
        df = pd.DataFrame(np.ones((60, 25)))
        df.iloc[0, 0] = np.nan
        sr = pd.Series(range(60), name="n")
    """, requires=("numpy", "pandas")),
}
for _name in VIZBUGS:
    # Text mode: a CRLF checkout (Windows) reads as LF.
    with open(os.path.join(PROGRAMS_DIR, _name + ".py"), encoding="utf-8") as _f:
        PROGRAMS[_name] = dict(source=_f.read())


def missing_libs(spec):
    return [m for m in spec.get("requires", ()) if importlib.util.find_spec(m) is None]


def pick_steps(count):
    """A handful of steps: ends, keyframe boundaries and a spread in the middle."""
    picks = {0, count - 1, count // 4, count // 2, (3 * count) // 4}
    for k in (200, 400):
        picks.update(i for i in (k - 1, k, k + 1) if 0 <= i < count)
    return sorted(picks)


def build(name, spec, workdir):
    source = spec["source"]
    if isinstance(source, str):
        source = textwrap.dedent(source)
    run = Run(workdir, source, entry=spec.get("entry", "main.py"), primitives=spec.get("primitives", "inline"),
              limit=spec.get("limit", 0))
    try:
        run.drive(replies=spec.get("replies", ()))
        assert run.done["status"] in ("ok", "exception", "syntax_error", "limit"), run.done
        trace = run.trace()
        count = trace.count()
        steps = []
        # hello carries the host Python version and progress depends on timing: keep the
        # deterministic messages and the final progress, just before done.
        others = [m for m in run.msgs if m["t"] not in ("hello", "progress", "done")]
        progress = [m for m in run.msgs if m["t"] == "progress"][-1:]
        for row in trace.rows():
            steps.append(dict(row, data=trace.data(row["idx"])))
        fixture = {
            "name": name,
            "options": {"primitives": spec.get("primitives", "inline"), "preview": 100},
            "replies": list(spec.get("replies", ())),
            "status": run.done["status"],
            "files": trace.files(),
            "messages": others + progress + [run.done],
            "steps": steps,
            "output": [{"step": s, "stream": k, "text": t} for s, k, t in trace.output()],
            "calls": trace.calls(),
            "exceptions": trace.exceptions(),
            "expected_states": {str(i): trace.state(i) for i in pick_steps(count)} if count else {},
        }
        text = json.dumps(fixture, separators=(",", ":"), sort_keys=False)
        text = text.replace(json.dumps(run.root)[1:-1], PROJECT)
        if os.sep == "\\":  # Windows: the fixtures keep the POSIX paths
            text = re.sub(r"/project((?:\\\\[\w.-]+)+)", lambda m: PROJECT + m.group(1).replace("\\\\", "/"), text)
        return text
    finally:
        run.cleanup()


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, spec in PROGRAMS.items():
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        if missing_libs(spec):
            sys.exit("%s needs %s: run with uv --with numpy --with pandas" % (name, missing_libs(spec)))
        workdir = tempfile.mkdtemp(prefix="stepscope-fixture-")
        try:
            text = build(name, spec, workdir)
        finally:
            shutil.rmtree(workdir)
        path = os.path.join(OUT, name + ".json")
        with open(path, "w", encoding="utf-8") as f:
            f.write(text + "\n")
        print("%-16s %7d bytes" % (name, len(text)))


if __name__ == "__main__":
    main()
