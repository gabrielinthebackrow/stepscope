"""Rebuild the full state of any step from keyframe + deltas (TDD 4.7).

This is the reference implementation the frontend reconstruction is checked against.
State shape: {"frames": [frame, ...], "heap": {"<oid>": object, ...}} exactly like a keyframe.
"""
import itertools
import json
import sqlite3
import zlib

EVENTS = {"call": 0, "line": 1, "return": 2, "exception": 3, "uncaught": 4}


def decode(blob):
    return json.loads(zlib.decompress(blob))


def apply_delta(frames_by_fid, stack, heap, delta):
    """Apply one delta in place. Returns the new stack (list of fids)."""
    if "frames" in delta:
        stack = delta["frames"]
    frames_by_fid.update(delta.get("fset", {}))
    heap.update(delta.get("hset", {}))
    for oid in delta.get("hdel", []):
        del heap[str(oid)]
    return stack


def rebuild(data_of, keyframe_idx, idx):
    """State at idx: the keyframe at keyframe_idx plus the deltas after it.

    data_of(i) returns the decoded data payload of step i.
    """
    key = data_of(keyframe_idx)
    frames_by_fid = {str(f["fid"]): f for f in key["frames"]}
    stack = [f["fid"] for f in key["frames"]]
    heap = dict(key["heap"])
    for i in range(keyframe_idx + 1, idx + 1):
        stack = apply_delta(frames_by_fid, stack, heap, data_of(i))
    return {"frames": [frames_by_fid[str(fid)] for fid in stack], "heap": heap}


SEGMENT_MARK = "\x1eSEGMENT\n"
TRACEBACK_HEADER = "Traceback (most recent call last):\n"


def text_lines(text):
    return [line + "\n" for line in text.split("\n")[:-1]]


def join_segments(base, segments):
    """The traceback of a row that follows the whole text `base` with `segments` (oldest first): each
    segment goes in front of the frames so far, then a line that repeats is collapsed after three."""
    frames = [line for segment in reversed(segments) for line in text_lines(segment)]
    header = TRACEBACK_HEADER if base.startswith(TRACEBACK_HEADER) else ""
    rest = text_lines(base[len(header):])
    i = 0
    while i < len(rest):
        line = rest[i]
        if line.startswith('  File "'):
            frames.append(line)
        elif line.startswith("  [Previous line repeated ") and frames:
            frames.extend([frames[-1]] * int(line.split()[3]))
        else:
            break
        i += 1
    out = [header]
    for line, run in itertools.groupby(frames):
        count = len(list(run))
        out.append(line * min(count, 3))
        if count > 3:
            out.append("  [Previous line repeated %d more time%s]\n" % (count - 3, "" if count == 4 else "s"))
    return "".join(out + rest[i:])


class Trace:
    def __init__(self, db_path):
        self.db = sqlite3.connect("file:%s?mode=ro" % db_path, uri=True)

    def close(self):
        self.db.close()

    def meta(self):
        return dict(self.db.execute("SELECT key, value FROM meta"))

    def count(self):
        return self.db.execute("SELECT COUNT(*) FROM steps").fetchone()[0]

    def row(self, idx):
        cols = ("idx", "event", "file_id", "line", "depth", "call_id", "keyframe")
        r = self.db.execute("SELECT %s FROM steps WHERE idx=?" % ",".join(cols), (idx,)).fetchone()
        return dict(zip(cols, r))

    def rows(self):
        return [self.row(i) for i in range(self.count())]

    def data(self, idx):
        return decode(self.db.execute("SELECT data FROM steps WHERE idx=?", (idx,)).fetchone()[0])

    def state(self, idx):
        """Full state at step idx from the nearest keyframe at or before it."""
        start = self.db.execute(
            "SELECT MAX(idx) FROM steps WHERE keyframe=1 AND idx<=?", (idx,)).fetchone()[0]
        return rebuild(self.data, start, idx)

    def output(self, upto=None):
        """[(step, stream, text)] up to and including step upto."""
        if upto is None:
            q, args = "SELECT step, stream, text FROM output ORDER BY rowid", ()
        else:
            q, args = "SELECT step, stream, text FROM output WHERE step<=? ORDER BY rowid", (upto,)
        return self.db.execute(q, args).fetchall()

    def calls(self):
        cols = ("id", "parent", "func", "file_id", "line", "start_step", "end_step", "ret")
        return [dict(zip(cols, r)) for r in self.db.execute("SELECT %s FROM calls ORDER BY id" % ",".join(cols))]

    def exceptions(self):
        cols = ("step", "type", "message", "traceback", "caught", "origin")
        # `origin` is stored as the id of the first row of the propagation; the step is what is exposed.
        q = ("SELECT e.step, e.type, e.message, e.traceback, e.caught, o.step, e.origin FROM exceptions e "
             "JOIN exceptions o ON o.rowid = e.origin ORDER BY e.rowid")
        rows, groups = [], {}
        for *row, group in self.db.execute(q):
            row = dict(zip(cols, row))
            # As the reader does (TDD 4.7): segments are joined onto the last row of the group stored whole.
            if row["traceback"].startswith(SEGMENT_MARK):
                groups[group][1].append(row["traceback"][len(SEGMENT_MARK):])
                row["traceback"] = join_segments(*groups[group])
            else:
                groups[group] = (row["traceback"], [])
            rows.append(row)
        return rows

    def stored_tracebacks(self):
        """The traceback column as stored (segments not joined), in row order."""
        return [t for (t,) in self.db.execute("SELECT traceback FROM exceptions ORDER BY rowid")]

    def files(self):
        rows = self.db.execute("SELECT id, path, source FROM files ORDER BY id")
        return [dict(id=r[0], path=r[1], source=r[2]) for r in rows]

    def steps_at(self, line, event=None, file_id=None):
        """Indexes of the steps at a source line (optionally of one event kind)."""
        out = []
        for r in self.rows():
            if r["line"] == line and (event is None or r["event"] == EVENTS[event]) \
                    and (file_id is None or r["file_id"] == file_id):
                out.append(r["idx"])
        return out


def var(state, name, frame=-1):
    """Value of a variable in a frame of the state (default: current frame)."""
    return state["frames"][frame]["vars"][name]


def deref(state, value):
    """Heap object behind a {"r": oid} value, or the inline {"v": ...} value itself."""
    return state["heap"][str(value["r"])] if "r" in value else value
