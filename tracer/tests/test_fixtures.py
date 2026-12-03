"""The committed reference traces in fixtures/traces rebuild to their expected states."""
import glob
import json
import os
import sys
import textwrap

import pytest

from reconstruct import rebuild

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
import gen_fixtures  # noqa: E402

FIXTURES = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "..", "fixtures", "traces", "*.json")))


def test_fixtures_exist():
    assert len(FIXTURES) >= 6


@pytest.mark.parametrize("path", FIXTURES, ids=os.path.basename)
def test_expected_states_rebuild_from_steps(path):
    with open(path, encoding="utf-8") as f:
        fixture = json.load(f)
    steps = fixture["steps"]
    keyframes = [s["idx"] for s in steps if s["keyframe"]]
    assert keyframes[:1] == ([0] if steps else [])
    for idx, expected in fixture["expected_states"].items():
        idx = int(idx)
        start = max(k for k in keyframes if k <= idx)
        assert rebuild(lambda i: steps[i]["data"], start, idx) == expected


@pytest.mark.skipif(sys.version_info[:2] != (3, 13), reason="fixtures are generated with CPython 3.13")
@pytest.mark.parametrize("name", sorted(gen_fixtures.PROGRAMS))
def test_committed_fixture_is_what_the_tracer_produces(name, tmp_path):
    spec = gen_fixtures.PROGRAMS[name]
    if gen_fixtures.missing_libs(spec):
        pytest.skip("needs %s" % (gen_fixtures.missing_libs(spec),))
    text = gen_fixtures.build(name, dict(spec, source=textwrap.dedent(spec["source"])), tmp_path)
    with open(os.path.join(gen_fixtures.OUT, name + ".json"), encoding="utf-8") as f:
        assert f.read() == text + "\n"
