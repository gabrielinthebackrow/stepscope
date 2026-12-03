//! Read-only queries on the trace database (TDD 4.7, 5.1). The tracer writes the same file in
//! WAL mode, so each query opens its own read-only connection. `n` is the number of readable
//! steps (the last `progress`): nothing at or past it is ever returned (docs/ipc.md).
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
    let steps = rows.collect::<Result<_, _>>().map_err(err)?;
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
    exception: bool,
    output: bool,
    call: bool,
}

#[derive(Serialize)]
pub struct Timeline {
    steps: u64,
    buckets: Vec<TimelineBucket>,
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

pub fn get_timeline(db: &Path, n: u64, buckets: u64) -> Res<Timeline> {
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
    let mut out = vec![TimelineBucket::default(); nb as usize];
    let mut stmt = conn
        .prepare("SELECT idx, event, depth FROM steps WHERE idx < ?1")
        .map_err(err)?;
    let mut rows = stmt.query([n]).map_err(err)?;
    while let Some(r) = rows.next().map_err(err)? {
        let (idx, event, depth): (u64, u8, u64) = (
            r.get(0).map_err(err)?,
            r.get(1).map_err(err)?,
            r.get(2).map_err(err)?,
        );
        let b = &mut out[bucket_of(idx, n, nb)];
        b.max_depth = b.max_depth.max(depth);
        b.exception |= event == 3 || event == 4;
        b.call |= event == 0;
    }
    let mut stmt = conn
        .prepare("SELECT DISTINCT step FROM output WHERE step < ?1")
        .map_err(err)?;
    let mut rows = stmt.query([n]).map_err(err)?;
    while let Some(r) = rows.next().map_err(err)? {
        let step: u64 = r.get(0).map_err(err)?;
        out[bucket_of(step, n, nb)].output = true;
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

#[derive(Serialize)]
pub struct ExceptionRow {
    step: u64,
    r#type: String,
    message: String,
    traceback: String,
    caught: bool,
}

pub fn get_exceptions(db: &Path, n: u64) -> Res<Vec<ExceptionRow>> {
    let Some(conn) = open(db, n)? else {
        return Ok(vec![]);
    };
    let mut stmt = conn
        .prepare("SELECT step, type, message, traceback, caught FROM exceptions WHERE step < ?1 ORDER BY rowid")
        .map_err(err)?;
    let rows = stmt
        .query_map([n], |r| {
            Ok(ExceptionRow {
                step: r.get(0)?,
                r#type: r.get(1)?,
                message: r.get(2)?,
                traceback: r.get(3)?,
                caught: r.get(4)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(rows)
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
