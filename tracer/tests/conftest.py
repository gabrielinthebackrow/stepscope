import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))  # the stepscope_tracer package

from harness import Run  # noqa: E402


@pytest.fixture
def start(tmp_path):
    """Start a tracer process and return the Run without waiting for it."""
    runs = []

    def go(files, **opts):
        home = tmp_path / ("run%d" % len(runs))  # each Run owns its project and database
        home.mkdir()
        r = Run(home, files, **opts)
        runs.append(r)
        return r

    yield go
    for r in runs:
        r.cleanup()


@pytest.fixture
def trace_run(start):
    """Run a program to completion, answering input requests and limit pauses."""

    def go(files, replies=(), continues=(), **opts):
        r = start(files, **opts)
        r.drive(replies, continues)
        return r

    return go
