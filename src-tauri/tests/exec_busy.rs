//! A script written by a test can run at once, while other test threads fork (no "Text file busy").
#![cfg(unix)]
mod common;

use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};

const WRITERS: usize = 8;
const ROUNDS: usize = 150;
const FORKERS: usize = 4;

#[test]
fn a_script_written_beside_forking_threads_runs() {
    let dir = tempfile::tempdir().unwrap();
    let stop = AtomicBool::new(false);
    std::thread::scope(|scope| {
        for _ in 0..FORKERS {
            scope.spawn(|| {
                while !stop.load(Ordering::Relaxed) {
                    Command::new("true").stdout(Stdio::null()).status().unwrap();
                }
            });
        }
        let writers: Vec<_> = (0..WRITERS)
            .map(|w| {
                let dir = dir.path();
                scope.spawn(move || {
                    for round in 0..ROUNDS {
                        let path = dir.join(format!("fake-{w}"));
                        common::write_executable(&path, &format!("echo {round}"));
                        let out = Command::new(&path)
                            .output()
                            .unwrap_or_else(|e| panic!("writer {w}, round {round}: {e}"));
                        assert_eq!(
                            String::from_utf8_lossy(&out.stdout).trim(),
                            round.to_string()
                        );
                    }
                })
            })
            .collect();
        let results: Vec<_> = writers.into_iter().map(|w| w.join()).collect();
        stop.store(true, Ordering::Relaxed);
        assert!(results.iter().all(|r| r.is_ok()), "a script did not run");
    });
}
