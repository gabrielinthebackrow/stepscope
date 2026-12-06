//! Read-only queries on the trace database (TDD 4.7, 5.1). The tracer writes the same file in
//! WAL mode, so each query opens its own read-only connection. `n` is the number of readable
//! steps (the last `progress`): nothing at or past it is ever returned (docs/ipc.md).
use std::collections::HashMap;
use std::fmt::Display;
use std::io::Read;
use std::path::Path;

use flate2::read::ZlibDecoder;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub type Res<T> = Result<T, String>;

/// Page size cap of `get_output` and `get_calls`.
const MAX_PAGE: u64 = 10_000;

fn err(e: impl Display) -> String {
    e.to_string()
}

/// `None` while nothing is readable: the file may not exist yet and is not touched.
fn open(db: &Path, n: u64) -> Res<Option<Connection>> {
    if n == 0 || !db.exists() {
        return Ok(None);
    }
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(err)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(err)?;
    Ok(Some(conn))
}

/// Number of steps in the database: commits are atomic and in order, so these are exactly the
/// steps `0..count`, whatever the tracer announced. Errors when the file cannot be read.
pub fn committed_steps(db: &Path) -> Res<u64> {
    if !db.exists() {
        return Err("no trace file".into());
    }
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(err)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(err)?;
    conn.query_row("SELECT COALESCE(MAX(idx) + 1, 0) FROM steps", [], |r| {
        r.get(0)
    })
    .map_err(err)
}

#[derive(Serialize)]
pub struct StepRecord {
    idx: u64,
    event: u8,
    file_id: i64,
    line: i64,
    depth: u64,
    call_id: u64,
    keyframe: bool,
    data: Box<RawValue>,
}

#[derive(Serialize)]
pub struct StepBatch {
    keyframe_idx: u64,
    steps: Vec<StepRecord>,
}

fn inflate(blob: &[u8]) -> Res<Box<RawValue>> {
    let mut text = String::new();
    ZlibDecoder::new(blob)
        .read_to_string(&mut text)
        .map_err(err)?;
    RawValue::from_string(text).map_err(err)
}

/// Steps `[from, to)` preceded by the keyframe at or before `from` and every step in between.
pub fn get_steps(db: &Path, n: u64, from: u64, to: u64) -> Res<StepBatch> {
    if from >= to || from >= n {
        return Err(format!(
            "invalid step range {from}..{to} with {n} readable steps"
        ));
    }
    let to = to.min(n);
    let conn = open(db, n)?.ok_or("no readable steps")?;
    let keyframe_idx: u64 = conn
        .query_row(
            "SELECT idx FROM steps WHERE idx <= ?1 AND keyframe = 1 ORDER BY idx DESC LIMIT 1",
            [from],
            |r| r.get(0),
        )
        .map_err(err)?;
    let mut stmt = conn
        .prepare(
            "SELECT idx, event, file_id, line, depth, call_id, keyframe, data FROM steps
             WHERE idx >= ?1 AND idx < ?2 ORDER BY idx",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([keyframe_idx, to], |r| {
            let data = inflate(r.get_ref(7)?.as_blob()?).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Blob, e.into())
            })?;
            Ok(StepRecord {
                idx: r.get(0)?,
                event: r.get(1)?,
                file_id: r.get(2)?,
                line: r.get(3)?,
                depth: r.get(4)?,
                call_id: r.get(5)?,
                keyframe: r.get(6)?,
                data,
            })
        })
        .map_err(err)?;
    let steps: Vec<StepRecord> = rows.collect::<Result<_, _>>().map_err(err)?;
    // A short or gapped batch would silently break the state reconstruction.
    let complete =
        steps.len() as u64 == to - keyframe_idx && steps.last().is_some_and(|s| s.idx == to - 1);
    if !complete {
        return Err(format!(
            "the trace is incomplete: steps {keyframe_idx}..{to} requested, {} found",
            steps.len()
        ));
    }
    Ok(StepBatch {
        keyframe_idx,
        steps,
    })
}

#[derive(Serialize)]
pub struct OutputChunk {
    step: u64,
    stream: u8,
    text: String,
}

#[derive(Serialize)]
pub struct OutputPage {
    chunks: Vec<OutputChunk>,
    total: u64,
}

pub fn get_output(db: &Path, n: u64, upto: u64, offset: u64, limit: u64) -> Res<OutputPage> {
    let Some(conn) = open(db, n)? else {
        return Ok(OutputPage {
            chunks: vec![],
            total: 0,
        });
    };
    let upto = upto.min(n - 1);
    // One read transaction: the writer can append to a readable step between two statements.
    let conn = conn.unchecked_transaction().map_err(err)?;
    let total = conn
        .query_row(
            "SELECT COUNT(*) FROM output WHERE step <= ?1",
            [upto],
            |r| r.get(0),
        )
        .map_err(err)?;
    let mut stmt = conn
        .prepare("SELECT step, stream, text FROM output WHERE step <= ?1 ORDER BY rowid LIMIT ?2 OFFSET ?3")
        .map_err(err)?;
    let chunks = stmt
        .query_map([upto, limit.min(MAX_PAGE), offset], |r| {
            Ok(OutputChunk {
                step: r.get(0)?,
                stream: r.get(1)?,
                text: r.get(2)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(OutputPage { chunks, total })
}

#[derive(Serialize, Clone, Copy, Default, Debug, PartialEq)]
pub struct TimelineBucket {
    max_depth: u64,
    /// A step of the bucket has event 3 or 4 (caught or not).
    exception: bool,
    /// A step of the final uncaught propagation is in the bucket. False while the run is live.
    uncaught: bool,
    output: bool,
    call: bool,
    /// A requested breakpoint line ran in the bucket. Present only when breakpoints were asked.
    #[serde(skip_serializing_if = "Option::is_none")]
    breakpoint: Option<bool>,
}

#[derive(Serialize)]
pub struct Timeline {
    steps: u64,
    buckets: Vec<TimelineBucket>,
}

const EXCEPTION: u8 = 1;
const CALL: u8 = 2;
const OUTPUT: u8 = 4;
/// The step is the last one of a run that ended with an uncaught exception (event 4).
const FINAL: u8 = 8;

/// What the timeline needs of each readable step (5 bytes per step), kept per run and extended
/// with the steps and output rows that are new, so a refresh never rescans the trace.
#[derive(Default)]
pub struct TimelineCache {
    depth: Vec<u32>,
    flags: Vec<u8>,
    /// Output rows up to this rowid are in `flags`. Rows are appended with a step that never
    /// decreases, so the first row of an unreadable step ends a pass.
    output_rowid: i64,
    /// Steps of the rows that were never caught, kept once the last step is event 4 and its row is
    /// in: until then `exceptions.caught` still changes, so it cannot be kept per step.
    uncaught: Option<Vec<u64>>,
}

impl TimelineCache {
    fn extend(&mut self, conn: &Connection, n: u64) -> Res<()> {
        let have = self.depth.len() as u64;
        let mut stmt = conn
            .prepare(
                "SELECT idx, event, depth FROM steps WHERE idx >= ?1 AND idx < ?2 ORDER BY idx",
            )
            .map_err(err)?;
        let mut rows = stmt.query([have, n]).map_err(err)?;
        while let Some(r) = rows.next().map_err(err)? {
            let (idx, event, depth): (u64, u8, u32) = (
                r.get(0).map_err(err)?,
                r.get(1).map_err(err)?,
                r.get(2).map_err(err)?,
            );
            if idx != self.depth.len() as u64 {
                return Err(format!(
                    "the trace is incomplete: step {} is missing",
                    self.depth.len()
                ));
            }
            self.depth.push(depth);
            self.flags.push(match event {
                0 => CALL,
                3 => EXCEPTION,
                4 => EXCEPTION | FINAL,
                _ => 0,
            });
        }
        if (self.depth.len() as u64) < n {
            return Err(format!(
                "the trace is incomplete: step {} is missing",
                self.depth.len()
            ));
        }
        let mut stmt = conn
            .prepare("SELECT rowid, step FROM output WHERE rowid > ?1 ORDER BY rowid")
            .map_err(err)?;
        let mut rows = stmt.query([self.output_rowid]).map_err(err)?;
        while let Some(r) = rows.next().map_err(err)? {
            let step: u64 = r.get(1).map_err(err)?;
            if step >= n {
                break;
            }
            self.flags[step as usize] |= OUTPUT;
            self.output_rowid = r.get(0).map_err(err)?;
        }
        Ok(())
    }
}

/// Start of bucket `i` of `nb` over `n` steps.
fn bucket_start(i: u64, n: u64, nb: u64) -> u64 {
    (i as u128 * n as u128 / nb as u128) as u64
}

/// Bucket that holds step `idx`: the last `i` with `bucket_start(i) <= idx`.
pub fn bucket_of(idx: u64, n: u64, nb: u64) -> usize {
    let mut i = (idx as u128 * nb as u128 / n as u128) as u64;
    while i + 1 < nb && bucket_start(i + 1, n, nb) <= idx {
        i += 1;
    }
    while bucket_start(i, n, nb) > idx {
        i -= 1;
    }
    i as usize
}

/// For each bucket: does a line event at one of `breakpoints` fall in it. One index seek per
/// bucket that has a hit, not per hit.
fn breakpoint_hits(
    conn: &Connection,
    n: u64,
    nb: u64,
    breakpoints: &[SourceLine],
) -> Res<Vec<bool>> {
    let mut hits = vec![false; nb as usize];
    let mut stmt = conn
        .prepare(
            "SELECT idx FROM steps WHERE file_id = ?1 AND line = ?2 AND event = 1
             AND idx >= ?3 AND idx < ?4 ORDER BY idx LIMIT 1",
        )
        .map_err(err)?;
    for at in breakpoints {
        let mut pos = 0;
        while pos < n {
            let found: Option<u64> = stmt
                .query_row(rusqlite::params![at.file_id, at.line, pos, n], |r| r.get(0))
                .optional()
                .map_err(err)?;
            let Some(idx) = found else { break };
            let bucket = bucket_of(idx, n, nb);
            hits[bucket] = true;
            pos = bucket_start(bucket as u64 + 1, n, nb);
        }
    }
    Ok(hits)
}

/// `exception_done` is true once the run ended with `done(exception)`: only then are the exception
/// rows reported as uncaught (the tracer writes the final event before the exit handlers run).
/// `breakpoints` is `None` to leave the `breakpoint` flags out of the buckets.
pub fn get_timeline(
    db: &Path,
    n: u64,
    exception_done: bool,
    buckets: u64,
    breakpoints: Option<&[SourceLine]>,
    cache: &mut TimelineCache,
) -> Res<Timeline> {
    if buckets == 0 {
        return Err("buckets must be greater than 0".into());
    }
    let Some(conn) = open(db, n)? else {
        return Ok(Timeline {
            steps: 0,
            buckets: vec![],
        });
    };
    let nb = buckets.min(n);
    cache.extend(&conn, n)?;
    let mut uncaught_now = vec![];
    if exception_done && cache.uncaught.is_none() && cache.flags[n as usize - 1] & FINAL != 0 {
        let mut stmt = conn
            .prepare("SELECT step FROM exceptions WHERE caught = 0 AND step < ?1")
            .map_err(err)?;
        let steps: Vec<u64> = stmt
            .query_map([n], |r| r.get(0))
            .map_err(err)?
            .collect::<Result<_, _>>()
            .map_err(err)?;
        // The tracer commits the event 4 step before it inserts its row, so the rows can be short
        // of the last one for a moment: keep them only once that row is in.
        if steps.contains(&(n - 1)) {
            cache.uncaught = Some(steps);
        } else {
            uncaught_now = steps;
        }
    }
    let mut uncaught = vec![false; nb as usize];
    // A cache reused with a smaller `n` can hold steps the request does not cover.
    if exception_done {
        for &step in cache.uncaught.iter().flatten().chain(&uncaught_now) {
            if step < n {
                uncaught[bucket_of(step, n, nb)] = true;
            }
        }
    }
    let hits = breakpoints
        .map(|b| breakpoint_hits(&conn, n, nb, b))
        .transpose()?;
    let mut out = Vec::with_capacity(nb as usize);
    for i in 0..nb {
        let range = bucket_start(i, n, nb) as usize..bucket_start(i + 1, n, nb) as usize;
        let flags = cache.flags[range.clone()].iter().fold(0, |a, f| a | f);
        out.push(TimelineBucket {
            max_depth: cache.depth[range].iter().copied().max().unwrap_or(0) as u64,
            exception: flags & EXCEPTION != 0,
            uncaught: uncaught[i as usize],
            output: flags & OUTPUT != 0,
            call: flags & CALL != 0,
            breakpoint: hits.as_ref().map(|h| h[i as usize]),
        });
    }
    Ok(Timeline {
        steps: n,
        buckets: out,
    })
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Next,
    Prev,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
pub struct SourceLine {
    pub file_id: i64,
    pub line: i64,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FindQuery {
    Line {
        direction: Direction,
        file_id: i64,
        line: i64,
        from: u64,
    },
    Breakpoint {
        direction: Direction,
        breakpoints: Vec<SourceLine>,
        from: u64,
    },
    StepOver {
        from: u64,
    },
    StepOut {
        from: u64,
    },
}

/// Nearest line event (event 1) at `at` after (`Next`) or before (`Prev`) `from`.
fn find_line(
    conn: &Connection,
    n: u64,
    dir: Direction,
    at: SourceLine,
    from: u64,
) -> Res<Option<u64>> {
    let sql = match dir {
        Direction::Next => {
            "SELECT idx FROM steps WHERE file_id = ?1 AND line = ?2 AND event = 1 AND idx > ?3 AND idx < ?4
             ORDER BY idx LIMIT 1"
        }
        Direction::Prev => {
            "SELECT idx FROM steps WHERE file_id = ?1 AND line = ?2 AND event = 1 AND idx < ?3 AND idx < ?4
             ORDER BY idx DESC LIMIT 1"
        }
    };
    conn.query_row(sql, rusqlite::params![at.file_id, at.line, from, n], |r| {
        r.get(0)
    })
    .optional()
    .map_err(err)
}

/// First step after `from` whose depth is at most (`inclusive`) or below the depth of `from`.
fn find_depth(conn: &Connection, n: u64, from: u64, inclusive: bool) -> Res<Option<u64>> {
    let depth: Option<i64> = conn
        .query_row(
            "SELECT depth FROM steps WHERE idx = ?1 AND idx < ?2",
            [from, n],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let Some(depth) = depth else { return Ok(None) };
    // Depth is at least 1, so nothing can be shallower than a module-level step.
    if !inclusive && depth <= 1 {
        return Ok(None);
    }
    conn.query_row(
        "SELECT idx FROM steps WHERE idx > ?1 AND idx < ?2 AND depth <= ?3 ORDER BY idx LIMIT 1",
        rusqlite::params![from, n, if inclusive { depth } else { depth - 1 }],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)
}

pub fn find_step(db: &Path, n: u64, query: &FindQuery) -> Res<Option<u64>> {
    let Some(conn) = open(db, n)? else {
        return Ok(None);
    };
    match *query {
        FindQuery::Line {
            direction,
            file_id,
            line,
            from,
        } => find_line(&conn, n, direction, SourceLine { file_id, line }, from),
        FindQuery::Breakpoint {
            direction,
            ref breakpoints,
            from,
        } => {
            let mut best: Option<u64> = None;
            for &at in breakpoints {
                if let Some(idx) = find_line(&conn, n, direction, at, from)? {
                    best = Some(match (best, direction) {
                        (None, _) => idx,
                        (Some(b), Direction::Next) => b.min(idx),
                        (Some(b), Direction::Prev) => b.max(idx),
                    });
                }
            }
            Ok(best)
        }
        FindQuery::StepOver { from } => find_depth(&conn, n, from, true),
        FindQuery::StepOut { from } => find_depth(&conn, n, from, false),
    }
}

#[derive(Serialize)]
pub struct CallRow {
    id: u64,
    parent: u64,
    func: String,
    file_id: i64,
    line: i64,
    start_step: u64,
    end_step: Option<u64>,
    ret: Option<String>,
    child_count: u64,
}

#[derive(Serialize)]
pub struct CallsPage {
    calls: Vec<CallRow>,
    total: u64,
}

pub fn get_calls(db: &Path, n: u64, parent: u64, offset: u64, limit: u64) -> Res<CallsPage> {
    let Some(conn) = open(db, n)? else {
        return Ok(CallsPage {
            calls: vec![],
            total: 0,
        });
    };
    let total = conn
        .query_row(
            "SELECT COUNT(*) FROM calls WHERE parent = ?1 AND start_step < ?2",
            [parent, n],
            |r| r.get(0),
        )
        .map_err(err)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, parent, func, file_id, line, start_step, end_step, ret,
                    (SELECT COUNT(*) FROM calls c WHERE c.parent = calls.id AND c.start_step < ?2)
             FROM calls WHERE parent = ?1 AND start_step < ?2 ORDER BY id LIMIT ?3 OFFSET ?4",
        )
        .map_err(err)?;
    let calls = stmt
        .query_map([parent, n, limit.min(MAX_PAGE), offset], |r| {
            Ok(CallRow {
                id: r.get(0)?,
                parent: r.get(1)?,
                func: r.get(2)?,
                file_id: r.get(3)?,
                line: r.get(4)?,
                start_step: r.get(5)?,
                end_step: r.get(6)?,
                ret: r.get(7)?,
                child_count: r.get(8)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(CallsPage { calls, total })
}

/// One call on the path to a call: `offset` is its position among the children of `parent`.
#[derive(Serialize)]
pub struct CallStep {
    id: u64,
    parent: u64,
    offset: u64,
}

/// The calls from the root to `call_id`, each with the `get_calls` offset that shows it. Empty for
/// an id that is not a readable call (unknown, or the id of a module scope frame).
pub fn locate_call(db: &Path, n: u64, call_id: u64) -> Res<Vec<CallStep>> {
    let Some(conn) = open(db, n)? else {
        return Ok(vec![]);
    };
    let mut stmt = conn
        .prepare(
            "WITH RECURSIVE up(id, parent, depth) AS (
                SELECT id, parent, 0 FROM calls WHERE id = ?1 AND start_step < ?2
                UNION ALL
                SELECT c.id, c.parent, up.depth + 1 FROM calls c JOIN up ON c.id = up.parent
                WHERE c.start_step < ?2
             )
             SELECT id, parent,
                    (SELECT COUNT(*) FROM calls s
                     WHERE s.parent = up.parent AND s.id < up.id AND s.start_step < ?2)
             FROM up ORDER BY depth DESC",
        )
        .map_err(err)?;
    let path = stmt
        .query_map([call_id, n], |r| {
            Ok(CallStep {
                id: r.get(0)?,
                parent: r.get(1)?,
                offset: r.get(2)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(path)
}

#[derive(Serialize)]
pub struct ExceptionRow {
    step: u64,
    r#type: String,
    message: String,
    traceback: String,
    caught: bool,
    /// Step where the exception of this row was raised: the same for every row of one propagation.
    origin: u64,
}

/// First line of a traceback stored as a segment (TDD 4.7): the rest of the text is the frame
/// lines that are new at that row, outermost first. Any other text is a whole traceback.
const SEGMENT_MARK: &str = "\x1eSEGMENT\n";
const TRACEBACK_HEADER: &str = "Traceback (most recent call last):\n";
const FRAME_PREFIX: &str = "  File \"";
const REPEAT_PREFIX: &str = "  [Previous line repeated ";
/// As CPython: a line that repeats is shown this many times, then counted.
const REPEAT_SHOWN: usize = 3;

/// The traceback of a row that follows `base` (the last row of its group stored whole, or "")
/// with `segments` (the texts after the marker, oldest first): each segment goes in front of the
/// frames so far. Runs of equal frame lines are collapsed again as the tracer does.
fn join_segments(base: &str, segments: &[&str]) -> String {
    let mut frames: Vec<&str> = segments
        .iter()
        .rev()
        .flat_map(|s| s.split_inclusive('\n'))
        .collect();
    let (header, mut rest) = match base.strip_prefix(TRACEBACK_HEADER) {
        Some(rest) => (TRACEBACK_HEADER, rest),
        None => ("", base),
    };
    while let Some(end) = rest.find('\n') {
        let (line, after) = (&rest[..=end], &rest[end + 1..]);
        if line.starts_with(FRAME_PREFIX) {
            frames.push(line);
        } else if let Some(more) = line
            .strip_prefix(REPEAT_PREFIX)
            .and_then(|s| s.split(' ').next())
            .and_then(|s| s.parse::<usize>().ok())
            .filter(|_| !frames.is_empty())
        {
            frames.extend(std::iter::repeat_n(frames[frames.len() - 1], more));
        } else {
            break;
        }
        rest = after;
    }
    let mut out = String::from(header);
    let mut i = 0;
    while i < frames.len() {
        let run = frames[i..].iter().take_while(|f| **f == frames[i]).count();
        for _ in 0..run.min(REPEAT_SHOWN) {
            out.push_str(frames[i]);
        }
        if run > REPEAT_SHOWN {
            let more = run - REPEAT_SHOWN;
            let s = if more == 1 { "" } else { "s" };
            out.push_str(&format!("{REPEAT_PREFIX}{more} more time{s}]\n"));
        }
        i += run;
    }
    out.push_str(rest);
    out
}

pub fn get_exceptions(db: &Path, n: u64) -> Res<Vec<ExceptionRow>> {
    let Some(conn) = open(db, n)? else {
        return Ok(vec![]);
    };
    let mut stmt = conn
        .prepare(
            "SELECT e.step, e.type, e.message, e.traceback, e.caught, o.step, e.origin FROM exceptions e
             JOIN exceptions o ON o.rowid = e.origin WHERE e.step < ?1 ORDER BY e.rowid",
        )
        .map_err(err)?;
    let found = stmt
        .query_map([n], |r| {
            let row = ExceptionRow {
                step: r.get(0)?,
                r#type: r.get(1)?,
                message: r.get(2)?,
                traceback: r.get(3)?,
                caught: r.get(4)?,
                origin: r.get(5)?,
            };
            Ok((row, r.get::<_, i64>(6)?))
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    // Per group: the index of its last row stored whole and the segments after it.
    let mut groups: HashMap<i64, (usize, Vec<String>)> = HashMap::new();
    let mut rows: Vec<ExceptionRow> = Vec::with_capacity(found.len());
    for (mut row, group) in found {
        match row.traceback.strip_prefix(SEGMENT_MARK) {
            None => {
                groups.insert(group, (rows.len(), vec![]));
            }
            Some(segment) => {
                let (whole, segments) = groups.entry(group).or_insert((usize::MAX, vec![]));
                segments.push(segment.to_string());
                let base = rows.get(*whole).map_or("", |b| b.traceback.as_str());
                let refs: Vec<&str> = segments.iter().map(String::as_str).collect();
                row.traceback = join_segments(base, &refs);
            }
        }
        rows.push(row);
    }
    Ok(rows)
}

/// An exception row without its traceback, for the steps the UI is showing.
#[derive(Serialize)]
pub struct ExceptionAt {
    step: u64,
    r#type: String,
    message: String,
    caught: bool,
    origin: u64,
}

/// The latest exception row of each of `steps` (at most `MAX_PAGE`) that has one: an indexed lookup,
/// so the cost does not depend on how many exceptions the run raised before.
pub fn get_exceptions_at(db: &Path, n: u64, steps: &[u64]) -> Res<Vec<ExceptionAt>> {
    let Some(conn) = open(db, n)? else {
        return Ok(vec![]);
    };
    let mut stmt = conn
        .prepare(
            "SELECT e.step, e.type, e.message, e.caught, o.step FROM exceptions e
             JOIN exceptions o ON o.rowid = e.origin WHERE e.step = ?1 AND e.step < ?2
             ORDER BY e.rowid DESC LIMIT 1",
        )
        .map_err(err)?;
    let mut rows = vec![];
    for &step in steps.iter().take(MAX_PAGE as usize) {
        let found = stmt.query_row([step, n], |r| {
            Ok(ExceptionAt {
                step: r.get(0)?,
                r#type: r.get(1)?,
                message: r.get(2)?,
                caught: r.get(3)?,
                origin: r.get(4)?,
            })
        });
        match found {
            Ok(row) => rows.push(row),
            Err(rusqlite::Error::QueryReturnedNoRows) => {}
            Err(e) => return Err(err(e)),
        }
    }
    Ok(rows)
}

/// One propagation of one exception: the rows of `exceptions` with the same origin.
#[derive(Serialize)]
pub struct ProblemGroup {
    /// Step where the exception was raised, as in `ExceptionRow.origin`.
    origin: u64,
    first_step: u64,
    last_step: u64,
    r#type: String,
    message: String,
    /// From the last row of the group.
    caught: bool,
    /// Number of rows: the user frames the exception passed through, plus the uncaught step.
    frames: u64,
}

#[derive(Serialize)]
pub struct Problems {
    groups: Vec<ProblemGroup>,
    total: u64,
    /// The final group, only when the last readable step is event 4 and its row is in.
    uncaught: Option<ProblemGroup>,
}

/// The groups whose first row is readable, with their last readable row. `o` is the first row.
const GROUPS: &str = "SELECT o.step, o.step, l.step, l.type, l.message, l.caught,
        (SELECT COUNT(*) FROM exceptions e WHERE e.origin = o.rowid AND e.step < ?1)
     FROM exceptions o
     JOIN exceptions l ON l.rowid =
        (SELECT MAX(e.rowid) FROM exceptions e WHERE e.origin = o.rowid AND e.step < ?1)
     WHERE o.rowid = o.origin AND o.step < ?1";

fn problem_group(r: &rusqlite::Row) -> rusqlite::Result<ProblemGroup> {
    Ok(ProblemGroup {
        origin: r.get(0)?,
        first_step: r.get(1)?,
        last_step: r.get(2)?,
        r#type: r.get(3)?,
        message: r.get(4)?,
        caught: r.get(5)?,
        frames: r.get(6)?,
    })
}

/// The exceptions of the run, one group per propagation and without tracebacks, `limit` at most
/// `MAX_PAGE` of them from `offset`, in the order they were first raised.
pub fn get_problems(db: &Path, n: u64, offset: u64, limit: u64) -> Res<Problems> {
    let Some(conn) = open(db, n)? else {
        return Ok(Problems {
            groups: vec![],
            total: 0,
            uncaught: None,
        });
    };
    // One read transaction: the writer can add rows between two statements.
    let conn = conn.unchecked_transaction().map_err(err)?;
    let total = conn
        .query_row(
            "SELECT COUNT(*) FROM exceptions WHERE rowid = origin AND step < ?1",
            [n],
            |r| r.get(0),
        )
        .map_err(err)?;
    let groups = conn
        .prepare(&format!("{GROUPS} ORDER BY o.rowid LIMIT ?2 OFFSET ?3"))
        .map_err(err)?
        .query_map([n, limit.min(MAX_PAGE), offset], problem_group)
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    let ended: u8 = conn
        .query_row("SELECT event FROM steps WHERE idx = ?1", [n - 1], |r| {
            r.get(0)
        })
        .map_err(err)?;
    let uncaught = if ended == 4 {
        conn.prepare(&format!(
            "{GROUPS} AND o.rowid =
                (SELECT origin FROM exceptions WHERE step = ?1 - 1 ORDER BY rowid DESC LIMIT 1)"
        ))
        .map_err(err)?
        .query_row([n], problem_group)
        .optional()
        .map_err(err)?
    } else {
        None
    };
    Ok(Problems {
        groups,
        total,
        uncaught,
    })
}

/// The traceback of the last readable row of the group raised at step `origin`, `None` when no
/// group starts there.
pub fn get_traceback(db: &Path, n: u64, origin: u64) -> Res<Option<String>> {
    let Some(conn) = open(db, n)? else {
        return Ok(None);
    };
    let Some(first): Option<i64> = conn
        .query_row(
            "SELECT rowid FROM exceptions
             WHERE rowid = origin AND step = ?2 AND step < ?1 ORDER BY rowid LIMIT 1",
            [n, origin],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?
    else {
        return Ok(None);
    };
    // From the last readable row back to the last one stored whole.
    let mut stmt = conn
        .prepare(
            "SELECT traceback FROM exceptions WHERE origin = ?1 AND step < ?2 ORDER BY rowid DESC",
        )
        .map_err(err)?;
    let mut rows = stmt.query(rusqlite::params![first, n]).map_err(err)?;
    let mut segments: Vec<String> = vec![];
    let mut base = String::new();
    while let Some(row) = rows.next().map_err(err)? {
        let text: String = row.get(0).map_err(err)?;
        if text.starts_with(SEGMENT_MARK) {
            segments.push(text);
        } else {
            base = text;
            break;
        }
    }
    if segments.is_empty() {
        return Ok(Some(base));
    }
    let refs: Vec<&str> = segments
        .iter()
        .rev()
        .map(|t| &t[SEGMENT_MARK.len()..])
        .collect();
    Ok(Some(join_segments(&base, &refs)))
}

#[derive(Serialize)]
pub struct TraceFile {
    id: i64,
    path: String,
    source: String,
}

pub fn get_files(db: &Path, n: u64) -> Res<Vec<TraceFile>> {
    let Some(conn) = open(db, n)? else {
        return Ok(vec![]);
    };
    let mut stmt = conn
        .prepare("SELECT id, path, source FROM files ORDER BY id")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(TraceFile {
                id: r.get(0)?,
                path: r.get(1)?,
                source: r.get(2)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(rows)
}
