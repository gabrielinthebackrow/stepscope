"""Stepscope against an independent reference (TDD section 8, row "Oracle").

Every program of oracle/corpus runs twice with the same interpreter: under the tracer (the state of every step
rebuilt from keyframes and deltas, as the frontend does) and under oracle/oracle.py (sys.settrace reading what
CPython really holds: frame locals, globals, the object graph). The two states must be equal at every step,
except the differences listed in oracle/allowed.py (design decisions, each with the rule that justifies it).
A difference that matches no entry fails with the program, step, line and what each side has; so does an entry
that matches no difference in one of its programs on this interpreter (a stale entry).
"""
import json
import os
import subprocess
import sys

import pytest

from harness import Run
from oracle.allowed import ALLOWED, applies, matches
from oracle.compare import compare
from oracle.normalize import from_oracle, from_stepscope

HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(HERE, "oracle", "corpus")
ORACLE_PY = os.path.join(HERE, "oracle", "oracle.py")
PROGRAMS = sorted(f[:-3] for f in os.listdir(CORPUS) if f.endswith(".py"))
TIMEOUT = 120


@pytest.fixture(autouse=True)
def fixed_hash_seed(monkeypatch):
    """Both runs are children of this process: the same hash seed gives the same order to a set of strings."""
    monkeypatch.setenv("PYTHONHASHSEED", "0")


def stepscope_steps(tmp_path, source):
    run = Run(tmp_path, source, entry="main.py")
    try:
        done = run.drive()
        assert done["status"] in ("ok", "exception"), done
        return from_stepscope(run.trace())
    finally:
        run.cleanup()


def oracle_steps(path):
    p = subprocess.run([sys.executable, "-X", "utf8", ORACLE_PY, path], capture_output=True, text=True,
                       encoding="utf-8", timeout=TIMEOUT, env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
    assert p.returncode == 0, p.stderr
    out = json.loads(p.stdout)
    assert out["status"] != "limit", "the oracle stopped at its step limit"
    return from_oracle(out["steps"])


@pytest.mark.parametrize("name", PROGRAMS)
def test_stepscope_state_equals_the_oracle_at_every_step(name, tmp_path):
    path = os.path.join(CORPUS, name + ".py")
    with open(path, encoding="utf-8") as f:
        source = f.read()
    diffs = compare(stepscope_steps(tmp_path, source), oracle_steps(path))
    entries = [e for e in ALLOWED if applies(e)]
    rest = [d for d in diffs if not any(matches(e, name, d) for e in entries)]
    assert not rest, "%s: %d differences from the oracle that oracle/allowed.py does not list (first 5):\n%s" % (
        name, len(rest), "\n".join(str(d) for d in rest[:5]))
    stale = [e for e in entries if name[:2] in e.programs.split() and not any(matches(e, name, d) for d in diffs)]
    assert not stale, "%s: %d entries of oracle/allowed.py match no difference here (stale, first 3):\n%s" % (
        name, len(stale), "\n".join("%s %s %s %s: %s" % (e.kind, e.loc, e.what, e.has, e.why[:80]) for e in stale[:3]))
