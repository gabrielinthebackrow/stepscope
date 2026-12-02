"""Delta encoding checked against full keyframes, without a subprocess."""
import json
import os
import random
import sys
import zlib

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from reconstruct import apply_delta  # noqa: E402
from stepscope_tracer.encoder import NO_RET, Encoder  # noqa: E402


def frames_for(values, depth):
    return [(fid + 1, "f%d" % fid, 0, 10 + fid, dict(values), fid == 0) for fid in range(depth)]


def test_random_mutations_deltas_equal_keyframes():
    rng = random.Random(7)
    delta_enc = Encoder(100, False, False, lambda path: False)
    full_enc = Encoder(100, False, False, lambda path: False)
    shared = [[1], {"k": [2]}, (3, [4]), {5}]
    variables = {"a": shared[0], "b": shared[1], "t": shared[2], "s": shared[3], "n": 0}
    by_fid, stack, heap = {}, [], {}
    for step in range(600):
        choice = rng.randrange(7)
        if choice == 0:
            shared[0].append(rng.randrange(10))
        elif choice == 1:
            shared[1][rng.randrange(5)] = [step]
        elif choice == 2:
            variables["c"] = [shared[0], step]
        elif choice == 3:
            variables.pop("c", None)
        elif choice == 4:
            shared[2][1].append(step)
        elif choice == 5:
            shared[3].add(step)
        variables["n"] = step
        depth = 1 + (step // 50) % 4
        ret = step if step % 11 == 0 else NO_RET
        frames = frames_for(variables, depth)
        text = delta_enc.snapshot(frames, ret, step == 0)
        full = json.loads(full_enc.snapshot(frames, ret, True))
        data = json.loads(text)
        if step == 0:
            by_fid = {str(f["fid"]): f for f in data["frames"]}
            stack = [f["fid"] for f in data["frames"]]
            heap = dict(data["heap"])
        else:
            stack = apply_delta(by_fid, stack, heap, data)
        assert [by_fid[str(fid)] for fid in stack] == full["frames"], step
        assert heap == full["heap"], step
        zlib.compress(text.encode("ascii"))  # payload is ASCII
