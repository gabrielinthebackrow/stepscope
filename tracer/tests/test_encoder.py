"""Delta encoding checked against full keyframes, without a subprocess."""
import gc
import json
import os
import random
import sys
import time
import zlib
from collections import OrderedDict

import pytest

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
        full_enc.cache.clear()  # the reference must not share the caches under test
        full_enc.mcache.clear()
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


class Node:
    deleted = 0

    def __init__(self):
        self.prev = self.next = None

    def __del__(self):
        Node.deleted += 1


def doubly_linked(n):
    nodes = [Node() for _ in range(n)]
    for a, b in zip(nodes, nodes[1:]):
        a.next, b.prev = b, a
    return nodes[0]


def test_garbage_cycles_larger_than_one_chunk_or_budget_are_released():
    for n in (400, 3000):
        Node.deleted = 0
        enc = Encoder(100, False, False, lambda path: True)
        head = doubly_linked(n)
        for _ in range(3):
            enc.snapshot(frames_for({"head": head}, 1), NO_RET, False)
        head = None
        for _ in range(4000):
            enc.snapshot(frames_for({}, 1), NO_RET, False)
        gc.collect()
        assert Node.deleted == n, n


def test_one_snapshot_does_a_bounded_amount_of_sweep_work():
    enc = Encoder(600, False, False, lambda path: True)
    keep = [[0] * 9000 for _ in range(1000)]
    enc.snapshot(frames_for({"lists": keep}, 1), NO_RET, False)
    slowest = total = 0
    for _ in range(10000):
        start = time.perf_counter()
        enc.snapshot(frames_for({"n": 1}, 1), NO_RET, False)
        took = time.perf_counter() - start
        slowest, total = max(slowest, took), total + took
    assert len(keep) == 1000
    # measured: 3 ms with the work limits, 270 ms without them
    assert slowest < 0.05 and total < 3


def test_snapshot_cost_stays_bounded_with_many_retained_objects():
    enc = Encoder(50000, False, False, lambda path: True)
    keep = [[i] for i in range(50000)]
    enc.snapshot(frames_for({"lists": keep}, 1), NO_RET, False)
    enc.snapshot(frames_for({"n": 1}, 1), NO_RET, False)  # the step that hides them: linear, once
    slowest = 0
    for _ in range(3000):
        # CPU time of this thread: a descheduled process on a loaded host does not count
        start = time.thread_time()
        enc.snapshot(frames_for({"n": 1}, 1), NO_RET, False)
        slowest = max(slowest, time.thread_time() - start)
    assert len(keep) == 50000
    # measured: 2 ms with the chunk limit, 60 ms without it (the full sweeps are rare, so
    # the median and the total cannot see them: only the slowest snapshot does)
    assert slowest < 0.02


def test_sweep_work_stays_bounded_when_objects_point_back_at_a_long_container():
    enc = Encoder(100, False, False, lambda path: True)
    graph = Graph()
    graph.nodes = [Member(graph) for _ in range(9000)]
    total = 0
    for _ in range(600):
        member = Member(graph)  # shown for a step, then only the long list holds it
        graph.nodes.append(member)
        start = time.perf_counter()
        enc.snapshot(frames_for({"g": graph, "m": member}, 1), NO_RET, False)
        member = None
        enc.snapshot(frames_for({"g": graph}, 1), NO_RET, False)
        total += time.perf_counter() - start
    # measured: 0.3 s with the work limits, 10 s without them
    assert total < 3


class Graph:
    pass


def test_garbage_cycles_beyond_the_first_work_limit_and_through_long_lists_are_released():
    Node.deleted = 0
    enc = Encoder(100, False, False, lambda path: True)
    head = doubly_linked(12000)
    graph = Graph()
    graph.nodes = [Member(graph) for _ in range(12000)]  # a list longer than SWEEP_ITEMS
    for _ in range(3):
        enc.snapshot(frames_for({"head": head, "g": graph}, 1), NO_RET, False)
    head = graph = None
    for _ in range(12000):
        enc.snapshot(frames_for({}, 1), NO_RET, False)
    gc.collect()
    assert Node.deleted == 12000
    assert not [o for o in gc.get_objects() if type(o) is Member]


class Member:
    def __init__(self, graph):
        self.graph = graph


def test_integral_floats_are_tagged_so_json_cannot_turn_them_into_ints():
    enc = Encoder(100, False, False, lambda path: False)
    assert enc.value(5.0) == {"v": 5.0, "t": "float"}
    assert enc.value(-0.0) == {"v": -0.0, "t": "float"}
    assert enc.value(1e20) == {"v": 1e20, "t": "float"}
    assert enc.value(2.5) == {"v": 2.5}
    assert enc.value(5) == {"v": 5}
    assert enc.value(float("inf")) == {"f": "inf"}


class Gone:
    freed_at = None
    step = 0

    def __del__(self):
        Gone.freed_at = Gone.step


class ListSub(list):
    pass


class DictSub(dict):
    pass


def hidden_item_program(make, container=list, each_step=None):
    """The program: a displayed container of 150 items, `make()` added as item 151 and named by a
    variable, the name dropped, 150 steps of other work, then big.clear() and one more line.
    1,000 long lists that left the display keep the periodic sweep busy (TDD 4.5).
    Returns the step of the line after the clear."""
    enc = Encoder(100, False, False, lambda path: True)
    mapping = issubclass(container, dict)
    big = container((i, i) for i in range(150)) if mapping else container(range(150))
    lists = [[0] * 9000 for _ in range(1000)]
    values = {"big": big, "obj": make(), "lists": lists}
    if mapping:
        big["obj"] = values["obj"]
    else:
        big.append(values["obj"])
    step = 0
    for line in ["append", "drop the name"] + ["work"] * 150 + ["clear", "after"]:
        if line == "drop the name":
            del values["obj"], values["lists"]
        elif line == "clear":
            big.clear()
        Gone.step = step
        enc.snapshot(frames_for(values, 1), NO_RET, False)
        if each_step is not None:
            each_step(step)
        step += 1
    return step - 1


@pytest.mark.parametrize("container", [list, ListSub, dict, DictSub, OrderedDict])
def test_an_object_hidden_past_the_preview_dies_with_the_clear_of_its_container(container):
    Gone.freed_at = None
    after = hidden_item_program(Gone, container)
    # Natively `gone` is printed by big.clear(); here no later than one step after the line after it.
    assert Gone.freed_at is not None and Gone.freed_at <= after + 1


@pytest.mark.parametrize("container", [list, ListSub, OrderedDict])
def test_a_temporary_directory_hidden_past_the_preview_is_removed_with_the_clear_of_its_container(container):
    import tempfile
    paths = []

    def make():
        d = tempfile.TemporaryDirectory()
        paths.append(d.name)
        return d

    removed_at = []

    def each_step(step):
        if not removed_at and not os.path.exists(paths[0]):
            removed_at.append(step)

    after = hidden_item_program(make, container, each_step)
    assert removed_at and removed_at[0] <= after + 1


def count_free_unheld(enc):
    calls = []
    original = enc._free_unheld
    enc._free_unheld = lambda: calls.append(1) or original()
    return calls


def retained_lists(enc, values):
    """Shows 1,000 lists as variables for a step, then hides them: they are retained, and the steps
    that are young (rechecked every step) have passed."""
    keep = [[0] for _ in range(1000)]
    values.update({"k%d" % i: k for i, k in enumerate(keep)})
    enc.snapshot(frames_for(values, 1), NO_RET, False)
    for i in range(1000):
        del values["k%d" % i]
    for _ in range(20):
        enc.snapshot(frames_for(values, 1), NO_RET, False)
    assert len(enc.retained) >= 1000
    return keep


def test_growing_a_long_container_never_looks_at_the_retained_entries():
    enc = Encoder(100, False, False, lambda path: True)
    grow = list(range(150))
    values = {"grow": grow}
    keep = retained_lists(enc, values)
    calls = count_free_unheld(enc)
    for i in range(2000):
        grow.append(i)
        enc.snapshot(frames_for(values, 1), NO_RET, False)
    assert len(calls) == 0
    assert len(keep) == 1000


def test_a_long_container_that_shrinks_at_every_step_costs_a_bounded_amount():
    enc = Encoder(100, False, False, lambda path: True)
    stack = list(range(2000))
    values = {"stack": stack}
    keep = retained_lists(enc, values)
    calls = count_free_unheld(enc)
    for _ in range(1000):
        stack.pop()
        enc.snapshot(frames_for(values, 1), NO_RET, False)
    # one look at 1,000 entries per 1,000 // SWEEP_RATE steps: about 32 in all, not 1,000
    assert 1 <= len(calls) <= 40, len(calls)
    assert len(keep) == 1000
