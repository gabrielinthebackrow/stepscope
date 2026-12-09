//! N1 and acceptance criterion 1 on a trace of about a million steps, through the real tracer and
//! the real query functions. Slow (the trace alone takes a minute), so it only runs on request:
//! `cargo test --release --test perf -- --ignored --nocapture` (needs `node scripts/fetch-python.mjs`
//! and `node scripts/prepare-resources.mjs` first).
mod common;

use std::time::{Duration, Instant};

use common::Harness;
use stepscope_lib::trace::{self, Direction, FindQuery, SourceLine, TimelineCache};

/// The window of a step update: the frontend fetches `PREFETCH` (200) steps around the cursor.
const WINDOW: u64 = 200;
/// Keyframe interval of the tracer (TDD 4).
const KEYFRAME_EVERY: u64 = 200;
const RANDOM_WINDOWS: usize = 200;
/// Per-call budget (N1: a step update in under 100 ms), widened by `STEPSCOPE_N2_SCALE` on a
/// loaded host like the browser checks.
const BUDGET_MS: u64 = 100;

fn budget() -> Duration {
    let scale: u64 = std::env::var("STEPSCOPE_N2_SCALE")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1);
    Duration::from_millis(BUDGET_MS * scale)
}

/// Deterministic xorshift64, so a failing run can be repeated.
struct Rng(u64);

impl Rng {
    fn below(&mut self, bound: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % bound
    }
}

/// Times `f`, prints the result and returns the elapsed time.
fn timed<T>(label: &str, f: impl FnOnce() -> T) -> (T, Duration) {
    let start = Instant::now();
    let out = f();
    let took = start.elapsed();
    println!("{label}: {took:?}");
    (out, took)
}

#[tokio::test]
#[ignore = "slow: traces about a million steps"]
async fn queries_on_a_million_step_trace_stay_under_the_budget() {
    if cfg!(debug_assertions) {
        panic!("N1 is about the shipped build: run with `cargo test --release --test perf -- --ignored --nocapture`");
    }
    let source = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/bench/fib.py"),
    )
    .unwrap();
    let h = Harness::new();
    let start = Instant::now();
    let (run, _) = h.finished(&source).await;
    let n = run.readable();
    println!("traced {n} steps in {:?}", start.elapsed());
    assert!(
        n > 900_000,
        "fib.py should give about 971,144 steps, got {n}"
    );
    let db = &run.db;
    let limit = budget();
    let mut slowest: Vec<(String, Duration)> = vec![];
    let mut note = |label: &str, took: Duration| slowest.push((label.to_string(), took));

    // get_steps: 200 random windows, the first step and the last one.
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut worst = Duration::ZERO;
    for _ in 0..RANDOM_WINDOWS {
        let from = rng.below(n - WINDOW);
        let (batch, took) = timed("get_steps window", || {
            trace::get_steps(db, n, from, from + WINDOW).unwrap()
        });
        // TDD 4: a keyframe every 200 steps, so a batch never starts further back than that. The
        // deltas of this program are tiny, so a longer interval would barely show in the time.
        let batch = serde_json::to_value(&batch).unwrap();
        let keyframe = batch["keyframe_idx"].as_u64().unwrap();
        assert!(
            from - keyframe < KEYFRAME_EVERY,
            "window {from}: keyframe at {keyframe}"
        );
        assert_eq!(
            batch["steps"].as_array().unwrap().len() as u64,
            from + WINDOW - keyframe
        );
        worst = worst.max(took);
    }
    note("get_steps, worst of 200 random windows", worst);
    let (_, took) = timed("get_steps step 0", || {
        trace::get_steps(db, n, 0, 1).unwrap()
    });
    note("get_steps step 0", took);
    let (_, took) = timed("get_steps last step", || {
        trace::get_steps(db, n, n - 1, n).unwrap()
    });
    note("get_steps last step", took);

    // The line of `return n` in fib.py, taken from the trace: the first step of the module is in
    // the entry file.
    let first = serde_json::to_value(trace::get_steps(db, n, 0, 1).unwrap()).unwrap();
    let file_id = first["steps"][0]["file_id"].as_i64().unwrap();
    let line_of = |text: &str| {
        source
            .lines()
            .position(|l| l.trim() == text)
            .map(|i| i as i64 + 1)
            .unwrap()
    };
    let hot = SourceLine {
        file_id,
        line: line_of("return n"),
    };
    let never_again = SourceLine {
        file_id,
        line: line_of("print(fib(25))"),
    };

    // find_step: breakpoints in both directions, and step over from inside the outermost call,
    // whose return is the last step: the whole range is scanned.
    let breakpoints = vec![hot, never_again];
    let queries = [
        (
            "find_step breakpoint next",
            FindQuery::Breakpoint {
                direction: Direction::Next,
                breakpoints: breakpoints.clone(),
                from: n / 2,
            },
        ),
        (
            "find_step breakpoint prev",
            FindQuery::Breakpoint {
                direction: Direction::Prev,
                breakpoints: breakpoints.clone(),
                from: n - 1,
            },
        ),
        (
            "find_step step over the first call (scans to the end)",
            FindQuery::StepOver { from: 2 },
        ),
        (
            "find_step step over from the middle",
            FindQuery::StepOver { from: n / 2 },
        ),
    ];
    for (label, query) in &queries {
        let (found, took) = timed(label, || trace::find_step(db, n, query).unwrap());
        println!("  -> {found:?}");
        note(label, took);
    }

    // The first get_timeline of a run builds the per-step cache.
    let (timeline, took) = timed("get_timeline first call", || {
        trace::get_timeline(
            db,
            n,
            true,
            2000,
            Some(&breakpoints),
            &mut TimelineCache::default(),
        )
        .unwrap()
    });
    assert_eq!(serde_json::to_value(&timeline).unwrap()["steps"], n);
    note("get_timeline first call", took);

    println!("budget per call: {limit:?}");
    for (label, took) in &slowest {
        println!("{label}: {took:?}");
    }
    let over: Vec<&(String, Duration)> = slowest.iter().filter(|(_, t)| *t >= limit).collect();
    assert!(over.is_empty(), "over {limit:?}: {over:?}");
}
