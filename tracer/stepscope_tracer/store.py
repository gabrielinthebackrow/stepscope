"""SQLite trace storage (TDD 4.7). Rows are buffered and written on commit."""
import os
import sqlite3
import threading

SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT, source TEXT);
CREATE TABLE steps(
  idx INTEGER PRIMARY KEY, event INTEGER, file_id INTEGER, line INTEGER,
  depth INTEGER, call_id INTEGER, keyframe INTEGER, data BLOB);
CREATE INDEX steps_line ON steps(file_id, line, idx);
CREATE TABLE output(step INTEGER, stream INTEGER, text TEXT);
CREATE INDEX output_step ON output(step);
CREATE TABLE calls(
  id INTEGER PRIMARY KEY, parent INTEGER, func TEXT, file_id INTEGER,
  line INTEGER, start_step INTEGER, end_step INTEGER, ret TEXT);
CREATE INDEX calls_parent ON calls(parent, id);
CREATE TABLE exceptions(
  step INTEGER, type TEXT, message TEXT, traceback TEXT, caught INTEGER, origin INTEGER);
CREATE INDEX exceptions_step ON exceptions(step);
CREATE INDEX exceptions_origin ON exceptions(origin);
"""

# Longest text of one stored output row: a step can have many rows (TDD 4.7).
ROW_CHARS = 16_384

# First line of a traceback stored as a segment: the rest is the frame lines new at that row.
SEGMENT_MARK = "\x1eSEGMENT\n"
# Groups of exception rows whose last frames are kept to store the next row as a segment.
GROUPS_KEPT = 64

# Buffer name -> statement. Order matters: calls are inserted before they are ended.
WRITES = (
    ("files", "INSERT INTO files VALUES (?,?,?)"),
    ("steps", "INSERT INTO steps VALUES (?,?,?,?,?,?,?,?)"),
    ("output", "INSERT INTO output VALUES (?,?,?)"),
    ("calls", "INSERT INTO calls VALUES (?,?,?,?,?,?,NULL,NULL)"),
    ("call_ends", "UPDATE calls SET end_step=?, ret=? WHERE id=?"),
    ("exceptions",
     "INSERT INTO exceptions(rowid, step, type, message, traceback, caught, origin) VALUES (?,?,?,?,?,0,?)"),
    ("caught_updates", "UPDATE exceptions SET caught=? WHERE rowid=?"),
)


def clean(text):
    """Text SQLite can store: lone surrogates (valid in Python output) are escaped."""
    try:
        text.encode("utf-8")
        return text
    except UnicodeEncodeError:
        return text.encode("utf-8", "backslashreplace").decode("utf-8")


class Store:
    """Buffered writer. The lock lets the 100 ms committer thread run next to the tracer."""

    def __init__(self, path):
        self.lock = threading.RLock()
        self.step_count = 0
        self.committed = 0  # steps in the last commit that succeeded
        self.exception_count = 0
        self.last_parts = {}  # group -> parts of its last row, oldest group first
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(path + suffix)
            except FileNotFoundError:
                pass
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=OFF")
        self.conn.executescript(SCHEMA)
        for name, _ in WRITES:
            setattr(self, name, [])

    def set_meta(self, key, value):
        with self.lock:
            self.conn.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, str(value)))

    def add_file(self, file_id, path, source):
        with self.lock:
            self.files.append((file_id, path, source))

    def add_step(self, idx, event, file_id, line, depth, call_id, keyframe, data):
        with self.lock:
            self.steps.append((idx, event, file_id, line, depth, call_id, keyframe, data))
            self.step_count += 1

    def add_output(self, step, stream, text):
        # Coalesce consecutive writes of the same step and stream (print writes twice), keeping
        # every row within ROW_CHARS: the last row is filled first, the rest is split in order.
        text = clean(text)
        with self.lock:
            last = self.output[-1] if self.output else None
            if last is not None and last[0] == step and last[1] == stream:
                room = ROW_CHARS - len(last[2])
                last[2] += text[:room]
                text = text[room:]
            for i in range(0, len(text), ROW_CHARS):
                self.output.append([step, stream, text[i:i + ROW_CHARS]])

    def add_call(self, call_id, parent, func, file_id, line, start_step):
        with self.lock:
            self.calls.append((call_id, parent, func, file_id, line, start_step))

    def end_call(self, call_id, end_step, ret):
        with self.lock:
            self.call_ends.append((end_step, ret, call_id))

    def add_exception(self, step, type_name, message, traceback, origin=None, parts=None):
        """Insert an uncaught-by-default row. Returns its id for set_caught.

        origin: id of the first row of the same propagation (the one written where the exception
        was raised). None for that first row: it is its own origin.
        traceback: a function that returns the full text, called only when it is stored.
        parts: (frame lines, last line) of the text. When the last row of the group had the same
        last line and its frames are the end of these, only the new frames are stored, after
        SEGMENT_MARK (TDD 4.7): the text of a deep unwind is stored once, not once per row.
        """
        with self.lock:
            self.exception_count += 1
            row = self.exception_count
            text = self._segment(origin or row, parts) if parts is not None else None
            self.exceptions.append((row, step, type_name, clean(message), clean(text or traceback()), origin or row))
            return row

    def _segment(self, group, parts):
        """The segment text of a row that extends the last row of its group, else None."""
        frames, tail = parts
        last = self.last_parts.pop(group, None)
        self.last_parts[group] = parts
        if len(self.last_parts) > GROUPS_KEPT:
            del self.last_parts[next(iter(self.last_parts))]  # the oldest group: its next row is stored whole
        if last is None or last[1] != tail or not last[0] or len(frames) <= len(last[0]):
            return None
        if frames[len(frames) - len(last[0]):] != last[0]:
            return None
        return SEGMENT_MARK + "".join(frames[:len(frames) - len(last[0])])

    def set_caught(self, row_ids, value):
        with self.lock:
            self.caught_updates.extend((value, r) for r in row_ids)

    def dirty(self):
        return any(getattr(self, name) for name, _ in WRITES)

    def commit(self):
        with self.lock:
            try:
                for name, sql in WRITES:
                    rows = getattr(self, name)
                    if rows:
                        self.conn.executemany(sql, rows)
                        setattr(self, name, [])
                self.conn.commit()
            except sqlite3.Error:
                self.conn.rollback()  # a half-written batch must not become visible
                raise
            self.committed = self.step_count

    def close(self):
        with self.lock:
            self.commit()
            self.conn.close()
