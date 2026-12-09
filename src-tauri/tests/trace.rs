//! Queries on databases produced by the real tracer.
mod common;

use common::Harness;
use serde_json::{json, Value};
use stepscope_lib::trace::{self, Direction, FindQuery, SourceLine};

const PROGRAM: &str = "\
def f(x):
    y = x + 1
    return y
total = 0
for i in range(3):
    total += f(i)
print(total)
";

/// Every step of a finished run as `{idx, event, file_id, line, depth, ...}`.
fn all_steps(db: &std::path::Path, n: u64) -> Vec<Value> {
    let batch = trace::get_steps(db, n, 0, n).unwrap();
    serde_json::from_value::<Vec<Value>>(serde_json::to_value(&batch).unwrap()["steps"].take())
        .unwrap()
}

#[tokio::test]
async fn empty_results_before_the_first_progress() {
    let missing = std::path::Path::new("/nonexistent/run.sqlite");
    assert!(trace::get_steps(missing, 0, 0, 10).is_err());
    assert_eq!(
        serde_json::to_value(trace::get_output(missing, 0, 5, 0, 10).unwrap()).unwrap(),
        json!({"chunks": [], "total": 0})
    );
    assert_eq!(
        serde_json::to_value(
            trace::get_timeline(missing, 0, true, 10, None, &mut Default::default()).unwrap()
        )
        .unwrap(),
        json!({"steps": 0, "buckets": []})
    );
    assert_eq!(
        trace::find_step(missing, 0, &FindQuery::StepOver { from: 0 }).unwrap(),
        None
    );
    assert_eq!(
        serde_json::to_value(trace::get_calls(missing, 0, 0, 0, 10).unwrap()).unwrap(),
        json!({"calls": [], "total": 0})
    );
    assert_eq!(
        serde_json::to_value(trace::get_exceptions(missing, 0).unwrap()).unwrap(),
        json!([])
    );
    assert_eq!(
        serde_json::to_value(trace::get_files(missing, 0).unwrap()).unwrap(),
        json!([])
    );
    assert!(trace::get_timeline(missing, 0, true, 0, None, &mut Default::default()).is_err());
}

#[tokio::test]
async fn get_steps_starts_at_the_keyframe_and_clamps() {
    let h = Harness::new();
    let (run, _) = h.finished("for i in range(300):\n    pass\n").await;
    let n = run.readable();
    assert!(n > 450);

    let batch = serde_json::to_value(trace::get_steps(&run.db, n, 250, 260).unwrap()).unwrap();
    assert_eq!(batch["keyframe_idx"], 200);
    let steps = batch["steps"].as_array().unwrap();
    assert_eq!(steps.len(), 60);
    for (i, step) in steps.iter().enumerate() {
        assert_eq!(step["idx"], 200 + i);
        assert_eq!(step["keyframe"], i == 0);
    }
    assert!(steps[0]["data"]["frames"].is_array() && steps[0]["data"]["heap"].is_object());

    let batch = serde_json::to_value(trace::get_steps(&run.db, n, 0, 1).unwrap()).unwrap();
    assert_eq!(
        (
            batch["keyframe_idx"].as_u64(),
            batch["steps"].as_array().unwrap().len()
        ),
        (Some(0), 1)
    );
    // `to` is clamped to the readable steps.
    let batch =
        serde_json::to_value(trace::get_steps(&run.db, n, n - 2, n + 100).unwrap()).unwrap();
    assert_eq!(
        batch["steps"].as_array().unwrap().last().unwrap()["idx"],
        n - 1
    );
    // Steps past the readable count are never read.
    let batch = serde_json::to_value(trace::get_steps(&run.db, 10, 0, 50).unwrap()).unwrap();
    assert_eq!(batch["steps"].as_array().unwrap().len(), 10);

    assert!(trace::get_steps(&run.db, n, 5, 5).is_err());
    assert!(trace::get_steps(&run.db, n, 6, 5).is_err());
    assert!(trace::get_steps(&run.db, n, n, n + 1).is_err());
}

#[tokio::test]
async fn step_payload_is_the_decompressed_state() {
    let h = Harness::new();
    let (run, _) = h.finished("a = [1, 2]\nb = a\n").await;
    let n = run.readable();
    let steps = all_steps(&run.db, n);
    let last = &steps[n as usize - 1];
    // Step 0 is a keyframe with the module frame; later steps are deltas.
    assert_eq!(steps[0]["data"]["frames"][0]["name"], "<module>");
    assert_eq!(last["keyframe"], false);
    let sets = steps.iter().filter_map(|s| s["data"].get("fset")).count();
    assert!(sets > 0);
}

#[tokio::test]
async fn output_is_paginated_and_filtered_by_step() {
    let h = Harness::new();
    let (run, _) = h.finished("print('a')\nprint('b')\nprint('c')\n").await;
    let n = run.readable();
    let page = |upto, offset, limit| {
        serde_json::to_value(trace::get_output(&run.db, n, upto, offset, limit).unwrap()).unwrap()
    };

    let all = page(n, 0, 100);
    assert_eq!(all["total"], 3);
    let texts: Vec<_> = all["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["text"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(texts, ["a\n", "b\n", "c\n"]);
    assert_eq!(all["chunks"][0]["stream"], 1);

    let second = page(n, 1, 1);
    assert_eq!(
        (
            second["total"].as_u64(),
            second["chunks"][0]["text"].as_str()
        ),
        (Some(3), Some("b\n"))
    );
    // Chunks of later steps are left out and `total` follows `upto`.
    let first_step = all["chunks"][0]["step"].as_u64().unwrap();
    assert_eq!(page(first_step, 0, 100)["total"], 1);
    assert_eq!(page(0, 0, 100)["total"], 0);
}

#[tokio::test]
async fn pages_are_capped_at_10000() {
    let h = Harness::new();
    let source = "def f():\n    pass\nfor i in range(10005):\n    f()\n    print(i)\n";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let out = serde_json::to_value(trace::get_output(&run.db, n, n, 0, 50_000).unwrap()).unwrap();
    // A timed commit can split the two writes of one print, so the chunk count is not exact.
    assert!(out["total"].as_u64().unwrap() >= 10005);
    assert_eq!(out["chunks"].as_array().unwrap().len(), 10_000);
    let calls = serde_json::to_value(trace::get_calls(&run.db, n, 1, 0, 50_000).unwrap()).unwrap();
    assert_eq!(
        (
            calls["total"].as_u64(),
            calls["calls"].as_array().unwrap().len()
        ),
        (Some(10005), 10_000)
    );
}

#[tokio::test]
async fn timeline_buckets() {
    let h = Harness::new();
    let source = "def f():\n    print('x')\n    raise ValueError('boom')\nf()\n";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let steps = all_steps(&run.db, n);

    let t = serde_json::to_value(
        trace::get_timeline(&run.db, n, true, 1000, None, &mut Default::default()).unwrap(),
    )
    .unwrap();
    // One bucket per step when there are fewer steps than buckets.
    assert_eq!(
        (
            t["steps"].as_u64(),
            t["buckets"].as_array().unwrap().len() as u64
        ),
        (Some(n), n)
    );
    for (step, bucket) in steps.iter().zip(t["buckets"].as_array().unwrap()) {
        assert_eq!(bucket["max_depth"], step["depth"]);
        assert_eq!(bucket["call"], step["event"] == 0);
        assert_eq!(
            bucket["exception"],
            step["event"] == 3 || step["event"] == 4
        );
    }
    assert_eq!(
        t["buckets"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|b| b["output"] == true)
            .count(),
        2
    ); // print and the traceback on stderr

    let t = serde_json::to_value(
        trace::get_timeline(&run.db, n, true, 2, None, &mut Default::default()).unwrap(),
    )
    .unwrap();
    let buckets = t["buckets"].as_array().unwrap();
    assert_eq!(buckets.len(), 2);
    let half = (n / 2) as usize;
    for (i, range) in [0..half, half..n as usize].into_iter().enumerate() {
        let depth = steps[range.clone()]
            .iter()
            .map(|s| s["depth"].as_u64().unwrap())
            .max()
            .unwrap();
        assert_eq!(buckets[i]["max_depth"], depth);
        assert_eq!(
            buckets[i]["exception"],
            steps[range]
                .iter()
                .any(|s| s["event"] == 3 || s["event"] == 4)
        );
    }
    assert!(trace::get_timeline(&run.db, n, true, 0, None, &mut Default::default()).is_err());
}

/// Timeline buckets as JSON, with the readable steps and the steps that have output.
async fn timeline_of(source: &str, nb: u64) -> (Vec<Value>, Vec<Value>, Vec<u64>, Vec<Value>) {
    let h = Harness::new();
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let t = trace::get_timeline(&run.db, n, true, nb, None, &mut Default::default()).unwrap();
    let buckets = serde_json::to_value(t).unwrap()["buckets"]
        .as_array()
        .unwrap()
        .clone();
    let out = serde_json::to_value(trace::get_output(&run.db, n, n, 0, 100).unwrap()).unwrap();
    let output_steps = out["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["step"].as_u64().unwrap())
        .collect();
    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    (
        buckets,
        all_steps(&run.db, n),
        output_steps,
        rows.as_array().unwrap().clone(),
    )
}

/// `call` and `output` of every bucket follow the steps that it covers.
fn assert_call_and_output_flags(buckets: &[Value], steps: &[Value], output_steps: &[u64]) {
    let (n, nb) = (steps.len() as u64, buckets.len() as u64);
    for (i, bucket) in buckets.iter().enumerate() {
        let range = (i as u64 * n / nb)..((i as u64 + 1) * n / nb);
        let call = range.clone().any(|s| steps[s as usize]["event"] == 0);
        let output = output_steps.iter().any(|s| range.contains(s));
        assert_eq!(
            (bucket["call"].as_bool(), bucket["output"].as_bool()),
            (Some(call), Some(output)),
            "bucket {i}"
        );
    }
}

#[tokio::test]
async fn timeline_marks_the_buckets_of_the_uncaught_propagation() {
    let source = "def f():\n    print('x')\n    return [][1]\nf()\n";
    for nb in [1000, 3] {
        let (buckets, steps, output_steps, rows) = timeline_of(source, nb).await;
        let n = steps.len() as u64;
        assert_call_and_output_flags(&buckets, &steps, &output_steps);
        let uncaught_steps: Vec<u64> = rows
            .iter()
            .filter(|r| r["caught"] == false)
            .map(|r| r["step"].as_u64().unwrap())
            .collect();
        assert!(uncaught_steps.len() >= 2, "{rows:?}"); // the frame of f and the final step
        let origin = rows.last().unwrap()["origin"].as_u64().unwrap();
        for i in 0..buckets.len() {
            let expected = uncaught_steps
                .iter()
                .chain([&origin, &(n - 1)])
                .any(|&s| trace::bucket_of(s, n, buckets.len() as u64) == i);
            assert_eq!(buckets[i]["uncaught"], expected, "nb {nb} bucket {i}");
            let has_exception = (i as u64 * n / buckets.len() as u64
                ..(i as u64 + 1) * n / buckets.len() as u64)
                .any(|s| steps[s as usize]["event"] == 3 || steps[s as usize]["event"] == 4);
            assert_eq!(buckets[i]["exception"], has_exception, "nb {nb} bucket {i}");
        }
        assert_eq!(buckets.last().unwrap()["uncaught"], true);
        assert_eq!(
            buckets[trace::bucket_of(origin, n, buckets.len() as u64)]["uncaught"],
            true
        );
    }
}

#[tokio::test]
async fn timeline_does_not_mark_a_caught_exception_as_uncaught() {
    let source = "def f():\n    print('x')\n    try:\n        return [][1]\n    except IndexError:\n        return 0\nprint(f())\n";
    let (buckets, steps, output_steps, _) = timeline_of(source, 1000).await;
    assert_call_and_output_flags(&buckets, &steps, &output_steps);
    assert!(buckets.iter().any(|b| b["exception"] == true));
    assert!(
        buckets.iter().all(|b| b["uncaught"] == false),
        "{buckets:?}"
    );
}

#[tokio::test]
async fn timeline_is_not_uncaught_before_the_last_step_is_readable() {
    let h = Harness::new();
    let (run, _) = h.finished("def f():\n    return [][1]\nf()\n").await;
    let n = run.readable();
    let t = trace::get_timeline(&run.db, n - 1, true, 1000, None, &mut Default::default()).unwrap();
    let buckets = serde_json::to_value(t).unwrap()["buckets"]
        .as_array()
        .unwrap()
        .clone();
    assert!(buckets.iter().any(|b| b["exception"] == true));
    assert!(
        buckets.iter().all(|b| b["uncaught"] == false),
        "{buckets:?}"
    );
}

#[tokio::test]
async fn timeline_keeps_no_uncaught_rows_until_the_row_of_the_final_step_is_in() {
    // The tracer commits the event 4 step before it inserts its row: a refresh in between must not
    // freeze the rows without it.
    let h = Harness::new();
    let (run, _) = h.finished("def f():\n    return [][1]\nf()\n").await;
    let n = run.readable();
    let conn = rusqlite::Connection::open(&run.db).unwrap();
    let row = "SELECT rowid, step, type, message, traceback, caught, origin FROM exceptions WHERE step = ?1";
    let last: (i64, i64, String, String, String, i64, i64) = conn
        .query_row(row, [n - 1], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .unwrap();
    conn.execute("DELETE FROM exceptions WHERE rowid = ?1", [last.0])
        .unwrap();
    let mut cache = trace::TimelineCache::default();
    let uncaught = |cache: &mut trace::TimelineCache| {
        let t = trace::get_timeline(&run.db, n, true, n, None, cache).unwrap();
        serde_json::to_value(t).unwrap()["buckets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["uncaught"].as_bool().unwrap())
            .collect::<Vec<_>>()
    };
    let before = uncaught(&mut cache);
    assert!(
        before.iter().any(|&u| u) && !before[n as usize - 1],
        "{before:?}"
    );
    conn.execute(
        "INSERT INTO exceptions(rowid, step, type, message, traceback, caught, origin) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        rusqlite::params![last.0, last.1, last.2, last.3, last.4, last.5, last.6],
    )
    .unwrap();
    let after = uncaught(&mut cache);
    assert!(after[n as usize - 1], "{after:?}");
    assert_eq!(after, uncaught(&mut Default::default()));
}

#[tokio::test]
async fn find_step_matches_a_scan_of_all_steps() {
    let h = Harness::new();
    let (run, _) = h.finished(PROGRAM).await;
    let n = run.readable();
    let steps = all_steps(&run.db, n);
    let at = |i: usize, k: &str| steps[i][k].as_i64().unwrap();
    let file_id = at(0, "file_id");
    let find = |q: FindQuery| trace::find_step(&run.db, n, &q).unwrap();

    let bp = |lines: &[i64]| {
        lines
            .iter()
            .map(|&line| SourceLine { file_id, line })
            .collect::<Vec<_>>()
    };
    for from in 0..n + 2 {
        let f = from as usize;
        let earlier = || (0..n as usize).filter(move |&j| j < f);
        let later = || (0..n as usize).filter(move |&j| j > f);
        let is_line = |j: &usize, lines: &[i64]| {
            at(*j, "event") == 1 && at(*j, "file_id") == file_id && lines.contains(&at(*j, "line"))
        };

        for lines in [vec![2], vec![6], vec![2, 6], vec![99], vec![]] {
            let expect_next = later().find(|j| is_line(j, &lines)).map(|j| j as u64);
            let expect_prev = earlier().rfind(|j| is_line(j, &lines)).map(|j| j as u64);
            assert_eq!(
                find(FindQuery::Breakpoint {
                    direction: Direction::Next,
                    breakpoints: bp(&lines),
                    from
                }),
                expect_next,
                "breakpoint next {lines:?} from {from}"
            );
            assert_eq!(
                find(FindQuery::Breakpoint {
                    direction: Direction::Prev,
                    breakpoints: bp(&lines),
                    from
                }),
                expect_prev,
                "breakpoint prev {lines:?} from {from}"
            );
            if let [line] = lines[..] {
                assert_eq!(
                    find(FindQuery::Line {
                        direction: Direction::Next,
                        file_id,
                        line,
                        from
                    }),
                    expect_next,
                    "line next {line} from {from}"
                );
                assert_eq!(
                    find(FindQuery::Line {
                        direction: Direction::Prev,
                        file_id,
                        line,
                        from
                    }),
                    expect_prev,
                    "line prev {line} from {from}"
                );
            }
        }
        if f < n as usize {
            let depth = at(f, "depth");
            assert_eq!(
                find(FindQuery::StepOver { from }),
                later().find(|&j| at(j, "depth") <= depth).map(|j| j as u64),
                "step over from {from}"
            );
            assert_eq!(
                find(FindQuery::StepOut { from }),
                later().find(|&j| at(j, "depth") < depth).map(|j| j as u64),
                "step out from {from}"
            );
        } else {
            assert_eq!(find(FindQuery::StepOver { from }), None);
            assert_eq!(find(FindQuery::StepOut { from }), None);
        }
    }
    // The inner line (2) runs three times: next/prev walk through them.
    let hits: Vec<u64> = (0..n)
        .filter(|&j| at(j as usize, "event") == 1 && at(j as usize, "line") == 2)
        .collect();
    assert_eq!(hits.len(), 3);
    assert_eq!(
        find(FindQuery::Line {
            direction: Direction::Next,
            file_id,
            line: 2,
            from: hits[0]
        }),
        Some(hits[1])
    );
    assert_eq!(
        find(FindQuery::Line {
            direction: Direction::Prev,
            file_id,
            line: 2,
            from: hits[2]
        }),
        Some(hits[1])
    );
    // Step out of the first call of f leaves it, step over a call line skips the body.
    let call = (0..n)
        .find(|&j| at(j as usize, "event") == 0 && at(j as usize, "depth") == 2)
        .unwrap();
    assert!(find(FindQuery::StepOut { from: call + 1 }).unwrap() > call + 1);
    assert_eq!(
        at(
            find(FindQuery::StepOver { from: call - 1 }).unwrap() as usize,
            "depth"
        ),
        1
    );
}

#[tokio::test]
async fn calls_tree_files_and_exceptions() {
    let h = Harness::new();
    let source = "\
def f(x):
    return x + 1
def boom():
    raise KeyError('k')
try:
    boom()
except KeyError:
    pass
f(1)
f(2)
raise ValueError('final')
";
    let (run, _) = h.finished(source).await;
    let n = run.readable();

    let root = serde_json::to_value(trace::get_calls(&run.db, n, 0, 0, 10).unwrap()).unwrap();
    assert_eq!(root["total"], 1);
    assert_eq!(
        (
            root["calls"][0]["id"].as_u64(),
            root["calls"][0]["func"].as_str()
        ),
        (Some(1), Some("<module>"))
    );
    assert_eq!(root["calls"][0]["child_count"], 3);
    let kids = serde_json::to_value(trace::get_calls(&run.db, n, 1, 1, 10).unwrap()).unwrap();
    assert_eq!(kids["total"], 3);
    let names: Vec<_> = kids["calls"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["func"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["f", "f"]);
    assert_eq!(kids["calls"][0]["ret"], "2");
    assert!(kids["calls"][0]["end_step"].is_u64() && kids["calls"][0]["child_count"] == 0);

    let files = serde_json::to_value(trace::get_files(&run.db, n).unwrap()).unwrap();
    assert_eq!(files.as_array().unwrap().len(), 1);
    assert!(files[0]["path"].as_str().unwrap().ends_with("main.py"));
    assert_eq!(files[0]["source"], source);

    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let rows = rows.as_array().unwrap();
    assert!(rows
        .iter()
        .any(|r| r["type"] == "KeyError" && r["caught"] == true));
    let last = rows.last().unwrap();
    assert_eq!(
        (
            last["type"].as_str(),
            last["message"].as_str(),
            last["caught"].as_bool()
        ),
        (Some("ValueError"), Some("final"), Some(false))
    );
    assert!(last["traceback"].as_str().unwrap().contains("ValueError"));
    // Rows of steps past the readable count are left out.
    let early = serde_json::to_value(trace::get_exceptions(&run.db, 5).unwrap()).unwrap();
    assert_eq!(early, json!([]));
}

#[tokio::test]
async fn exception_rows_carry_the_step_where_the_exception_was_raised() {
    let h = Harness::new();
    // A ValueError caught in the cleanup comes between the rows of the IndexError.
    let source = "\
def inner():
    return [][1]
def wrapper():
    try:
        inner()
    finally:
        try:
            raise ValueError('cleanup')
        except ValueError:
            pass
wrapper()
";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let rows = rows.as_array().unwrap();
    let kinds: Vec<_> = rows.iter().map(|r| r["type"].as_str().unwrap()).collect();
    assert!(kinds
        .windows(3)
        .any(|w| w == ["IndexError", "ValueError", "IndexError"]));
    let line_of = |step: u64| {
        let batch = trace::get_steps(&run.db, n, step, step + 1).unwrap();
        serde_json::to_value(batch).unwrap()["steps"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()["line"]
            .as_u64()
            .unwrap()
    };
    for row in rows {
        let line = line_of(row["origin"].as_u64().unwrap());
        let expected = if row["type"] == "ValueError" { 8 } else { 2 };
        assert_eq!(line, expected, "{row}");
    }
}

#[tokio::test]
async fn problems_are_grouped_by_origin_and_paged_without_tracebacks() {
    let h = Harness::new();
    // A caught KeyError, then an IndexError whose propagation has a ValueError (caught in a cleanup
    // block) between its rows.
    let source = "\
def f():
    try:
        raise KeyError('k')
    except KeyError:
        pass
def inner():
    return [][1]
def wrapper():
    try:
        inner()
    finally:
        try:
            raise ValueError('cleanup')
        except ValueError:
            pass
f()
wrapper()
";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let page = |offset, limit| {
        serde_json::to_value(trace::get_problems(&run.db, n, offset, limit).unwrap()).unwrap()
    };
    let all = page(0, 100);
    let groups = all["groups"].as_array().unwrap();
    let kinds: Vec<_> = groups.iter().map(|g| g["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["KeyError", "IndexError", "ValueError"]);
    let caught: Vec<_> = groups
        .iter()
        .map(|g| g["caught"].as_bool().unwrap())
        .collect();
    assert_eq!(caught, [true, false, true]);
    assert_eq!(all["total"], 3);
    assert!(groups.iter().all(|g| g.get("traceback").is_none()));

    // The groups are the rows of `get_exceptions` grouped by origin: the first step, the last row
    // (step, message, caught) and the number of rows.
    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let rows = rows.as_array().unwrap();
    for g in groups {
        let own: Vec<_> = rows.iter().filter(|r| r["origin"] == g["origin"]).collect();
        let last = own.last().unwrap();
        assert_eq!(g["first_step"], g["origin"]);
        assert_eq!(own[0]["step"], g["origin"]);
        assert_eq!(g["last_step"], last["step"]);
        assert_eq!(g["message"], last["message"]);
        assert_eq!(g["caught"], last["caught"]);
        assert_eq!(g["frames"].as_u64(), Some(own.len() as u64));
    }
    assert!(groups[1]["frames"].as_u64().unwrap() >= 2);
    assert!(groups[1]["last_step"].as_u64() == Some(n - 1));

    // `uncaught` is the final group, whatever the page.
    assert_eq!(all["uncaught"], groups[1]);
    for (offset, limit) in [(0, 1), (1, 1), (2, 1), (1, 5), (3, 5)] {
        let p = page(offset, limit);
        let want: Vec<_> = groups
            .iter()
            .skip(offset as usize)
            .take(limit as usize)
            .collect();
        assert_eq!(
            p["groups"].as_array().unwrap().iter().collect::<Vec<_>>(),
            want
        );
        assert_eq!((p["total"].as_u64(), &p["uncaught"]), (Some(3), &groups[1]));
    }
    assert!(trace::get_problems(&run.db, n, 0, 20_000).is_ok());

    // Only the readable steps count: before the final step there is no uncaught group.
    let live = serde_json::to_value(trace::get_problems(&run.db, n - 1, 0, 100).unwrap()).unwrap();
    assert_eq!(live["uncaught"], Value::Null);
    assert_eq!(live["groups"].as_array().unwrap().len(), 3);
    // Nothing is readable at N = 0, and a missing database is not an error.
    let none = json!({"groups": [], "total": 0, "uncaught": null});
    let missing = std::path::Path::new("/nonexistent/run.sqlite");
    assert_eq!(
        serde_json::to_value(trace::get_problems(missing, 0, 0, 10).unwrap()).unwrap(),
        none
    );
    assert_eq!(
        serde_json::to_value(trace::get_problems(&run.db, 0, 0, 10).unwrap()).unwrap(),
        none
    );
}

#[tokio::test]
async fn the_traceback_of_a_group_is_the_one_of_its_last_row() {
    let h = Harness::new();
    let source = "def inner():\n    return [][1]\ntry:\n    inner()\nexcept IndexError:\n    pass\ninner()\n";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let rows = rows.as_array().unwrap();
    let problems = serde_json::to_value(trace::get_problems(&run.db, n, 0, 100).unwrap()).unwrap();
    let groups = problems["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 2);
    for g in groups {
        let want = rows.iter().rfind(|r| r["origin"] == g["origin"]).unwrap()["traceback"]
            .as_str()
            .unwrap();
        let got = trace::get_traceback(&run.db, n, g["origin"].as_u64().unwrap()).unwrap();
        assert_eq!(got.as_deref(), Some(want));
    }
    let uncaught = problems["uncaught"]["origin"].as_u64().unwrap();
    let text = trace::get_traceback(&run.db, n, uncaught).unwrap().unwrap();
    assert!(text.contains("IndexError"), "{text}");
    // Not an origin: a step that is not the first row of a group, or beyond the readable steps.
    assert_eq!(trace::get_traceback(&run.db, n, n + 100).unwrap(), None);
    assert_eq!(trace::get_traceback(&run.db, n, 0).unwrap(), None);
    assert_eq!(
        trace::get_traceback(&run.db, uncaught, uncaught).unwrap(),
        None
    );
    // Nothing readable at N = 0, and no database.
    assert_eq!(trace::get_traceback(&run.db, 0, 0).unwrap(), None);
    assert_eq!(
        trace::get_traceback(std::path::Path::new("/nonexistent/run.sqlite"), 0, 0).unwrap(),
        None
    );
}

/// Every call of the run as `(id, parent)`, read through `get_calls` in pages of 2.
fn all_calls(db: &std::path::Path, n: u64) -> Vec<(u64, u64)> {
    let mut out = vec![];
    let mut todo = vec![0];
    while let Some(parent) = todo.pop() {
        let mut offset = 0;
        loop {
            let page =
                serde_json::to_value(trace::get_calls(db, n, parent, offset, 2).unwrap()).unwrap();
            let calls = page["calls"].as_array().unwrap();
            for c in calls {
                out.push((c["id"].as_u64().unwrap(), parent));
                todo.push(c["id"].as_u64().unwrap());
            }
            offset += 2;
            if offset >= page["total"].as_u64().unwrap() {
                break;
            }
        }
    }
    out
}

#[tokio::test]
async fn locate_call_gives_the_path_and_the_page_offsets_of_a_call() {
    let h = Harness::new();
    let source = "def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\nfact(4)\nfact(2)\n";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let calls = all_calls(&run.db, n);
    assert_eq!(calls.len(), 1 + 4 + 2);
    for &(id, parent) in &calls {
        let path = serde_json::to_value(trace::locate_call(&run.db, n, id).unwrap()).unwrap();
        let path = path.as_array().unwrap();
        let last = path.last().unwrap();
        assert_eq!(
            (last["id"].as_u64(), last["parent"].as_u64()),
            (Some(id), Some(parent))
        );
        assert_eq!(path[0]["parent"], 0, "the path starts at the root");
        for (i, step) in path.iter().enumerate() {
            if i > 0 {
                assert_eq!(step["parent"], path[i - 1]["id"]);
            }
            // The offset is the position that `get_calls` gives the call among its siblings.
            let at = serde_json::to_value(
                trace::get_calls(
                    &run.db,
                    n,
                    step["parent"].as_u64().unwrap(),
                    step["offset"].as_u64().unwrap(),
                    1,
                )
                .unwrap(),
            )
            .unwrap();
            assert_eq!(at["calls"][0]["id"], step["id"], "{step}");
        }
    }
    // The second call of `fact` made by the module is its sibling number 1.
    let second = serde_json::to_value(
        trace::locate_call(
            &run.db,
            n,
            calls.iter().find(|c| c.1 == 1 && c.0 > 2).unwrap().0,
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(second.as_array().unwrap().last().unwrap()["offset"], 1);
    // Unknown, zero and unreadable ids give an empty path.
    for id in [0, 9999] {
        assert!(trace::locate_call(&run.db, n, id).unwrap().is_empty());
    }
    assert!(trace::locate_call(&run.db, 1, calls.last().unwrap().0)
        .unwrap()
        .is_empty());
    assert!(trace::locate_call(&run.db, 0, 1).unwrap().is_empty());
    assert!(
        trace::locate_call(std::path::Path::new("/nonexistent/run.sqlite"), 0, 1)
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn locate_call_gives_nothing_for_the_id_of_a_module_scope_frame() {
    let h = Harness::new();
    std::fs::write(h.root().join("util.py"), "def work():\n    return 1\n").unwrap();
    let (run, _) = h.finished("import util\nutil.work()\nutil.work()\n").await;
    let n = run.readable();
    let ids: Vec<u64> = all_calls(&run.db, n).iter().map(|c| c.0).collect();
    // The scope of `util` took an id from the counter of call ids: a gap.
    let gaps: Vec<u64> = (1..*ids.iter().max().unwrap())
        .filter(|i| !ids.contains(i))
        .collect();
    assert!(!gaps.is_empty(), "{ids:?}");
    for gap in gaps {
        assert!(trace::locate_call(&run.db, n, gap).unwrap().is_empty());
    }
    assert!(!trace::locate_call(&run.db, n, ids[0]).unwrap().is_empty());
}

/// A finished run whose `calls` table has `wide` children of call 1 (ids from 1000, readable) and
/// 5 more that start at or after the readable steps.
async fn run_with_wide_parent(
    h: &Harness,
    wide: u64,
) -> (std::sync::Arc<stepscope_lib::runner::Run>, u64) {
    let (run, _) = h.finished("x = 1\n").await;
    let n = run.readable();
    let mut conn = rusqlite::Connection::open(&run.db).unwrap();
    let tx = conn.transaction().unwrap();
    {
        let mut insert = tx
            .prepare("INSERT INTO calls VALUES (?1, 1, 'f', 1, 1, ?2, ?2, NULL)")
            .unwrap();
        for i in 0..wide {
            insert.execute([1000 + i, 1]).unwrap();
        }
        for i in 0..5 {
            insert.execute([1000 + wide + i, n]).unwrap();
        }
    }
    tx.commit().unwrap();
    (run, n)
}

#[tokio::test]
async fn get_calls_on_a_parent_with_200000_children_stays_fast() {
    let h = Harness::new();
    let (run, n) = run_with_wide_parent(&h, 200_000).await;
    let page = |offset| {
        let start = std::time::Instant::now();
        let page = trace::get_calls(&run.db, n, 1, offset, 100).unwrap();
        (serde_json::to_value(page).unwrap(), start.elapsed())
    };
    let (first, _) = page(0);
    assert_eq!(first["total"], 200_000); // the 5 calls past the readable steps are not counted
    let (deep, took) = page(150_000);
    assert_eq!(deep["calls"].as_array().unwrap().len(), 100);
    assert_eq!(deep["calls"][0]["id"], 1000 + 150_000);
    assert_eq!(deep["calls"][99]["id"], 1000 + 150_099);
    // Measured: 27 ms in a release build (150 ms in a debug build). The bound only catches a
    // change that makes the page much slower, such as a scan per page of every sibling.
    assert!(took < std::time::Duration::from_secs(2), "{took:?}");
}

#[tokio::test]
async fn a_run_with_only_caught_exceptions_has_no_uncaught_problem() {
    let h = Harness::new();
    let (run, _) = h
        .finished("try:\n    [][1]\nexcept IndexError:\n    pass\n")
        .await;
    let n = run.readable();
    let p = serde_json::to_value(trace::get_problems(&run.db, n, 0, 10).unwrap()).unwrap();
    assert_eq!(
        (
            p["total"].as_u64(),
            &p["uncaught"],
            p["groups"][0]["caught"].as_bool()
        ),
        (Some(1), &Value::Null, Some(true))
    );
}

/// A CPython 3.14 from uv, or None (the test is skipped): the bundled Python is 3.13.
fn python_3_14() -> Option<String> {
    let out = std::process::Command::new("uv")
        .args(["python", "find", "3.14"])
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[tokio::test]
async fn an_atexit_callback_after_an_uncaught_deep_recursion_leaves_the_uncaught_step_last() {
    let Some(python) = python_3_14() else {
        eprintln!("skipped: no CPython 3.14 (uv python find 3.14)");
        return;
    };
    let h = Harness::new();
    let source = "import atexit\natexit.register(lambda: print('bye'))\n\
                  def down(n):\n    if n == 0:\n        raise ValueError('bottom')\n    down(n - 1)\ndown(150)\n";
    let mut cfg = h.config(source);
    cfg.interpreter = python;
    let (id, mut events) = h.start(cfg).await;
    events.done().await;
    let run = h.runner.get(id).unwrap();
    let n = run.readable();
    let steps = all_steps(&run.db, n);
    assert_eq!(steps.last().unwrap()["event"], 4, "{} steps", steps.len());
    let t = trace::get_timeline(&run.db, n, true, 1000, None, &mut Default::default()).unwrap();
    let buckets = serde_json::to_value(t).unwrap()["buckets"].clone();
    assert!(buckets
        .as_array()
        .unwrap()
        .iter()
        .any(|b| b["uncaught"] == true));
    let p = serde_json::to_value(trace::get_problems(&run.db, n, 0, 10).unwrap()).unwrap();
    assert_ne!(p["uncaught"], Value::Null, "{p}");
}

#[tokio::test]
async fn exception_lookup_by_step_is_bounded_whatever_the_history() {
    let h = Harness::new();
    // Many caught exceptions with tracebacks, then an uncaught one (review sol3 point 9).
    let source = "\
def parse(s):
    return int(s)
for i in range(400):
    try:
        parse('x' * 50)
    except ValueError:
        pass
raise KeyError('final')
";
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let all = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let all = all.as_array().unwrap();
    let last = all.last().unwrap();
    let (final_step, origin) = (
        last["step"].as_u64().unwrap(),
        last["origin"].as_u64().unwrap(),
    );
    let caught = all.iter().find(|r| r["caught"] == true).unwrap()["step"]
        .as_u64()
        .unwrap();

    let at = |steps: &[u64], n: u64| {
        serde_json::to_value(trace::get_exceptions_at(&run.db, n, steps).unwrap()).unwrap()
    };
    let rows = at(&[final_step, origin, caught, 0], n);
    let rows = rows.as_array().unwrap();
    // Steps without an exception row are left out; no traceback is sent.
    let asked: std::collections::BTreeSet<_> = [final_step, origin, caught].into();
    assert_eq!(rows.len(), asked.len(), "{rows:?}");
    let by_step = |s: u64| rows.iter().find(|r| r["step"] == s).unwrap();
    let end = by_step(final_step);
    assert_eq!(
        (
            end["type"].as_str(),
            end["caught"].as_bool(),
            end["origin"].as_u64()
        ),
        (Some("KeyError"), Some(false), Some(origin))
    );
    assert_eq!(by_step(caught)["type"], "ValueError");
    assert_eq!(by_step(caught)["caught"], true);
    assert!(rows.iter().all(|r| r.get("traceback").is_none()));
    // The payload does not grow with the history: the full list is far larger.
    let small = serde_json::to_string(&rows).unwrap().len();
    let full = serde_json::to_string(&all).unwrap().len();
    assert!(
        small < 1024 && full > 50 * small,
        "small {small} full {full}"
    );
    // Rows of steps past the readable count are left out.
    assert_eq!(at(&[final_step], final_step), json!([]));
    assert_eq!(at(&[final_step], 0), json!([]));
}

#[test]
fn bucket_boundaries_follow_the_floor_formula() {
    // Same arithmetic as docs/ipc.md: bucket i covers [floor(i*n/nb), floor((i+1)*n/nb)).
    for n in 1..60u64 {
        for nb in 1..=n {
            let mut seen = vec![];
            for i in 0..nb {
                let (start, end) = (i * n / nb, (i + 1) * n / nb);
                seen.extend((start..end).map(|idx| (idx, i)));
            }
            assert_eq!(seen.len() as u64, n);
            for (idx, i) in seen {
                assert_eq!(
                    trace::bucket_of(idx, n, nb) as u64,
                    i,
                    "n={n} nb={nb} idx={idx}"
                );
            }
        }
    }
}

#[tokio::test]
async fn queries_only_see_the_readable_steps() {
    let h = Harness::new();
    let source = "def f(x):\n    print(x)\n    return x\nfor i in range(5):\n    f(i)\n";
    let (run, _) = h.finished(source).await;
    let full = run.readable();
    let half = full / 2;
    let file_id = all_steps(&run.db, full)[0]["file_id"].as_i64().unwrap();

    // calls: rows and total follow start_step < n.
    let all = serde_json::to_value(trace::get_calls(&run.db, full, 1, 0, 100).unwrap()).unwrap();
    let visible = all["calls"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["start_step"].as_u64().unwrap() < half)
        .count();
    assert!(visible > 0 && visible < 5);
    let part = serde_json::to_value(trace::get_calls(&run.db, half, 1, 0, 100).unwrap()).unwrap();
    assert_eq!(
        (
            part["total"].as_u64(),
            part["calls"].as_array().unwrap().len()
        ),
        (Some(visible as u64), visible)
    );
    let root = serde_json::to_value(trace::get_calls(&run.db, half, 0, 0, 100).unwrap()).unwrap();
    assert_eq!(root["calls"][0]["child_count"], visible as u64);

    // timeline: only steps below n are counted.
    let t = serde_json::to_value(
        trace::get_timeline(&run.db, half, true, 10_000, None, &mut Default::default()).unwrap(),
    )
    .unwrap();
    assert_eq!(
        (
            t["steps"].as_u64(),
            t["buckets"].as_array().unwrap().len() as u64
        ),
        (Some(half), half)
    );

    // output: only chunks of steps below n.
    let out_all =
        serde_json::to_value(trace::get_output(&run.db, full, full, 0, 100).unwrap()).unwrap();
    let expected = out_all["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["step"].as_u64().unwrap() < half)
        .count();
    assert!(expected > 0 && expected < 5);
    let out =
        serde_json::to_value(trace::get_output(&run.db, half, full, 0, 100).unwrap()).unwrap();
    assert_eq!(
        (
            out["total"].as_u64(),
            out["chunks"].as_array().unwrap().len()
        ),
        (Some(expected as u64), expected)
    );

    // find_step never returns a step at or past n.
    let all_lines: Vec<SourceLine> = (1..=5).map(|line| SourceLine { file_id, line }).collect();
    let bp = |direction, from| FindQuery::Breakpoint {
        direction,
        breakpoints: all_lines.clone(),
        from,
    };
    assert!(
        trace::find_step(&run.db, full, &bp(Direction::Next, half - 1))
            .unwrap()
            .unwrap()
            >= half
    );
    assert_eq!(
        trace::find_step(&run.db, half, &bp(Direction::Next, half - 1)).unwrap(),
        None
    );
    for from in 0..half {
        let queries = [
            FindQuery::StepOver { from },
            FindQuery::StepOut { from },
            bp(Direction::Next, from),
            bp(Direction::Prev, from + half),
            FindQuery::Line {
                direction: Direction::Next,
                file_id,
                line: 2,
                from,
            },
        ];
        for q in &queries {
            let found = trace::find_step(&run.db, half, q).unwrap();
            assert!(found.is_none_or(|i| i < half), "{q:?} -> {found:?}");
        }
    }
}

#[tokio::test]
async fn multi_file_project_keeps_files_apart() {
    let h = Harness::new();
    std::fs::write(
        h.root().join("util.py"),
        "def work():\n    a = 1\n    b = 2\n",
    )
    .unwrap();
    let (run, _) = h.finished("import util\nx = 1\nutil.work()\ny = 2\n").await;
    // Both files execute line 3: "util.work()" in main.py and "b = 2" in util.py.
    let n = run.readable();
    let files = serde_json::to_value(trace::get_files(&run.db, n).unwrap()).unwrap();
    let files = files.as_array().unwrap();
    assert_eq!(files.len(), 2);
    let id_of = |name: &str| {
        files
            .iter()
            .find(|f| f["path"].as_str().unwrap().ends_with(name))
            .unwrap()["id"]
            .as_i64()
            .unwrap()
    };
    let (main_id, util_id) = (id_of("main.py"), id_of("util.py"));
    assert_ne!(main_id, util_id);
    let util = files.iter().find(|f| f["id"] == util_id).unwrap();
    assert!(util["source"].as_str().unwrap().contains("def work()"));

    let steps = all_steps(&run.db, n);
    let hits = |file: i64, line: i64| -> Vec<u64> {
        steps
            .iter()
            .filter(|s| s["event"] == 1 && s["file_id"] == file && s["line"] == line)
            .map(|s| s["idx"].as_u64().unwrap())
            .collect()
    };
    let (main3, util3) = (hits(main_id, 3), hits(util_id, 3));
    assert_eq!((main3.len(), util3.len()), (1, 1));
    assert!(main3[0] < util3[0]);

    let find = |q: FindQuery| trace::find_step(&run.db, n, &q).unwrap();
    let line = |direction, file_id, from| FindQuery::Line {
        direction,
        file_id,
        line: 3,
        from,
    };
    assert_eq!(find(line(Direction::Next, util_id, 0)), Some(util3[0]));
    assert_eq!(find(line(Direction::Next, main_id, 0)), Some(main3[0]));
    assert_eq!(find(line(Direction::Prev, util_id, n - 1)), Some(util3[0]));
    assert_eq!(find(line(Direction::Next, util_id, util3[0])), None);
    assert_eq!(find(line(Direction::Next, 99, 0)), None);

    let both = vec![
        SourceLine {
            file_id: main_id,
            line: 3,
        },
        SourceLine {
            file_id: util_id,
            line: 3,
        },
    ];
    let bp = |direction, from| FindQuery::Breakpoint {
        direction,
        breakpoints: both.clone(),
        from,
    };
    assert_eq!(find(bp(Direction::Next, 0)), Some(main3[0]));
    assert_eq!(find(bp(Direction::Next, main3[0])), Some(util3[0]));
    assert_eq!(find(bp(Direction::Prev, n - 1)), Some(util3[0]));
    assert_eq!(find(bp(Direction::Prev, util3[0])), Some(main3[0]));
}

#[tokio::test]
async fn nothing_is_readable_at_n_0_even_when_the_file_has_rows() {
    // The tracer creates the file before its first progress: here it already holds everything.
    let h = Harness::new();
    let (run, _) = h.finished("def f():\n    print('x')\n    raise KeyError('k')\ntry:\n    f()\nexcept KeyError:\n    pass\n").await;
    let n = run.readable();
    assert!(run.db.exists() && n > 0);
    let full = serde_json::to_value(trace::get_output(&run.db, n, n, 0, 10).unwrap()).unwrap();
    assert!(full["total"].as_u64().unwrap() > 0);
    assert!(!trace::get_files(&run.db, n).unwrap().is_empty());
    assert!(!trace::get_exceptions(&run.db, n).unwrap().is_empty());

    let db = &run.db;
    assert_eq!(
        serde_json::to_value(trace::get_output(db, 0, 5, 0, 10).unwrap()).unwrap(),
        json!({"chunks": [], "total": 0})
    );
    assert_eq!(
        serde_json::to_value(trace::get_files(db, 0).unwrap()).unwrap(),
        json!([])
    );
    assert_eq!(
        serde_json::to_value(trace::get_exceptions(db, 0).unwrap()).unwrap(),
        json!([])
    );
    assert_eq!(
        serde_json::to_value(trace::get_calls(db, 0, 0, 0, 10).unwrap()).unwrap(),
        json!({"calls": [], "total": 0})
    );
    assert_eq!(
        serde_json::to_value(
            trace::get_timeline(db, 0, true, 4, None, &mut Default::default()).unwrap()
        )
        .unwrap(),
        json!({"steps": 0, "buckets": []})
    );
    assert_eq!(
        trace::find_step(db, 0, &FindQuery::StepOver { from: 0 }).unwrap(),
        None
    );
    assert!(trace::get_steps(db, 0, 0, 5).is_err());
}

#[tokio::test]
async fn get_steps_rejects_a_range_the_database_does_not_cover() {
    // The readable count claims more steps than the database holds (rust#5).
    let h = Harness::new();
    let (run, _) = h.finished("x = 1\ny = 2\n").await;
    let n = run.readable();
    assert!(trace::get_steps(&run.db, n, 0, n).is_ok());
    let err = trace::get_steps(&run.db, n + 3, 0, n + 3).err().unwrap();
    assert!(err.contains("incomplete"), "{err}");
    assert!(trace::get_steps(&run.db, n + 3, n + 1, n + 3).is_err());
}

#[tokio::test]
async fn an_output_page_never_has_more_chunks_than_its_total() {
    // A writer appends output to an already readable step while pages are read (rust#8).
    let h = Harness::new();
    let (run, _) = h.finished("x = 1\ny = 2\n").await;
    let n = run.readable();
    let writer_db = run.db.clone();
    let writer = std::thread::spawn(move || {
        let conn = rusqlite::Connection::open(writer_db).unwrap();
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        let end = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while std::time::Instant::now() < end {
            conn.execute("INSERT INTO output VALUES (1, 1, 'x')", [])
                .unwrap();
        }
    });
    let mut pages = 0;
    while !writer.is_finished() {
        let page =
            serde_json::to_value(trace::get_output(&run.db, n, 1, 0, 10_000).unwrap()).unwrap();
        let (chunks, total) = (
            page["chunks"].as_array().unwrap().len() as u64,
            page["total"].as_u64().unwrap(),
        );
        assert!(chunks <= total, "{chunks} chunks for a total of {total}");
        pages += 1;
    }
    assert!(pages > 10);
    writer.join().unwrap();
}

#[tokio::test]
async fn timeline_flags_the_buckets_with_a_breakpoint_hit() {
    let h = Harness::new();
    let (run, _) = h.finished(PROGRAM).await;
    let n = run.readable();
    let steps = all_steps(&run.db, n);
    let file_id = steps[0]["file_id"].as_i64().unwrap();
    // Line 2 runs three times, line 7 once, line 99 never.
    let wanted: Vec<_> = [2, 7, 99].map(|line| SourceLine { file_id, line }).to_vec();
    let flags = |nb: u64, wanted: Option<&[SourceLine]>| -> Option<Vec<Value>> {
        let t = trace::get_timeline(&run.db, n, true, nb, wanted, &mut Default::default()).unwrap();
        let t = serde_json::to_value(t).unwrap();
        t["buckets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b.get("breakpoint").cloned())
            .collect()
    };
    for nb in [1, 2, 5, n, 1000] {
        let nb = nb.min(n);
        let expected: Vec<Value> = (0..nb)
            .map(|i| {
                let range = (i * n / nb) as usize..((i + 1) * n / nb) as usize;
                let hit = steps[range]
                    .iter()
                    .any(|s| s["event"] == 1 && (s["line"] == 2 || s["line"] == 7));
                json!(hit)
            })
            .collect();
        assert_eq!(flags(nb, Some(&wanted)), Some(expected), "{nb} buckets");
    }
    assert_eq!(flags(3, Some(&[])), Some(vec![json!(false); 3]));
    assert_eq!(
        flags(3, None),
        None,
        "the flag is only present when asked for"
    );
}

#[tokio::test]
async fn timeline_refresh_reads_only_what_is_new() {
    let h = Harness::new();
    let (run, _) = h.finished(PROGRAM).await;
    let n = run.readable();
    let half = n / 2;
    let timeline = |n, cache: &mut trace::TimelineCache| {
        let t = trace::get_timeline(&run.db, n, true, n, None, cache).unwrap();
        serde_json::to_value(t).unwrap()["buckets"].take()
    };
    let mut cache = Default::default();
    let fresh = timeline(n, &mut Default::default());
    timeline(half, &mut cache);
    // Rewrite what the cache has seen already, and add output to a step it has seen.
    let conn = rusqlite::Connection::open(&run.db).unwrap();
    conn.execute("UPDATE steps SET depth = 99 WHERE idx < ?1", [half])
        .unwrap();
    conn.execute("INSERT INTO output VALUES (0, 1, 'late')", [])
        .unwrap();
    let grown = timeline(n, &mut cache);
    assert_eq!(
        grown.as_array().unwrap()[half as usize..],
        fresh.as_array().unwrap()[half as usize..]
    );
    assert_eq!(
        grown[0]["max_depth"], fresh[0]["max_depth"],
        "a seen step was read again"
    );
    // A new output row at a step that is readable shows up in the next refresh.
    assert_eq!(grown[0]["output"], true);
}

#[tokio::test]
async fn a_timeline_cache_reused_with_a_smaller_n_ignores_the_steps_at_or_above_it() {
    let h = Harness::new();
    let (run, _) = h.finished("def f():\n    return [][1]\nf()\n").await;
    let n = run.readable();
    let mut cache = trace::TimelineCache::default();
    let uncaught = |n: u64, cache: &mut trace::TimelineCache| {
        let t = trace::get_timeline(&run.db, n, true, n, None, cache).unwrap();
        serde_json::to_value(t).unwrap()["buckets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["uncaught"].as_bool().unwrap())
            .collect::<Vec<_>>()
    };
    let full = uncaught(n, &mut cache);
    assert!(full[n as usize - 1]);
    // The cached uncaught step n - 1 is out of range with n - 1 steps (it used to panic): the
    // other uncaught steps stay.
    assert_eq!(uncaught(n - 1, &mut cache), full[..n as usize - 1]);
    // The cache still serves the full range, and a run that is not over reports no uncaught bucket.
    assert!(uncaught(n, &mut cache)[n as usize - 1]);
    let t = trace::get_timeline(&run.db, n, false, n, None, &mut cache).unwrap();
    assert!(serde_json::to_value(t).unwrap()["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .all(|b| b["uncaught"] == false));
}

/// Traceback segments (TDD 4.7): a marker line, then the frame lines new at the row.
const SEGMENT_MARK: &str = "\x1eSEGMENT\n";
const TB_HEADER: &str = "Traceback (most recent call last):\n";

const UNWIND_40: &str =
    "def f(n):\n    if n == 0:\n        raise ValueError(\"bottom\")\n    f(n - 1)\nf(40)\n";
const RERAISE: &str = "def g(n):\n    if n == 0:\n        raise KeyError(\"k\")\n    try:\n        g(n - 1)\n    except KeyError:\n        raise\ntry:\n    g(10)\nexcept KeyError:\n    pass\n";
const EXCEPTION_GROUP: &str = "def a():\n    raise ExceptionGroup(\"eg\", [ValueError(1), TypeError(2)])\ndef b():\n    a()\ndef c():\n    b()\nc()\n";

fn golden(name: &str) -> Vec<String> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/tracebacks")
        .join(format!("{name}.json"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// The frame lines of a traceback text with the collapsed runs written out, and what follows them.
fn expand(text: &str) -> Option<(Vec<String>, String)> {
    let mut rest = text.strip_prefix(TB_HEADER)?;
    let mut frames: Vec<String> = vec![];
    while let Some((line, after)) = rest.split_once('\n') {
        if line.starts_with("  File \"") {
            frames.push(format!("{line}\n"));
        } else if let Some(more) = line
            .strip_prefix("  [Previous line repeated ")
            .and_then(|s| s.split(' ').next())
        {
            let last = frames.last().unwrap().clone();
            frames.extend(std::iter::repeat_n(last, more.parse().unwrap()));
        } else {
            break;
        }
        rest = after;
    }
    Some((frames, rest.to_string()))
}

/// Rewrites every row of a group whose frames extend the ones of the row before into a segment.
/// Returns how many rows were rewritten.
fn rewrite_as_segments(db: &std::path::Path) -> usize {
    let conn = rusqlite::Connection::open(db).unwrap();
    let rows: Vec<(i64, i64, String)> = conn
        .prepare("SELECT rowid, origin, traceback FROM exceptions ORDER BY rowid")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut last_of_group = std::collections::HashMap::new();
    let mut rewritten = 0;
    for (rowid, origin, text) in rows {
        if let (Some(prev), Some((frames, tail))) = (last_of_group.get(&origin), expand(&text)) {
            let (prev_frames, prev_tail): &(Vec<String>, String) = prev;
            if *prev_tail == tail
                && frames.len() > prev_frames.len()
                && frames.ends_with(prev_frames)
            {
                let new = frames[..frames.len() - prev_frames.len()].concat();
                conn.execute(
                    "UPDATE exceptions SET traceback = ?1 WHERE rowid = ?2",
                    rusqlite::params![format!("{SEGMENT_MARK}{new}"), rowid],
                )
                .unwrap();
                rewritten += 1;
            }
        }
        if let Some(parts) = expand(&text) {
            last_of_group.insert(origin, parts);
        }
    }
    rewritten
}

/// Runs `source`, optionally stores the rows as segments, and compares what the queries return
/// with the golden texts made by the tracer before segments existed.
async fn assert_tracebacks_match_golden(source: &str, name: &str, segmented: bool) {
    let h = Harness::new();
    let (run, _) = h.finished(source).await;
    let n = run.readable();
    let root = h.root().to_string_lossy().into_owned();
    // Python prints the paths of the tracebacks with the separator of the system.
    let norm = |t: &str| {
        let t = t.replace(&root, "<root>");
        if cfg!(windows) {
            t.replace('\\', "/")
        } else {
            t
        }
    };
    if segmented {
        // The tracer stores segments itself now: the rewrite only changes rows it left whole.
        rewrite_as_segments(&run.db);
        let stored: i64 = rusqlite::Connection::open(&run.db)
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM exceptions WHERE traceback LIKE ?1 || '%'",
                [SEGMENT_MARK],
                |r| r.get(0),
            )
            .unwrap();
        assert!(stored >= 2, "{stored} segment rows");
    }
    let rows = serde_json::to_value(trace::get_exceptions(&run.db, n).unwrap()).unwrap();
    let rows = rows.as_array().unwrap();
    let want = golden(name);
    let got: Vec<String> = rows
        .iter()
        .map(|r| norm(r["traceback"].as_str().unwrap()))
        .collect();
    assert_eq!(got, want);
    // get_traceback at every step that has a row returns the text up to the last row of that step.
    for (i, row) in rows.iter().enumerate() {
        let (step, origin) = (
            row["step"].as_u64().unwrap(),
            row["origin"].as_u64().unwrap(),
        );
        let last = rows
            .iter()
            .rposition(|r| r["origin"] == row["origin"] && r["step"].as_u64().unwrap() <= step)
            .unwrap();
        let text = trace::get_traceback(&run.db, step + 1, origin)
            .unwrap()
            .unwrap();
        assert_eq!(norm(&text), want[last], "row {i} at step {step}");
    }
}

#[tokio::test]
async fn golden_tracebacks_of_the_tracer_are_read_unchanged() {
    assert_tracebacks_match_golden(UNWIND_40, "unwind40", false).await;
    assert_tracebacks_match_golden(RERAISE, "reraise", false).await;
    assert_tracebacks_match_golden(EXCEPTION_GROUP, "exception_group", false).await;
}

#[tokio::test]
async fn golden_tracebacks_stored_as_segments_read_back_the_same() {
    assert_tracebacks_match_golden(UNWIND_40, "unwind40", true).await;
    assert_tracebacks_match_golden(RERAISE, "reraise", true).await;
    assert_tracebacks_match_golden(EXCEPTION_GROUP, "exception_group", true).await;
}

fn segment_db(rows: &[(u64, u64, &str)]) -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("run.sqlite");
    let conn = rusqlite::Connection::open(&db).unwrap();
    conn.execute_batch(
        "CREATE TABLE exceptions(
           step INTEGER, type TEXT, message TEXT, traceback TEXT, caught INTEGER, origin INTEGER);",
    )
    .unwrap();
    for (i, (step, origin, text)) in rows.iter().enumerate() {
        conn.execute(
            "INSERT INTO exceptions(rowid, step, type, message, traceback, caught, origin)
             VALUES (?1, ?2, 'E', 'x', ?3, 0, ?4)",
            rusqlite::params![i as i64 + 1, step, text, origin],
        )
        .unwrap();
    }
    (dir, db)
}

#[test]
fn segment_rows_are_joined_outermost_first_and_runs_are_collapsed_again() {
    let frame = |line: u32, name: &str| format!("  File \"a.py\", line {line}, in {name}\n");
    let full = format!(
        "{TB_HEADER}{}{}ValueError: x\n",
        frame(2, "f"),
        frame(2, "f")
    );
    let seg = |frames: String| format!("{SEGMENT_MARK}{frames}");
    let rows = [
        (3, 1, full.clone()),
        (5, 1, seg(frame(2, "f"))),
        (7, 1, seg(frame(2, "f") + &frame(2, "f"))),
        (8, 4, format!("{TB_HEADER}{}Other: y\n", frame(9, "h"))),
        (9, 1, seg(frame(5, "g"))),
        (10, 1, seg(frame(9, "<module>"))),
    ];
    let refs: Vec<(u64, u64, &str)> = rows.iter().map(|(s, o, t)| (*s, *o, t.as_str())).collect();
    let (_dir, db) = segment_db(&refs);
    let tb = |n, origin| trace::get_traceback(&db, n, origin).unwrap();
    // Up to the first row: the stored text, byte for byte.
    assert_eq!(tb(4, 3).as_deref(), Some(full.as_str()));
    // A run of 3 frames, then 5 (two more shown as the collapse note), then a different frame.
    assert_eq!(
        tb(8, 3),
        Some(format!(
            "{TB_HEADER}{f}{f}{f}  [Previous line repeated 2 more times]\nValueError: x\n",
            f = frame(2, "f")
        ))
    );
    let all = tb(100, 3).unwrap();
    let f = frame(2, "f");
    assert_eq!(
        all,
        format!(
            "{TB_HEADER}{}{}{f}{f}{f}  [Previous line repeated 2 more times]\nValueError: x\n",
            frame(9, "<module>"),
            frame(5, "g"),
        )
    );
    // The other group is unaffected by the rows between.
    assert_eq!(tb(100, 8), Some(rows[3].2.clone()));
    // get_exceptions returns the same joined texts, in row order.
    let got = serde_json::to_value(trace::get_exceptions(&db, 100).unwrap()).unwrap();
    let texts: Vec<&str> = got
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["traceback"].as_str().unwrap())
        .collect();
    assert_eq!(texts[0], full);
    assert_eq!(texts[2], tb(8, 3).unwrap());
    assert_eq!(texts[3], rows[3].2);
    assert_eq!(texts[5], all);
}

#[test]
fn a_row_stored_whole_after_segments_starts_the_text_again() {
    let whole = format!("{TB_HEADER}  File \"a.py\", line 1, in f\nE: x\n");
    let rows = [
        (
            1,
            1,
            format!("{TB_HEADER}  File \"a.py\", line 9, in z\nE: x\n"),
        ),
        (
            2,
            1,
            format!("{SEGMENT_MARK}  File \"a.py\", line 8, in y\n"),
        ),
        (3, 1, whole.clone()),
        (
            4,
            1,
            format!("{SEGMENT_MARK}  File \"a.py\", line 0, in w\n"),
        ),
    ];
    let refs: Vec<(u64, u64, &str)> = rows.iter().map(|(s, o, t)| (*s, *o, t.as_str())).collect();
    let (_dir, db) = segment_db(&refs);
    assert_eq!(trace::get_traceback(&db, 4, 1).unwrap(), Some(whole));
    assert_eq!(
        trace::get_traceback(&db, 5, 1).unwrap(),
        Some(format!(
            "{TB_HEADER}  File \"a.py\", line 0, in w\n  File \"a.py\", line 1, in f\nE: x\n"
        ))
    );
}
