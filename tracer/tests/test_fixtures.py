"""The committed reference traces in fixtures/traces rebuild to their expected states."""
import glob
import json
import os

import pytest

from reconstruct import rebuild

FIXTURES = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "..", "fixtures", "traces", "*.json")))


def test_fixtures_exist():
    assert len(FIXTURES) >= 6


@pytest.mark.parametrize("path", FIXTURES, ids=os.path.basename)
def test_expected_states_rebuild_from_steps(path):
    with open(path, encoding="utf-8") as f:
        fixture = json.load(f)
    steps = fixture["steps"]
    keyframes = [s["idx"] for s in steps if s["keyframe"]]
    assert keyframes[0] == 0
    for idx, expected in fixture["expected_states"].items():
        idx = int(idx)
        start = max(k for k in keyframes if k <= idx)
        assert rebuild(lambda i: steps[i]["data"], start, idx) == expected
