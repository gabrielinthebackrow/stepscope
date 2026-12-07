//! Runner against real processes: the tracer with the bundled Python, and a fake tracer.
mod common;

use std::path::Path;
use std::time::{Duration, Instant};

use common::{status_of, steps_of, Harness};
use serde_json::{json, Value};
use stepscope_lib::runner::{cleanup_stale, RunEvent};
use stepscope_lib::trace;
use stepscope_lib::tree::process_alive;

fn output_text(run: &stepscope_lib::runner::Run) -> String {
    let n = run.readable();
    let page = trace::get_output(&run.db, n, n, 0, 10_000).unwrap();
    let page = serde_json::to_value(page).unwrap();
    page["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["text"].as_str().unwrap())
        .collect()
}

/// An orphan of a killed tree may stay a zombie when nothing reaps it (Unix, `ps` state Z).
#[cfg(unix)]
fn zombie(pid: u32) -> bool {
    let out = std::process::Command::new("ps")
        .args(["-o", "stat=", "-p", &pid.to_string()])
        .output();
    out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).trim().starts_with('Z'))
}

#[cfg(not(unix))]
fn zombie(_pid: u32) -> bool {
    false
}

fn gone(pid: u32) -> bool {
    !process_alive(pid) || zombie(pid)
}

async fn wait_for_file(path: &Path) -> String {
    for _ in 0..600 {
        if let Ok(text) = std::fs::read_to_string(path) {
            if !text.is_empty() {
                return text;
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{} was not written", path.display());
}

async fn wait_gone(pid: u32) {
    for _ in 0..100 {
        if gone(pid) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("process {pid} is still alive");
}

/// Polls `condition` until it holds (up to 30 s), as `wait_for_file` does for a file.
async fn wait_until(what: &str, condition: impl Fn() -> bool) {
    for _ in 0..6000 {
        if condition() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("{what}");
}

/// Returns once the runner reaped the process of a run and the tasks that its exit woke (a
/// retirement, a stop) went on to their next wait. A test runtime has one thread: the reaping and
/// the wake of those tasks are one poll, so one yield lets them run.
async fn wait_reaped(pid: u32) {
    wait_until("the process was not reaped", || !process_alive(pid)).await;
    tokio::task::yield_now().await;
}

/// A program that runs until it is stopped, and the path of its trace.
async fn running_program(h: &Harness) -> (u64, std::path::PathBuf) {
    let (id, mut events) = h
        .run_source("import time\nwhile True:\n    time.sleep(0.01)\n")
        .await;
    events.until(is_progress).await;
    (id, h.runner.get(id).unwrap().db.clone())
}

/// A program that stays alive, so a process it leaves behind is still there to be seen.
const SLEEPS: &str = "import time\ntime.sleep(300)\n";

/// Fails if a process of a run of `h` is alive (and kills it). A run's processes carry
/// `STEPSCOPE_RUN=<trace path>` in their environment, and `spawn` returns after the exec, so a
/// program that a refused start ran anyway is visible as soon as `start` returns. Linux only.
#[cfg(target_os = "linux")]
fn assert_nothing_spawned(h: &Harness) {
    let prefix = format!(
        "{}={}",
        stepscope_lib::tree::TAG_VAR,
        h.dir.path().join("runs").display()
    );
    let alive: Vec<i32> = std::fs::read_dir("/proc")
        .unwrap()
        .flatten()
        .filter_map(|e| Some((e.file_name().to_str()?.parse::<i32>().ok()?, e.path())))
        .filter(|(_, path)| {
            std::fs::read(path.join("environ"))
                .unwrap_or_default()
                .split(|b| *b == 0)
                .any(|entry| entry.starts_with(prefix.as_bytes()))
        })
        .map(|(pid, _)| pid)
        .collect();
    for pid in &alive {
        unsafe { libc::kill(*pid, libc::SIGKILL) };
    }
    assert!(
        alive.is_empty(),
        "a refused start ran its program: {alive:?}"
    );
}

#[cfg(not(target_os = "linux"))]
fn assert_nothing_spawned(_: &Harness) {}

/// Returns once a `start` has retired the run whose trace is `previous_db`: the retirement deletes
/// the trace and the start goes on to the launch gate in the same poll, so it waits there.
async fn wait_at_the_launch_gate(previous_db: &Path) {
    wait_until("no start retired the previous run", || {
        !previous_db.exists()
    })
    .await;
}

fn is_progress(e: &RunEvent) -> bool {
    matches!(e, RunEvent::Progress { steps } if *steps > 0)
}

#[tokio::test]
async fn input_is_requested_and_answered() {
    let h = Harness::new();
    let (id, mut events) = h
        .run_source("name = input('Name? ')\nprint('hi ' + name)\n")
        .await;
    let run = h.runner.get(id).unwrap();
    assert!(run.send_input(Some("early".into())).await.is_err());
    let request = events
        .until(|e| matches!(e, RunEvent::InputRequest { .. }))
        .await;
    assert!(matches!(request, RunEvent::InputRequest { ref prompt } if prompt == "Name? "));
    run.send_input(Some("Ada".into())).await.unwrap();
    let done = events.done().await;
    assert_eq!(
        (
            status_of(&done),
            serde_json::to_value(&done).unwrap().get("exit_code")
        ),
        ("ok", None)
    );
    // The typed reply is echoed into the output, as a terminal shows it.
    assert_eq!(output_text(&run), "Name? Ada\nhi Ada\n");
    // The run is not waiting any more.
    assert!(run.send_input(None).await.is_err());
}

#[tokio::test]
async fn stop_while_the_program_waits_for_input() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("input('x? ')\n").await;
    let run = h.runner.get(id).unwrap();
    events
        .until(|e| matches!(e, RunEvent::InputRequest { .. }))
        .await;
    let started = Instant::now();
    run.stop().await;
    // The process blocked on stdin was killed, not waited for until the EXIT_WAIT bound.
    assert!(started.elapsed() < Duration::from_secs(1));
    let done = events.done().await;
    let stored: u64 = rusqlite::Connection::open(&run.db)
        .unwrap()
        .query_row("SELECT COUNT(*) FROM steps", [], |r| r.get(0))
        .unwrap();
    assert_eq!(status_of(&done), "stopped");
    assert!(stored > 0);
    assert_eq!((steps_of(&done), run.readable()), (stored, stored));
    assert!(trace::get_steps(&run.db, stored, 0, stored).is_ok());
    // The pending request is gone with the run.
    assert!(run.send_input(Some("late".into())).await.is_err());
    events.settle(300).await;
    assert_eq!(events.done_count(), 1);
}

#[tokio::test]
async fn null_input_is_eof() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("input()\n").await;
    events
        .until(|e| matches!(e, RunEvent::InputRequest { .. }))
        .await;
    h.runner.get(id).unwrap().send_input(None).await.unwrap();
    assert_eq!(status_of(&events.done().await), "exception");
}

#[tokio::test]
async fn stop_kills_an_infinite_loop_within_a_second() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("while True:\n    pass\n").await;
    let run = h.runner.get(id).unwrap();
    events.until(is_progress).await;
    // The trace is readable while the tracer is still writing it.
    let n = run.readable();
    assert!(
        serde_json::to_value(trace::get_steps(&run.db, n, 0, n).unwrap()).unwrap()["steps"]
            .as_array()
            .unwrap()
            .len() as u64
            == n
    );
    assert!(run.continue_run(0).await.is_err());

    let started = Instant::now();
    run.stop().await;
    let done = events.done().await;
    assert!(started.elapsed() < Duration::from_secs(1));
    assert_eq!(status_of(&done), "stopped");
    assert!(steps_of(&done) >= n);
    // Whatever progress was still in flight, the count is what the database holds.
    let stored: u64 = rusqlite::Connection::open(&run.db)
        .unwrap()
        .query_row("SELECT COUNT(*) FROM steps", [], |r| r.get(0))
        .unwrap();
    assert_eq!((steps_of(&done), run.readable()), (stored, stored));
    let n = run.readable();
    assert!(trace::get_steps(&run.db, n, n - 1, n).is_ok());

    // A second stop resolves without a second done.
    run.stop().await;
    events.settle(300).await;
    assert_eq!(events.done_count(), 1);
}

#[tokio::test]
async fn limit_pause_continue_and_stop() {
    let h = Harness::new();
    let mut cfg = h.config("for i in range(100):\n    pass\n");
    cfg.limit = 50;
    let (id, mut events) = h.start(cfg).await;
    let run = h.runner.get(id).unwrap();
    assert!(run.continue_run(0).await.is_err());
    let paused = events
        .until(|e| matches!(e, RunEvent::LimitReached { .. }))
        .await;
    let RunEvent::LimitReached { steps } = paused else {
        unreachable!()
    };
    assert_eq!(steps, 50);
    // The limit is absolute and must exceed the count of the pause.
    assert!(run.continue_run(steps).await.is_err());
    assert!(run.continue_run(steps - 1).await.is_err());
    run.continue_run(2 * steps).await.unwrap();
    events
        .until(|e| matches!(e, RunEvent::LimitReached { steps: 100 }))
        .await;
    run.continue_run(0).await.unwrap();
    let done = events.done().await;
    assert_eq!(status_of(&done), "ok");
    assert!(steps_of(&done) > 100);
    assert_eq!(steps_of(&done), run.readable());

    // Stop at a pause is a kill.
    let mut cfg = h.config("for i in range(100):\n    pass\n");
    cfg.limit = 10;
    let (id, mut events) = h.start(cfg).await;
    events
        .until(|e| matches!(e, RunEvent::LimitReached { .. }))
        .await;
    h.runner.get(id).unwrap().stop().await;
    let done = events.done().await;
    assert_eq!((status_of(&done), steps_of(&done)), ("stopped", 10));
}

#[tokio::test]
async fn process_without_done_is_a_crash() {
    let h = Harness::new();
    // More than 250 steps, so the tracer committed some before the crash.
    let source = "import os\nfor i in range(300):\n    pass\nos._exit(3)\n";
    let (id, mut events) = h.run_source(source).await;
    let done = events.done().await;
    assert_eq!(status_of(&done), "crashed");
    let run = h.runner.get(id).unwrap();
    assert!(steps_of(&done) >= 250);
    assert_eq!(steps_of(&done), run.readable());
    let n = run.readable();
    assert!(trace::get_steps(&run.db, n, 0, n).is_ok());
}

#[tokio::test]
async fn syntax_error_has_position_and_no_trace() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("x = 1\ny = (\n").await;
    let done = serde_json::to_value(events.done().await).unwrap();
    assert_eq!(
        (done["status"].as_str(), done["steps"].as_u64()),
        (Some("syntax_error"), Some(0))
    );
    assert!(done["line"].is_u64() && done["message"].is_string() && done.get("col").is_some());
    let run = h.runner.get(id).unwrap();
    let n = run.readable();
    assert_eq!(n, 0);
    assert!(trace::get_steps(&run.db, n, 0, 1).is_err());
    assert_eq!(
        trace::find_step(&run.db, n, &trace::FindQuery::StepOver { from: 0 }).unwrap(),
        None
    );
    assert_eq!(
        serde_json::to_value(trace::get_calls(&run.db, n, 0, 0, 10).unwrap()).unwrap(),
        json!({"calls": [], "total": 0})
    );
}

#[tokio::test]
async fn uncaught_exception_and_exit_code() {
    let h = Harness::new();
    let (_, mut events) = h.run_source("raise ValueError('x')\n").await;
    assert_eq!(status_of(&events.done().await), "exception");
    let (_, mut events) = h.run_source("import sys\nsys.exit(3)\n").await;
    let done = serde_json::to_value(events.done().await).unwrap();
    assert_eq!(
        (done["status"].as_str(), done["exit_code"].as_u64()),
        (Some("ok"), Some(3))
    );
}

#[tokio::test]
async fn process_runs_in_the_root_and_gets_arguments() {
    let h = Harness::new();
    let mut cfg = h.config("import os, sys\nprint(os.getcwd())\nprint(sys.argv[1:])\n");
    cfg.args = vec!["a b".into(), "c".into()];
    let (id, mut events) = h.start(cfg).await;
    events.done().await;
    let text = output_text(&h.runner.get(id).unwrap());
    let (cwd, args) = text.split_once('\n').unwrap();
    assert_eq!(
        Path::new(cwd).canonicalize().unwrap(),
        h.root().canonicalize().unwrap()
    );
    assert_eq!(args, "['a b', 'c']\n");
}

#[tokio::test]
async fn raw_output_comes_from_stderr_and_may_follow_done() {
    let h = Harness::new();
    let source = "\
import os, subprocess, sys
os.write(1, b'raw \\xc3\\xa8\\n')
# A child writes after the tracer is done: it inherits the stderr pipe.
subprocess.Popen([sys.executable, '-c', 'import os, time; time.sleep(0.5); os.write(1, b\"late\\\\n\")'])
";
    let (_, mut events) = h.run_source(source).await;
    events.done().await;
    events
        .until(|e| matches!(e, RunEvent::RawOutput { text } if text.contains("late")))
        .await;
    let raw: String = events
        .seen
        .iter()
        .filter_map(|e| match e {
            RunEvent::RawOutput { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(raw, "raw \u{e8}\nlate\n");
    assert_eq!(events.done_count(), 1);
}

#[tokio::test]
async fn events_are_forwarded_in_wire_format() {
    let h = Harness::new();
    let (_, mut events) = h.run_source("x = 1\n").await;
    events.done().await;
    let last = serde_json::to_value(events.seen.last().unwrap()).unwrap();
    assert_eq!(last["t"], "done");
    // A normal end is exactly {t, status, steps}.
    assert_eq!(last.as_object().unwrap().len(), 3);
    assert_eq!(
        serde_json::to_value(&events.seen[0]).unwrap()["t"],
        "progress"
    );
    assert!(matches!(
        &events.seen[..],
        [.., RunEvent::Progress { .. }, RunEvent::Done { .. }]
    ));
}

#[tokio::test]
async fn malformed_config_rejects() {
    let h = Harness::new();
    let mut cfg = h.config("x = 1\n");
    cfg.entry = "main.py".into();
    assert!(h.runner.start(cfg, |_| {}).await.is_err());
    let mut cfg = h.config("x = 1\n");
    cfg.entry = h.root().join("missing.py").to_string_lossy().into_owned();
    assert!(h.runner.start(cfg, |_| {}).await.is_err());
    let mut cfg = h.config("x = 1\n");
    cfg.root = "proj".into();
    assert!(h.runner.start(cfg, |_| {}).await.is_err());
    let mut cfg = h.config("x = 1\n");
    cfg.interpreter = "python".into();
    assert!(h.runner.start(cfg, |_| {}).await.is_err());
    let mut cfg = h.config("x = 1\n");
    cfg.primitives = "all".into();
    assert!(h.runner.start(cfg, |_| {}).await.is_err());
}

#[tokio::test]
async fn stale_run_ids_are_unknown_and_old_traces_are_deleted() {
    let h = Harness::new();
    assert_eq!(h.runner.get(1).err().as_deref(), Some("unknown run"));
    let (first, _) = h.finished("x = 1\n").await;
    let first_db = first.db.clone();
    assert!(first_db.exists());
    drop(first);
    let (second, _) = h.finished("x = 2\n").await;
    assert_eq!(h.runner.get(1).err().as_deref(), Some("unknown run"));
    assert!(!first_db.exists());
    assert!(second.db.exists());
    assert_ne!(first_db, second.db);
    assert_eq!(h.runner.get(99).err().as_deref(), Some("unknown run"));
    // A stale close (the late reply of a cancelled launch) must not take the newer run.
    assert_eq!(
        h.runner.close(1).await.err().as_deref(),
        Some("unknown run")
    );
    assert!(second.db.exists());
    assert!(h.runner.get(2).is_ok());
}

#[tokio::test]
async fn hello_with_another_version_kills_the_process() {
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("fake.py");
    std::fs::write(
        &fake,
        "import os, sys, time\n\
         open(os.path.join(os.path.dirname(__file__), 'pid'), 'w').write(str(os.getpid()))\n\
         print('{\"t\": \"hello\", \"version\": 99, \"python\": \"3.13.0\"}', flush=True)\n\
         time.sleep(300)\n",
    )
    .unwrap();
    let h = Harness::with_tracer(fake.clone());
    let (_, mut events) = h.run_source("x = 1\n").await;
    events.done().await;
    assert!(matches!(
        &events.seen[..],
        [RunEvent::Error { .. }, RunEvent::Done { .. }]
    ));
    let done = serde_json::to_value(events.seen.last().unwrap()).unwrap();
    assert_eq!(
        (done["status"].as_str(), done["steps"].as_u64()),
        (Some("error"), Some(0))
    );
    let pid: u32 = wait_for_file(&dir.path().join("pid"))
        .await
        .parse()
        .unwrap();
    wait_gone(pid).await;
}

/// A program that starts a sleeping child (it inherits stderr) and then loops.
fn tree_program(root: &Path) -> String {
    format!(
        "import subprocess, sys, time\n\
         child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(300)'])\n\
         open({:?}, 'w').write(str(child.pid))\n\
         while True:\n    time.sleep(0.01)\n",
        root.join("child_pid").to_string_lossy()
    )
}

#[tokio::test]
async fn stop_kills_the_whole_process_tree() {
    let h = Harness::new();
    let (id, mut events) = h.run_source(&tree_program(&h.root())).await;
    let child: u32 = wait_for_file(&h.root().join("child_pid"))
        .await
        .parse()
        .unwrap();
    assert!(!gone(child));
    let started = Instant::now();
    h.runner.get(id).unwrap().stop().await;
    // The surviving child holds the stderr pipe, `done` must not wait for its EOF.
    assert_eq!(status_of(&events.done().await), "stopped");
    assert!(started.elapsed() < Duration::from_secs(1));
    wait_gone(child).await;
}

#[tokio::test]
async fn start_and_shutdown_kill_the_previous_process_tree() {
    for via_shutdown in [false, true] {
        let h = Harness::new();
        let (_, mut events) = h.run_source(&tree_program(&h.root())).await;
        let child: u32 = wait_for_file(&h.root().join("child_pid"))
            .await
            .parse()
            .unwrap();
        events.until(is_progress).await;
        if via_shutdown {
            let folder = h
                .dir
                .path()
                .join("runs")
                .join(std::process::id().to_string());
            assert!(folder.join("1.sqlite").exists());
            h.runner.shutdown().await;
            assert!(!folder.exists());
        } else {
            h.finished("x = 1\n").await;
        }
        wait_gone(child).await;
    }
}

/// A program that ends at once and leaves a child process running. The tracer is done, the
/// child lives on (in a session of its own where the platform can reach that).
fn lingering_program(root: &Path) -> String {
    let session = if cfg!(target_os = "linux") {
        "True"
    } else {
        "False"
    };
    format!(
        "import subprocess, sys\n\
         child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(300)'], \
         start_new_session={session})\n\
         open({:?}, 'w').write(str(child.pid))\n",
        root.join("pid").to_string_lossy()
    )
}

#[tokio::test]
async fn kill_after_done_reaches_a_process_that_outlived_it() {
    for action in ["stop", "start", "shutdown"] {
        let h = Harness::new();
        let (id, mut events) = h.run_source(&lingering_program(&h.root())).await;
        let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
        assert_eq!(status_of(&events.done().await), "ok");
        assert!(!gone(pid), "the child should outlive done");
        match action {
            "stop" => h.runner.get(id).unwrap().stop().await,
            "start" => drop(h.finished("x = 1\n").await),
            _ => h.runner.shutdown().await,
        }
        wait_gone(pid).await;
        events.settle(200).await;
        assert_eq!(events.done_count(), 1, "{action}");
    }
}

/// An executable script that stands for an interpreter: the probe runs it with `-c` and reads what it prints.
#[cfg(unix)]
fn fake_interpreter(h: &Harness, body: &str) -> String {
    use std::os::unix::fs::PermissionsExt;
    let path = h.dir.path().join("fake-python");
    std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path.to_string_lossy().into_owned()
}

/// The `message` of a coded interpreter error (`{"code","params","message"}`).
#[cfg(unix)]
fn message(err: &str) -> String {
    let value: serde_json::Value = serde_json::from_str(err).unwrap();
    value["message"].as_str().unwrap().to_owned()
}

#[cfg(unix)]
#[tokio::test]
async fn a_missing_interpreter_is_rejected_before_any_run() {
    let h = Harness::new();
    let mut cfg = h.config("x = 1\n");
    cfg.interpreter = "/nonexistent/python".into();
    let err = h.runner.start(cfg, |_| {}).await.unwrap_err();
    assert_eq!(message(&err), "interpreter not found: /nonexistent/python");
    assert!(h.runner.get(1).is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn an_interpreter_below_3_9_is_rejected() {
    let h = Harness::new();
    let mut cfg = h.config("x = 1\n");
    let fake = fake_interpreter(&h, "echo '(3, 8, 20) /usr'");
    cfg.interpreter = fake.clone();
    let err = h.runner.start(cfg, |_| {}).await.unwrap_err();
    assert_eq!(
        message(&err),
        format!("{fake} is Python 3.8.20; Stepscope needs Python 3.9 or newer")
    );
}

#[cfg(unix)]
#[tokio::test]
async fn an_interpreter_that_fails_the_probe_is_not_a_usable_python() {
    let h = Harness::new();
    let mut cfg = h.config("x = 1\n");
    let fake = fake_interpreter(
        &h,
        "echo 'ModuleNotFoundError: No module named sqlite3' >&2; exit 1",
    );
    cfg.interpreter = fake.clone();
    let err = h.runner.start(cfg, |_| {}).await.unwrap_err();
    assert_eq!(
        message(&err),
        format!("{fake} is not a usable Python: ModuleNotFoundError: No module named sqlite3")
    );
}

#[cfg(unix)]
#[tokio::test]
async fn an_interpreter_that_hangs_is_killed_after_5_seconds() {
    let h = Harness::new();
    let mut cfg = h.config("x = 1\n");
    cfg.interpreter = fake_interpreter(&h, "exec sleep 30");
    let began = Instant::now();
    let err = h.runner.start(cfg, |_| {}).await.unwrap_err();
    assert!(
        message(&err).ends_with("is not a usable Python: timed out"),
        "{err}"
    );
    assert!(err.contains("\"interpreter_timeout\""), "{err}");
    assert!(began.elapsed() < Duration::from_secs(15));
}

#[cfg(unix)]
#[tokio::test]
async fn a_user_venv_runs_a_program() {
    let h = Harness::new();
    let venv = h.dir.path().join("user-venv");
    let made = std::process::Command::new(common::python())
        .args(["-m", "venv", "--without-pip"])
        .arg(&venv)
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .status()
        .unwrap();
    assert!(made.success());
    let mut cfg = h.config("print('hi')\n");
    cfg.interpreter = stepscope_lib::pyenv::venv_python(&venv)
        .to_string_lossy()
        .into_owned();
    assert_ne!(Path::new(&cfg.interpreter), h.runner.app_python());
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    assert_eq!(output_text(&h.runner.get(id).unwrap()), "hi\n");
}

#[tokio::test]
async fn default_interpreter_is_the_app_environment() {
    let h = Harness::new();
    let mut cfg = h.config("import sys\nprint(sys.prefix)\n");
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    // Created on first use, without ensure_env at startup.
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    let env = h.dir.path().join("env");
    assert!(h.runner.app_python().exists());
    let prefix = output_text(&h.runner.get(id).unwrap());
    assert_eq!(
        Path::new(prefix.trim()).canonicalize().unwrap(),
        env.canonicalize().unwrap()
    );
}

#[tokio::test]
async fn startup_cleanup_spares_live_processes() {
    let dir = tempfile::tempdir().unwrap();
    let runs = dir.path();
    let python = common::python();
    let mut dead = std::process::Command::new(&python)
        .args(["-c", "pass"])
        .spawn()
        .unwrap();
    let dead_pid = dead.id();
    dead.wait().unwrap();
    let mut live = std::process::Command::new(&python)
        .args(["-c", "import time; time.sleep(60)"])
        .spawn()
        .unwrap();
    let live_pid = live.id();
    let own_pid = std::process::id();
    for name in [
        dead_pid.to_string(),
        live_pid.to_string(),
        own_pid.to_string(),
        "notes".to_string(),
    ] {
        std::fs::create_dir(runs.join(&name)).unwrap();
        std::fs::write(runs.join(&name).join("1.sqlite"), b"x").unwrap();
    }
    cleanup_stale(runs);
    live.kill().unwrap();
    live.wait().unwrap();
    assert!(!runs.join(dead_pid.to_string()).exists());
    for name in [
        live_pid.to_string(),
        own_pid.to_string(),
        "notes".to_string(),
    ] {
        assert!(runs.join(name).join("1.sqlite").exists());
    }
}

#[tokio::test]
async fn app_environment_is_created_once_and_reused() {
    let h = Harness::new();
    h.runner.ensure_env().await.unwrap();
    let marker = h.dir.path().join("env").join("marker");
    std::fs::write(&marker, "kept").unwrap();
    let mut cfg = h.config("x = 1\n");
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    let (_, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    h.runner.ensure_env().await.unwrap();
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), "kept");
}

#[tokio::test]
async fn trace_lives_in_a_folder_of_this_process() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("x = 1\n").await;
    events.done().await;
    let expected = h
        .dir
        .path()
        .join("runs")
        .join(std::process::id().to_string())
        .join(format!("{id}.sqlite"));
    assert_eq!(h.runner.get(id).unwrap().db, expected);
    assert!(expected.exists());
}

#[tokio::test]
async fn stop_after_a_normal_end_resolves_without_a_second_done() {
    let h = Harness::new();
    let source = format!(
        "import os\nopen({:?}, 'w').write(str(os.getpid()))\n",
        h.root().join("pid").to_string_lossy()
    );
    let (id, mut events) = h.run_source(&source).await;
    let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
    assert_eq!(status_of(&events.done().await), "ok");
    wait_gone(pid).await;
    let run = h.runner.get(id).unwrap();
    run.stop().await;
    events.settle(200).await;
    assert_eq!(events.done_count(), 1);
    let n = run.readable();
    assert!(n > 0 && trace::get_steps(&run.db, n, 0, n).is_ok());
}

#[tokio::test]
async fn close_kills_the_run_and_deletes_its_trace() {
    let h = Harness::new();
    let (id, mut events) = h.run_source(&tree_program(&h.root())).await;
    let child: u32 = wait_for_file(&h.root().join("child_pid"))
        .await
        .parse()
        .unwrap();
    events.until(is_progress).await;
    let db = h.runner.get(id).unwrap().db.clone();
    assert!(db.exists());
    h.runner.close(id).await.unwrap();
    assert!(!db.exists());
    wait_gone(child).await;
    assert_eq!(h.runner.get(id).err().as_deref(), Some("unknown run"));
    assert_eq!(
        h.runner.close(id).await.err().as_deref(),
        Some("unknown run")
    );
}

#[tokio::test]
async fn process_alive_follows_the_process() {
    assert!(process_alive(std::process::id()));
    let mut child = std::process::Command::new(common::python())
        .args(["-c", "pass"])
        .spawn()
        .unwrap();
    let pid = child.id();
    child.wait().unwrap();
    assert!(!process_alive(pid));
}

/// Finds heap objects and module frames in the payloads of all steps of a finished run.
fn payloads(run: &stepscope_lib::runner::Run) -> (Vec<Value>, Vec<Value>) {
    let n = run.readable();
    let batch = serde_json::to_value(trace::get_steps(&run.db, n, 0, n).unwrap()).unwrap();
    let (mut objects, mut frames) = (vec![], vec![]);
    for step in batch["steps"].as_array().unwrap() {
        let data = &step["data"];
        for heap in [&data["heap"], &data["hset"]] {
            objects.extend(
                heap.as_object()
                    .into_iter()
                    .flat_map(|m| m.values().cloned()),
            );
        }
        frames.extend(
            data["frames"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|f| f.is_object())
                .cloned(),
        );
        frames.extend(
            data["fset"]
                .as_object()
                .into_iter()
                .flat_map(|m| m.values().cloned()),
        );
    }
    (objects, frames)
}

fn file_names(run: &stepscope_lib::runner::Run) -> Vec<String> {
    let files = serde_json::to_value(trace::get_files(&run.db, run.readable()).unwrap()).unwrap();
    let mut names: Vec<String> = files
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            Path::new(f["path"].as_str().unwrap())
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    names.sort();
    names
}

fn call_names(run: &stepscope_lib::runner::Run) -> Vec<String> {
    let n = run.readable();
    let calls = serde_json::to_value(trace::get_calls(&run.db, n, 1, 0, 100).unwrap()).unwrap();
    calls["calls"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["func"].as_str().unwrap().to_string())
        .collect()
}

async fn run_with(
    h: &Harness,
    source: &str,
    tweak: &dyn Fn(&mut stepscope_lib::runner::RunConfig),
) -> std::sync::Arc<stepscope_lib::runner::Run> {
    let mut cfg = h.config(source);
    tweak(&mut cfg);
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    h.runner.get(id).unwrap()
}

#[tokio::test]
async fn run_options_reach_the_tracer() {
    let h = Harness::new();
    std::fs::create_dir(h.root().join("lib")).unwrap();
    std::fs::write(
        h.root().join("lib").join("gen.py"),
        "def make():\n    return 1\n",
    )
    .unwrap();
    std::fs::write(h.root().join("helper.py"), "def go():\n    return 2\n").unwrap();
    let source = "from os.path import join\nimport lib.gen\nimport helper\nitems = [10, 20, 30, 40, 50]\nlib.gen.make()\nhelper.go()\n";
    let lists = |run: &stepscope_lib::runner::Run| -> Vec<usize> {
        let (objects, _) = payloads(run);
        objects
            .iter()
            .filter(|o| o["k"] == "list" && o["len"] == 5)
            .map(|o| o["items"].as_array().unwrap().len())
            .collect()
    };
    let has_global = |run: &stepscope_lib::runner::Run, name: &str| {
        payloads(run)
            .1
            .iter()
            .any(|f| f["name"] == "<module>" && f["vars"].get(name).is_some())
    };

    // Defaults: the whole list, no int objects, project files only, no stdlib names.
    let run = run_with(&h, source, &|_| {}).await;
    assert!(lists(&run).iter().all(|&len| len == 5) && !lists(&run).is_empty());
    assert!(!payloads(&run).0.iter().any(|o| o["k"] == "int"));
    assert_eq!(file_names(&run), ["gen.py", "helper.py", "main.py"]);
    assert!(call_names(&run).contains(&"make".to_string()));
    assert!(!has_global(&run, "join"));

    // preview: 2 items of 5, the real length is kept.
    let run = run_with(&h, source, &|c| c.preview = 2).await;
    assert!(!lists(&run).is_empty() && lists(&run).iter().all(|&len| len == 2));
    // primitives heap: ints become heap objects.
    let run = run_with(&h, source, &|c| c.primitives = "heap".into()).await;
    assert!(payloads(&run).0.iter().any(|o| o["k"] == "int"));
    // exclude: the folder is not traced, its calls do not exist.
    let run = run_with(&h, source, &|c| c.exclude = vec!["lib".into()]).await;
    assert_eq!(file_names(&run), ["helper.py", "main.py"]);
    assert!(
        !call_names(&run).contains(&"make".to_string())
            && call_names(&run).contains(&"go".to_string())
    );
    // single_file: only the entry file although it imports others.
    let run = run_with(&h, source, &|c| c.single_file = true).await;
    assert_eq!(file_names(&run), ["main.py"]);
    assert!(call_names(&run).is_empty());
    // show_stdlib (F35): a function imported from the standard library shows in the globals.
    let run = run_with(&h, source, &|c| c.show_stdlib = true).await;
    assert!(has_global(&run, "join"));
}

/// PRD criterion 4: two modules that import each other run as a project, and the trace has both files and steps in both.
/// The entry is a.py (run as `__main__`), so b.py's `import a` runs a.py once more as the module `a`.
#[tokio::test]
async fn two_modules_that_import_each_other_run_as_a_project() {
    let h = Harness::new();
    let a = "import b\n\n\ndef ping(n):\n    return n if n == 0 else b.pong(n - 1)\n\n\nif __name__ == \"__main__\":\n    print(b.pong(3))\n";
    let b = "import a\n\n\ndef pong(n):\n    return n if n == 0 else a.ping(n - 1)\n";
    std::fs::write(h.root().join("b.py"), b).unwrap();
    let run = run_with(&h, "", &|c| {
        let entry = h.root().join("a.py");
        std::fs::write(&entry, a).unwrap();
        c.entry = entry.to_string_lossy().into_owned();
        assert!(!c.single_file);
    })
    .await;

    // Two files, a.py first (the entry is file 0), with the source that ran.
    let files = serde_json::to_value(trace::get_files(&run.db, run.readable()).unwrap()).unwrap();
    let files = files.as_array().unwrap();
    let names: Vec<&str> = files
        .iter()
        .map(|f| {
            Path::new(f["path"].as_str().unwrap())
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
        })
        .collect();
    assert_eq!(names, ["a.py", "b.py"]);
    assert_eq!(files[0]["source"], a);
    assert_eq!(files[1]["source"], b);

    // Steps in both files: the walk goes from a.py into b.py and back (the call chain ping/pong crosses the files).
    let n = run.readable();
    let batch = serde_json::to_value(trace::get_steps(&run.db, n, 0, n).unwrap()).unwrap();
    let in_file: Vec<i64> = batch["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["file_id"].as_i64().unwrap())
        .collect();
    assert!(in_file.contains(&0) && in_file.contains(&1));
    assert!(
        in_file.windows(2).any(|w| w == [0, 1]),
        "a step in a.py is followed by one in b.py"
    );
    assert!(
        in_file.windows(2).any(|w| w == [1, 0]),
        "a step in b.py is followed by one in a.py"
    );
    let calls = call_names(&run);
    assert!(
        calls.contains(&"pong".to_string()),
        "calls of the entry module: {calls:?}"
    );
    assert_eq!(output_text(&run), "0\n");
}

// ---- findings of the review of 8b9a8ab ----

/// Starts a fake tracer (`body` after the preamble) and returns the harness, run id and events.
async fn run_fake(body: &str) -> (Harness, u64, common::Events) {
    let h = Harness::fake(body);
    let (id, events) = h.run_source("x = 1\n").await;
    (h, id, events)
}

fn read_json(path: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[tokio::test]
async fn stop_and_crash_report_the_steps_committed_but_not_announced() {
    // 500 steps are committed, only 250 are announced (rust#0).
    let tail = [("stop", "time.sleep(300)\n"), ("crashed", "os._exit(0)\n")];
    for (expected, tail) in tail {
        let body =
            format!("hello()\nc = make_db(500)\nsend(t='progress', steps=250)\nready()\n{tail}");
        let (h, id, mut events) = run_fake(&body).await;
        wait_for_file(&h.root().join("ready")).await;
        let run = h.runner.get(id).unwrap();
        if expected == "stop" {
            run.stop().await;
        }
        let done = events.done().await;
        let status = if expected == "stop" {
            "stopped"
        } else {
            "crashed"
        };
        assert_eq!(
            (status_of(&done), steps_of(&done)),
            (status, 500),
            "{expected}"
        );
        assert_eq!(run.readable(), 500);
        assert!(trace::get_steps(&run.db, 500, 499, 500).is_ok());
        events.settle(200).await;
        assert_eq!(events.done_count(), 1);
    }
}

#[tokio::test]
async fn stop_keeps_the_announced_steps_when_the_database_is_missing_or_unreadable() {
    // No database file at all, and a file that is not SQLite.
    for garbage in ["", "open(DB, 'wb').write(b'not a database' * 100)\n"] {
        let body =
            format!("hello()\n{garbage}send(t='progress', steps=7)\nready()\ntime.sleep(300)\n");
        let (h, id, mut events) = run_fake(&body).await;
        wait_for_file(&h.root().join("ready")).await;
        events
            .until(|e| matches!(e, RunEvent::Progress { steps: 7 }))
            .await;
        h.runner.get(id).unwrap().stop().await;
        let done = events.done().await;
        assert_eq!(
            (status_of(&done), steps_of(&done)),
            ("stopped", 7),
            "{garbage}"
        );
    }
}

#[tokio::test]
async fn done_waits_for_the_read_guard_before_it_counts_the_steps() {
    let body = "hello()\nc = make_db(3)\nready()\nwhile not os.path.exists('go'): time.sleep(0.05)\nsend(t='done', status='ok', steps=3)\n";
    let (h, id, mut events) = run_fake(body).await;
    wait_for_file(&h.root().join("ready")).await;
    let run = h.runner.get(id).unwrap();

    // A retirement holds the guard to delete the files: the final count must not read under it.
    let guard = run.hold_reads().await;
    std::fs::write(h.root().join("go"), "x").unwrap();
    events.settle(1000).await;
    assert_eq!(events.done_count(), 0, "{:?}", events.seen);

    drop(guard);
    let done = events.done().await;
    assert_eq!((status_of(&done), steps_of(&done)), ("ok", 3));
}

#[tokio::test]
async fn a_replaced_or_closed_run_sends_no_crashed_event() {
    let (h, id, mut events) = run_fake("hello()\nready()\ntime.sleep(300)\n").await;
    wait_for_file(&h.root().join("ready")).await;
    h.runner.close(id).await.unwrap();
    events.settle(500).await;
    assert_eq!(events.done_count(), 0, "{:?}", events.seen);
}

#[tokio::test]
async fn storage_error_reports_the_committed_count() {
    // (database steps, last progress, what follows, expected count, expected Error events)
    let storage = "send(t='storage_error', steps=3, message='disk I/O error')\n";
    let done6 = "send(t='done', status='error', steps=6)\n";
    let cases = [
        (3, 3, format!("{storage}{done6}"), 3, 1),
        (3, 3, done6.to_string(), 3, 0),
        // More steps stored than announced: the database count wins over progress.
        (5, 3, done6.to_string(), 5, 0),
        // The process dies after the error without a `done`: `error`, not `crashed`.
        (3, 3, format!("{storage}os._exit(1)\n"), 3, 1),
    ];
    for (stored, announced, tail, expected, error_events) in cases {
        let body = format!(
            "hello()\nc = make_db({stored})\nsend(t='progress', steps={announced})\n{tail}"
        );
        let (h, id, mut events) = run_fake(&body).await;
        let done = events.done().await;
        assert_eq!(
            (status_of(&done), steps_of(&done)),
            ("error", expected),
            "{tail}"
        );
        let run = h.runner.get(id).unwrap();
        assert_eq!(run.readable(), expected, "{tail}");
        let errors: Vec<_> = events
            .seen
            .iter()
            .filter(|e| matches!(e, RunEvent::Error { .. }))
            .collect();
        assert_eq!(errors.len(), error_events, "{:?}", events.seen);
        if error_events == 1 {
            assert!(
                matches!(errors[..], [RunEvent::Error { message }] if message.contains("disk I/O error")),
                "{:?}",
                events.seen
            );
        }
        // Everything up to the reported count is navigable.
        assert!(trace::get_steps(&run.db, expected, 0, 6).is_ok(), "{tail}");
    }
}

#[tokio::test]
async fn overlapping_input_requests_are_answered_in_order() {
    let body = "hello()\n\
        send(t='input_request', id=1, prompt='first')\n\
        send(t='input_request', id=2, prompt='second')\n\
        got = [json.loads(sys.stdin.readline()) for _ in range(2)]\n\
        open('replies.json', 'w').write(json.dumps(got))\n\
        send(t='done', status='ok', steps=0)\n";
    let (h, id, mut events) = run_fake(body).await;
    let run = h.runner.get(id).unwrap();
    for prompt in ["first", "second"] {
        let request = events
            .until(|e| matches!(e, RunEvent::InputRequest { .. }))
            .await;
        assert!(matches!(request, RunEvent::InputRequest { prompt: ref p } if p == prompt));
    }
    run.send_input(Some("a".into())).await.unwrap();
    run.send_input(Some("b".into())).await.unwrap();
    assert!(run.send_input(Some("c".into())).await.is_err());
    assert_eq!(status_of(&events.done().await), "ok");
    assert_eq!(
        read_json(&h.root().join("replies.json")),
        json!([{"t": "input", "id": 1, "value": "a"}, {"t": "input", "id": 2, "value": "b"}])
    );
}

#[tokio::test]
async fn an_input_request_and_a_limit_pause_can_be_pending_together() {
    let body = "hello()\n\
        send(t='input_request', id=1, prompt='p')\n\
        send(t='limit_reached', steps=10)\n\
        got = [json.loads(sys.stdin.readline()) for _ in range(2)]\n\
        open('replies.json', 'w').write(json.dumps(got))\n\
        send(t='done', status='ok', steps=0)\n";
    let (h, id, mut events) = run_fake(body).await;
    let run = h.runner.get(id).unwrap();
    events
        .until(|e| matches!(e, RunEvent::LimitReached { .. }))
        .await;
    run.send_input(Some("a".into())).await.unwrap();
    run.continue_run(0).await.unwrap();
    assert_eq!(status_of(&events.done().await), "ok");
    assert_eq!(
        read_json(&h.root().join("replies.json")),
        json!([{"t": "input", "id": 1, "value": "a"}, {"t": "continue", "limit": 0}])
    );
}

/// A fake tracer that writes its pid, commits steps and waits.
const WRITES_PID_THEN_WAITS: &str = "hello()\nopen('pid', 'w').write(str(os.getpid()))\nc = make_db(3)\nsend(t='progress', steps=3)\ntime.sleep(300)\n";

#[tokio::test]
async fn close_waits_for_reads_in_flight_and_reaps_the_process() {
    let (h, id, mut events) = run_fake(WRITES_PID_THEN_WAITS).await;
    events.until(is_progress).await;
    let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
    let run = h.runner.get(id).unwrap();
    let (held, release) = std::sync::mpsc::channel::<()>();
    let (started_tx, started) = tokio::sync::oneshot::channel();
    let mut started_tx = Some(started_tx);
    let reader = tokio::spawn({
        let run = run.clone();
        async move {
            run.query(move |_, _| {
                started_tx.take().unwrap().send(()).unwrap();
                release.recv().unwrap();
                Ok(())
            })
            .await
        }
    });
    started.await.unwrap();
    let db = run.db.clone();
    let release = async {
        // The process is reaped: a retirement that does not wait for reads deletes the trace now.
        wait_reaped(pid).await;
        assert!(db.exists(), "the trace was deleted under a running read");
        held.send(()).unwrap();
    };
    let (closed, ()) = tokio::join!(h.runner.close(id), release);
    closed.unwrap();
    assert!(reader.await.unwrap().is_ok());
    assert!(!db.exists());
    assert!(run.query(|_, _| Ok(())).await.is_err());
}

#[tokio::test]
async fn close_waits_for_a_read_whose_caller_was_cancelled() {
    let (h, id, mut events) = run_fake(WRITES_PID_THEN_WAITS).await;
    events.until(is_progress).await;
    let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
    let run = h.runner.get(id).unwrap();
    let (held, release) = std::sync::mpsc::channel::<()>();
    let (started_tx, started) = tokio::sync::oneshot::channel();
    let mut started_tx = Some(started_tx);
    let reader = tokio::spawn({
        let run = run.clone();
        async move {
            run.query(move |_, _| {
                started_tx.take().unwrap().send(()).unwrap();
                release.recv().unwrap();
                Ok(())
            })
            .await
        }
    });
    started.await.unwrap();
    // Only the caller goes away: the blocking closure keeps reading.
    reader.abort();
    assert!(reader.await.unwrap_err().is_cancelled());
    let db = run.db.clone();
    let release = async {
        wait_reaped(pid).await;
        assert!(db.exists(), "the trace was deleted under a running read");
        held.send(()).unwrap();
    };
    let (closed, ()) = tokio::join!(h.runner.close(id), release);
    closed.unwrap();
    for suffix in ["", "-wal", "-shm"] {
        let mut name = db.as_os_str().to_owned();
        name.push(suffix);
        assert!(!Path::new(&name).exists(), "{suffix} left behind");
    }
}

// Not on Windows: tokio reads the child's pipes on the blocking pool there, so with one blocking
// thread no event ever arrives. The app runs on a pool of many threads; the race it checks is in
// code that does not depend on the system.
#[cfg(not(windows))]
#[test]
fn stop_emits_no_done_once_close_retired_the_run() {
    // One blocking thread: the final step-count read of Stop waits behind a barrier.
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .max_blocking_threads(1)
        .build()
        .unwrap();
    rt.block_on(async {
        let body = "hello()\nopen('pid', 'w').write(str(os.getpid()))\nc = make_db(3)\nsend(t='progress', steps=3)\nready()\ntime.sleep(300)\n";
        let (h, id, mut events) = run_fake(body).await;
        events.until(is_progress).await;
        wait_for_file(&h.root().join("ready")).await;
        let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
        let run = h.runner.get(id).unwrap();
        let (held, release) = std::sync::mpsc::channel::<()>();
        let barrier = tokio::task::spawn_blocking(move || release.recv());
        let stop = tokio::spawn({
            let run = run.clone();
            async move { run.stop().await }
        });
        // Stop has killed the process and queued its count read behind the barrier.
        wait_reaped(pid).await;
        h.runner.close(id).await.unwrap();
        held.send(()).unwrap();
        barrier.await.unwrap().unwrap();
        stop.await.unwrap();
        events.settle(300).await;
        assert_eq!(
            events.done_count(),
            0,
            "done after close: {:?}",
            events.seen
        );
    });
}

#[tokio::test]
async fn shutdown_rejects_starts_in_flight_and_queued() {
    let h = Harness::new();
    let app_python = h.runner.app_python().to_string_lossy().into_owned();
    let (mut first, mut second) = (h.config("x = 1\n"), h.config("x = 1\n"));
    first.interpreter = app_python.clone();
    second.interpreter = app_python;
    let shutdown = async {
        // The first start is creating the app environment, the second one waits for it (it was
        // polled with the first one, so it is queued).
        wait_for_env_creation(&h).await;
        h.runner.shutdown().await;
    };
    let (a, b, ()) = tokio::join!(
        h.runner.start(first, |_| {}),
        h.runner.start(second, |_| {}),
        shutdown
    );
    assert!(a.is_err() && b.is_err(), "{a:?} {b:?}");
    let folder = h
        .dir
        .path()
        .join("runs")
        .join(std::process::id().to_string());
    assert!(!folder.exists());
}

#[tokio::test]
async fn a_start_rejected_by_shutdown_does_not_recreate_the_cache_folder() {
    let (h, id, mut events) =
        run_fake("hello()\nc = make_db(3)\nsend(t='progress', steps=3)\ntime.sleep(300)\n").await;
    events.until(is_progress).await;
    let run = h.runner.get(id).unwrap();
    // A read in flight keeps the retirement of the previous run, and so the new start, waiting.
    let (held, release) = std::sync::mpsc::channel::<()>();
    let (started_tx, started) = tokio::sync::oneshot::channel();
    let mut started_tx = Some(started_tx);
    let reader = tokio::spawn(async move {
        run.query(move |_, _| {
            started_tx.take().unwrap().send(()).unwrap();
            release.recv().unwrap();
            Ok(())
        })
        .await
    });
    started.await.unwrap();
    let steps = async {
        // The new start took the run over and now waits for its read.
        wait_until("no start took the run over", || h.runner.get(id).is_err()).await;
        h.runner.shutdown().await;
        held.send(()).unwrap();
    };
    let (second, ()) = tokio::join!(h.runner.start(h.config("x = 1\n"), |_| {}), steps);
    assert!(second.is_err(), "{second:?}");
    reader.await.unwrap().unwrap();
    let folder = h
        .dir
        .path()
        .join("runs")
        .join(std::process::id().to_string());
    assert!(!folder.exists(), "the rejected start recreated {folder:?}");
}

/// Starts a sleeping Python that is not in the process group (`start_new_session`), or that
/// is an orphan of a launcher that already exited. Both write their pid.
#[cfg(target_os = "linux")]
fn detached_program(root: &Path) -> String {
    format!(
        "import subprocess, sys, time\n\
         sleeper = 'import os, time; open({0:?}, \"a\").write(str(os.getpid()) + chr(10)); time.sleep(300)'\n\
         launcher = 'import subprocess, sys; subprocess.Popen([sys.executable, \"-c\", ' + repr(sleeper) + '], start_new_session=True)'\n\
         subprocess.Popen([sys.executable, '-c', sleeper], start_new_session=True)\n\
         subprocess.run([sys.executable, '-c', launcher], start_new_session=True)\n\
         while True:\n    time.sleep(0.01)\n",
        root.join("pids").to_string_lossy()
    )
}

#[cfg(target_os = "linux")]
async fn detached_pids(root: &Path) -> Vec<u32> {
    for _ in 0..600 {
        let text = std::fs::read_to_string(root.join("pids")).unwrap_or_default();
        let pids: Vec<u32> = text.lines().map(|l| l.parse().unwrap()).collect();
        if pids.len() == 2 {
            return pids;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the detached children did not start");
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn stop_and_close_kill_detached_descendants() {
    for via_close in [false, true] {
        let h = Harness::new();
        let (id, mut events) = h.run_source(&detached_program(&h.root())).await;
        let pids = detached_pids(&h.root()).await;
        events.until(is_progress).await;
        if via_close {
            h.runner.close(id).await.unwrap();
        } else {
            h.runner.get(id).unwrap().stop().await;
            assert_eq!(status_of(&events.done().await), "stopped");
        }
        for pid in pids {
            wait_gone(pid).await;
        }
    }
}

#[cfg(unix)]
#[tokio::test]
async fn a_retired_run_does_not_keep_its_pipe_readers() {
    // The child scrubs its environment and is an orphan: nothing can find it, and it keeps
    // the stderr pipe open. The readers must not outlive the run because of it.
    let h = Harness::new();
    let source = format!(
        "import subprocess, sys\n\
         code = 'import os, time; open({0:?}, \"w\").write(str(os.getpid())); time.sleep(300)'\n\
         launcher = 'import subprocess, sys; subprocess.Popen([sys.executable, \"-c\", ' + repr(code) + '], env={{}}, start_new_session=True)'\n\
         subprocess.run([sys.executable, '-c', launcher], start_new_session=True)\n",
        h.root().join("escaped").to_string_lossy()
    );
    let (id, mut events) = h.run_source(&source).await;
    let pid: u32 = wait_for_file(&h.root().join("escaped"))
        .await
        .parse()
        .unwrap();
    events.done().await;
    let run = h.runner.get(id).unwrap();
    h.runner.close(id).await.unwrap();
    for _ in 0..40 {
        if std::sync::Arc::strong_count(&run) == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let count = std::sync::Arc::strong_count(&run);
    unsafe { libc::kill(pid as i32, libc::SIGKILL) };
    assert_eq!(count, 1, "a pipe reader still holds the run");
}

#[tokio::test]
async fn no_tree_is_made_for_a_process_that_is_gone() {
    // Containment that cannot be set up is an error, never a silent `None` (rust#1). On
    // Windows a finished child has no handle any more, so this is the early return only: the
    // failing job calls are covered through `Runner::fail_containment`.
    let mut child = tokio::process::Command::new(common::python())
        .args(["-c", "pass"])
        .spawn()
        .unwrap();
    child.wait().await.unwrap();
    assert!(stepscope_lib::tree::Tree::new(&child, "tag").is_err());
}

// ---- review round 2 ----

#[tokio::test]
async fn a_stale_close_cannot_kill_the_run_that_replaced_its_run() {
    let h = Harness::new();
    let program = |name: &str| {
        format!(
            "import os, time\nopen({:?}, 'w').write(str(os.getpid()))\nwhile True:\n    time.sleep(0.01)\n",
            h.root().join(name).to_string_lossy()
        )
    };
    let (a, mut a_events) = h.run_source(&program("pid_a")).await;
    let pid_a: u32 = wait_for_file(&h.root().join("pid_a"))
        .await
        .parse()
        .unwrap();
    a_events.until(is_progress).await;
    let (b, mut b_events) = h.run_source(&program("pid_b")).await;
    let pid_b: u32 = wait_for_file(&h.root().join("pid_b"))
        .await
        .parse()
        .unwrap();
    b_events.until(is_progress).await;

    assert_eq!(
        h.runner.close(a).await.err().as_deref(),
        Some("unknown run")
    );
    let run_b = h.runner.get(b).unwrap();
    assert!(run_b.db.exists());
    assert!(!gone(pid_b), "the stale close killed the new run");
    wait_gone(pid_a).await;
    // The replaced run reports nothing after the replacement.
    a_events.settle(500).await;
    assert_eq!(a_events.done_count(), 0, "{:?}", a_events.seen);
    b_events.settle(300).await;
    assert_eq!(b_events.done_count(), 0);
}

#[tokio::test]
async fn a_process_that_cannot_be_contained_is_killed_and_reaped() {
    let h = Harness::fake("hello()\nopen('pid', 'w').write(str(os.getpid()))\ntime.sleep(300)\n");
    h.runner
        .fail_containment
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let (id, mut events) = h.run_source("x = 1\n").await;
    events.done().await;
    let [RunEvent::Error { message }, RunEvent::Done { status, steps, .. }] = &events.seen[..]
    else {
        panic!("{:?}", events.seen)
    };
    assert!(
        message.contains("cannot contain the tracer process"),
        "{message}"
    );
    assert_eq!((status.as_str(), *steps), ("error", 0));
    // `start` returned only after the process was reaped. A tracer that had time to run
    // wrote its pid (on Windows it is created suspended and never runs): it must be gone.
    if let Ok(pid) = std::fs::read_to_string(h.root().join("pid")) {
        assert!(!process_alive(pid.parse().unwrap()), "pid {pid} is alive");
    }
    #[cfg(unix)]
    {
        let ps = std::process::Command::new("ps")
            .args(["-eo", "pid,args"])
            .output()
            .unwrap();
        let listing = String::from_utf8_lossy(&ps.stdout);
        let fake = h.dir.path().join("fake.py");
        assert!(
            !listing.contains(fake.to_str().unwrap()),
            "the tracer is still running:\n{listing}"
        );
    }
    let run = h.runner.get(id).unwrap();
    assert_eq!(run.readable(), 0);
    assert!(run
        .query(|db, n| trace::get_steps(db, n, 0, 1).map(drop))
        .await
        .is_err());
}

/// Overlapping `input()` calls and a step-limit pause, with the real tracer.
const THREADS_PROGRAM: &str = "\
import threading
lock = threading.Lock()
def ask(prompt):
    answer = input(prompt)
    with lock:  # one line per thread: print writes its pieces one by one
        print('got', prompt, answer)
threads = [threading.Thread(target=ask, args=(p,)) for p in ('a', 'b')]
for t in threads:
    t.start()
for t in threads:
    t.join()
";

#[tokio::test]
async fn two_threads_in_input_get_their_own_answers() {
    let h = Harness::new();
    let (id, mut events) = h.run_source(THREADS_PROGRAM).await;
    let run = h.runner.get(id).unwrap();
    let mut prompts = vec![];
    for _ in 0..2 {
        let RunEvent::InputRequest { prompt } = events
            .until(|e| matches!(e, RunEvent::InputRequest { .. }))
            .await
        else {
            unreachable!()
        };
        prompts.push(prompt);
    }
    run.send_input(Some("1".into())).await.unwrap();
    run.send_input(Some("2".into())).await.unwrap();
    assert_eq!(status_of(&events.done().await), "ok");
    // The first answer goes to the first request, whichever thread asked.
    let text = output_text(&run);
    for (prompt, answer) in prompts.iter().zip(["1", "2"]) {
        assert!(
            text.contains(&format!("got {prompt} {answer}\n")),
            "{text:?}"
        );
    }
}

#[tokio::test]
async fn a_prompt_and_the_step_limit_can_be_answered_in_either_order() {
    let source = "\
import threading
t = threading.Thread(target=lambda: print('got', input('x? ')))
t.start()
for i in range(1000):
    pass
t.join()
";
    for input_first in [true, false] {
        let h = Harness::new();
        let mut cfg = h.config(source);
        cfg.limit = 300;
        let (id, mut events) = h.start(cfg).await;
        let run = h.runner.get(id).unwrap();
        events
            .until(|e| matches!(e, RunEvent::LimitReached { .. }))
            .await;
        if !events
            .seen
            .iter()
            .any(|e| matches!(e, RunEvent::InputRequest { .. }))
        {
            events
                .until(|e| matches!(e, RunEvent::InputRequest { .. }))
                .await;
        }
        if input_first {
            run.send_input(Some("ok".into())).await.unwrap();
            run.continue_run(0).await.unwrap();
        } else {
            run.continue_run(0).await.unwrap();
            run.send_input(Some("ok".into())).await.unwrap();
        }
        assert_eq!(
            status_of(&events.done().await),
            "ok",
            "input first: {input_first}"
        );
        assert!(output_text(&run).contains("got ok\n"));
    }
}

#[cfg(unix)]
#[tokio::test]
async fn a_failed_write_is_a_storage_error_with_a_navigable_partial_trace() {
    // The tracer runs with a file size limit, so a commit fails without filling a disk.
    let dir = tempfile::tempdir().unwrap();
    let wrapper = dir.path().join("limited.py");
    std::fs::write(
        &wrapper,
        format!(
            "import os, resource, signal, sys\n\
             signal.signal(signal.SIGXFSZ, signal.SIG_IGN)\n\
             resource.setrlimit(resource.RLIMIT_FSIZE, (300 * 1024, 300 * 1024))\n\
             os.execv(sys.executable, [sys.executable, '-X', 'utf8', '-u', {:?}] + sys.argv[1:])\n",
            common::resources()
                .join("tracer")
                .join("run.py")
                .to_string_lossy()
        ),
    )
    .unwrap();
    let h = Harness::with_tracer(wrapper);
    let (id, mut events) = h
        .run_source("for i in range(20000):\n    x = [i] * 20\n")
        .await;
    let done = events.done().await;
    let run = h.runner.get(id).unwrap();
    let stored: u64 = rusqlite::Connection::open(&run.db)
        .unwrap()
        .query_row("SELECT COUNT(*) FROM steps", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        (status_of(&done), steps_of(&done)),
        ("error", stored),
        "{:?}",
        events.seen
    );
    assert!(stored > 0 && stored < 20000);
    assert!(trace::get_steps(&run.db, stored, 0, stored).is_ok());
    let errors = events
        .seen
        .iter()
        .filter(|e| matches!(e, RunEvent::Error { .. }))
        .count();
    assert_eq!(errors, 1, "{:?}", events.seen);
}

/// Windows: the process is created suspended and `Tree::new` puts it in its job before it runs.
#[cfg(windows)]
mod windows {
    use super::*;
    use stepscope_lib::tree::Tree;

    /// CREATE_NO_WINDOW | CREATE_SUSPENDED, as the runner spawns the tracer.
    fn suspended(code: &str) -> tokio::process::Command {
        let mut cmd = tokio::process::Command::new(common::python());
        cmd.args(["-c", code])
            .creation_flags(0x0800_0000 | 0x0000_0004);
        cmd
    }

    #[tokio::test]
    async fn a_suspended_process_is_contained_and_resumed() {
        let root = tempfile::tempdir().unwrap();
        let ran = root.path().join("ran");
        let code = format!(
            "import time; open({:?}, 'w').write('x'); time.sleep(300)",
            ran.to_string_lossy()
        );
        let mut child = suspended(&code).spawn().unwrap();
        let pid = child.id().unwrap();
        let tree = Tree::new(&child, "tag").expect("job setup on a live suspended process");
        // A suspended process writes nothing: the file shows that it runs.
        wait_for_file(&ran).await;
        assert!(
            process_alive(pid),
            "the process should be running after Tree::new"
        );
        tree.kill();
        child.wait().await.unwrap();
        assert!(!process_alive(pid));
    }

    #[tokio::test]
    async fn a_descendant_started_on_the_first_line_is_killed_with_the_tree() {
        let root = tempfile::tempdir().unwrap();
        let pid_file = root.path().join("child_pid");
        let code = format!(
            "import subprocess, sys, time\n\
             p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(300)'])\n\
             open({:?}, 'w').write(str(p.pid))\n\
             time.sleep(300)\n",
            pid_file.to_string_lossy()
        );
        let mut child = suspended(&code).spawn().unwrap();
        let tree = Tree::new(&child, "tag").unwrap();
        let descendant: u32 = wait_for_file(&pid_file).await.parse().unwrap();
        assert!(process_alive(descendant));
        tree.kill();
        child.wait().await.unwrap();
        wait_gone(descendant).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_timeline_requests_match_a_sequential_one() {
    let h = Harness::new();
    let (run, _) = h.finished(&"x = 1\n".repeat(600)).await;
    let breakpoints = vec![trace::SourceLine {
        file_id: 0,
        line: 5,
    }];
    let sequential =
        serde_json::to_value(run.timeline(50, Some(breakpoints.clone())).await.unwrap()).unwrap();
    let mut tasks = vec![];
    for _ in 0..8 {
        let (run, breakpoints) = (run.clone(), breakpoints.clone());
        tasks.push(tokio::spawn(async move {
            serde_json::to_value(run.timeline(50, Some(breakpoints)).await.unwrap()).unwrap()
        }));
    }
    for task in tasks {
        assert_eq!(task.await.unwrap(), sequential);
    }
}

#[tokio::test]
async fn a_database_that_cannot_be_created_ends_as_a_storage_error() {
    // The tracer reports the failure before any step exists, then ends with `done`, or dies.
    let storage = "send(t='storage_error', steps=0, message='disk I/O error')\n";
    for tail in [
        "send(t='done', status='error', steps=0)\n",
        // A wrong count in `done` cannot make missing steps readable.
        "send(t='done', status='error', steps=5)\n",
        "os._exit(1)\n",
        // A `done` that claims success cannot hide the failure.
        "send(t='done', status='ok', steps=5)\n",
    ] {
        let (_h, _id, mut events) = run_fake(&format!("hello()\n{storage}{tail}")).await;
        let done = events.done().await;
        assert_eq!(
            (status_of(&done), steps_of(&done)),
            ("error", 0),
            "{tail}: {:?}",
            events.seen
        );
        let errors: Vec<_> = events
            .seen
            .iter()
            .filter(
                |e| matches!(e, RunEvent::Error { message } if message.contains("disk I/O error")),
            )
            .collect();
        assert_eq!(errors.len(), 1, "{tail}: {:?}", events.seen);
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn stop_spares_a_process_whose_environment_only_contains_the_marker() {
    let h = Harness::new();
    // The program reports its own run's tag, so parallel tests cannot supply another one.
    let (id, mut events) = h
        .run_source(
            "import os, time\nopen('tag', 'w').write(os.environ['STEPSCOPE_RUN'])\nwhile True:\n    time.sleep(0.01)\n",
        )
        .await;
    let tag = wait_for_file(&h.root().join("tag")).await;
    events.until(is_progress).await;
    let value = format!("x{}={tag}", stepscope_lib::tree::TAG_VAR);
    // A sibling appends to its file every 10 ms: it is running (with its own environment) once
    // the file has a byte, and it is alive while the file grows.
    let beat = |name: &str| {
        let file = h.root().join(name);
        let mut cmd = std::process::Command::new(common::python());
        cmd.arg("-c")
            .arg("import sys, time\nwhile True:\n    open(sys.argv[1], 'a').write('x')\n    time.sleep(0.01)\n")
            .arg(&file);
        (cmd, file)
    };
    // Same text as the real entry, but as the tail of another variable.
    let (mut cmd, sibling_beats) = beat("sibling");
    let mut sibling = cmd.env("OTHER", &value).spawn().unwrap();
    // Same text as the real entry plus a suffix, as its own entry.
    let (mut cmd, suffixed_beats) = beat("suffixed");
    let mut suffixed = cmd
        .env(stepscope_lib::tree::TAG_VAR, format!("{tag}-x"))
        .spawn()
        .unwrap();
    let beats = |file: &Path| std::fs::metadata(file).map_or(0, |m| m.len());
    wait_until("the siblings did not start", || {
        beats(&sibling_beats) > 0 && beats(&suffixed_beats) > 0
    })
    .await;
    h.runner.get(id).unwrap().stop().await;
    assert_eq!(status_of(&events.done().await), "stopped");
    // The kills are sent. A process killed now writes at most one more byte, so two more show
    // that a sibling is alive.
    let (sibling_at_stop, suffixed_at_stop) = (beats(&sibling_beats), beats(&suffixed_beats));
    wait_until("a sibling was killed", || {
        beats(&sibling_beats) >= sibling_at_stop + 2
            && beats(&suffixed_beats) >= suffixed_at_stop + 2
    })
    .await;
    assert!(sibling.try_wait().unwrap().is_none());
    assert!(suffixed.try_wait().unwrap().is_none());
    sibling.kill().unwrap();
    sibling.wait().unwrap();
    suffixed.kill().unwrap();
    suffixed.wait().unwrap();
}

/// A config for the app environment, whose first use creates the venv (a few seconds): the program
/// writes `marker` when it runs.
fn marker_config(h: &Harness, marker: &Path) -> stepscope_lib::runner::RunConfig {
    let mut cfg = h.config(&format!("open({:?}, 'w').write('ran')\n", marker));
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    cfg
}

/// Returns once `python -m venv` has started creating the app environment (its folder exists), which goes
/// on for seconds (ensurepip): what follows lands inside the preparation, not after it. The folder
/// appears only after the copy of the bundled Python to the runtime folder (about 110 MB), which
/// takes longer when many tests run at once: wait up to 60 s.
async fn wait_for_env_creation(h: &Harness) {
    let env = h.dir.path().join("env");
    for _ in 0..12_000 {
        if env.exists() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("the app environment was never created");
}

#[tokio::test]
async fn a_start_cancelled_during_the_environment_preparation_never_spawns() {
    let h = Harness::new();
    let mut cfg = h.config(SLEEPS);
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    let cancel = async {
        wait_for_env_creation(&h).await;
        h.runner.cancel_start();
    };
    let (started, ()) = tokio::join!(h.runner.start(cfg, |_| {}), cancel);
    assert!(started.unwrap_err().contains("cancelled"));
    assert!(h.runner.get(1).is_err());
    assert_nothing_spawned(&h);
}

#[tokio::test]
async fn an_older_start_never_replaces_a_newer_one() {
    let h = Harness::new();
    let (old_marker, new_marker) = (h.dir.path().join("old.txt"), h.dir.path().join("new.txt"));
    let newer = async {
        wait_for_env_creation(&h).await;
        h.runner.start(marker_config(&h, &new_marker), |_| {}).await
    };
    let (older, newer) = tokio::join!(
        h.runner.start(marker_config(&h, &old_marker), |_| {}),
        newer
    );
    assert!(older.unwrap_err().contains("newer"));
    let id = newer.unwrap();
    wait_for_file(&new_marker).await;
    assert!(h.runner.get(id).is_ok());
    assert!(!old_marker.exists());
}

#[tokio::test]
async fn a_cancel_with_no_start_pending_does_not_affect_later_starts() {
    let h = Harness::new();
    h.runner.cancel_start();
    let (_, mut events) = h.run_source("x = 1\n").await;
    assert_eq!(status_of(&events.done().await), "ok");
}

#[tokio::test]
async fn cancelling_a_start_leaves_the_run_that_already_started() {
    let h = Harness::new();
    let (id, mut events) = h.run_source("x = 1\n").await;
    h.runner.cancel_start();
    assert_eq!(status_of(&events.done().await), "ok");
    assert!(h.runner.get(id).is_ok());
}

#[tokio::test]
async fn a_cancel_that_comes_right_before_the_spawn_still_refuses_the_start() {
    let h = Harness::new();
    let (previous, previous_db) = running_program(&h).await;
    let cfg = h.config(SLEEPS);
    // The start waits at the gate, past every earlier check: only the check under the publication lock is left.
    let gate = h.runner.launch_gate.lock().await;
    let cancel = async {
        wait_at_the_launch_gate(&previous_db).await;
        h.runner.cancel_start();
        drop(gate);
    };
    let (started, ()) = tokio::join!(h.runner.start(cfg, |_| {}), cancel);
    assert!(started.unwrap_err().contains("cancelled"));
    assert!(h.runner.get(previous + 1).is_err());
    assert_nothing_spawned(&h);
}

#[tokio::test]
async fn a_newer_start_that_arrives_right_before_the_spawn_refuses_the_older_one() {
    let h = Harness::new();
    let (_, previous_db) = running_program(&h).await;
    let (old_marker, new_marker) = (h.dir.path().join("old.txt"), h.dir.path().join("new.txt"));
    let marker = |m: &Path| h.config(&format!("open({:?}, 'w').write('ran')\n", m));
    let (old_cfg, new_cfg) = (marker(&old_marker), marker(&new_marker));
    let gate = h.runner.launch_gate.lock().await;
    let newer = async {
        wait_at_the_launch_gate(&previous_db).await;
        let started = h.runner.start(new_cfg, |_| {});
        let release = async {
            // The first poll of `started` takes its ticket, then the older start can go on.
            tokio::task::yield_now().await;
            drop(gate);
        };
        tokio::join!(started, release).0
    };
    let (older, newer) = tokio::join!(h.runner.start(old_cfg, |_| {}), newer);
    assert!(older.unwrap_err().contains("newer"));
    let id = newer.unwrap();
    wait_for_file(&new_marker).await;
    assert!(h.runner.get(id).is_ok());
    assert!(!old_marker.exists());
}

const VERIFIED: &str = "print('verified')\n";
/// SHA-256 of `VERIFIED`.
const VERIFIED_SHA256: &str = "17121d1078a8a8c0a3aff8e1d98ff19aef8873246cf94af093b396c1104e8cbb";

#[tokio::test]
async fn a_file_replaced_after_the_ui_verified_it_is_refused_before_it_runs() {
    let h = Harness::new();
    let mut cfg = h.config(VERIFIED);
    cfg.entry_sha256 = Some(VERIFIED_SHA256.into());
    // an external save after the check, before the tracer opens the file
    std::fs::write(&cfg.entry, "print('replacement')\nprint('more')\n").unwrap();
    let (id, mut events) = h.start(cfg).await;
    let done = events.done().await;
    assert_eq!((status_of(&done), steps_of(&done)), ("source_changed", 0));
    assert!(
        !format!("{:?}", events.seen).contains("replacement"),
        "{:?}",
        events.seen
    );
    let run = h.runner.get(id).unwrap();
    assert_eq!(run.readable(), 0);
    assert!(trace::get_steps(&run.db, 0, 0, 1).is_err());
}

#[tokio::test]
async fn the_file_the_ui_verified_runs() {
    let h = Harness::new();
    let mut cfg = h.config(VERIFIED);
    cfg.entry_sha256 = Some(VERIFIED_SHA256.into());
    let (id, mut events) = h.start(cfg).await;
    let done = events.done().await;
    assert_eq!(status_of(&done), "ok");
    assert_eq!(output_text(&h.runner.get(id).unwrap()), "verified\n");
}

/// Whether any bucket of the timeline is uncaught, and whether any is an exception.
async fn timeline_marks(run: &stepscope_lib::runner::Run) -> (bool, bool) {
    let t = serde_json::to_value(run.timeline(100, None).await.unwrap()).unwrap();
    let any = |key: &str| {
        t["buckets"]
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b[key] == true)
    };
    (any("uncaught"), any("exception"))
}

const RAISES_THEN_ATEXIT_INPUT: &str =
    "import atexit\natexit.register(lambda: input('bye? '))\nraise ValueError('x')\n";

#[tokio::test]
async fn uncaught_buckets_appear_only_with_done_exception() {
    let h = Harness::new();
    let (id, mut events) = h.run_source(RAISES_THEN_ATEXIT_INPUT).await;
    let run = h.runner.get(id).unwrap();
    events
        .until(|e| matches!(e, RunEvent::InputRequest { .. }))
        .await;
    // The exception is in the trace, but the run is not over: the handler still waits.
    assert_eq!(timeline_marks(&run).await, (false, true));
    run.send_input(Some("x".into())).await.unwrap();
    assert_eq!(status_of(&events.done().await), "exception");
    assert_eq!(timeline_marks(&run).await, (true, true));
}

#[tokio::test]
async fn a_stop_in_the_exit_handler_leaves_no_uncaught_bucket() {
    let h = Harness::new();
    let (id, mut events) = h.run_source(RAISES_THEN_ATEXIT_INPUT).await;
    let run = h.runner.get(id).unwrap();
    events
        .until(|e| matches!(e, RunEvent::InputRequest { .. }))
        .await;
    run.stop().await;
    assert_eq!(status_of(&events.done().await), "stopped");
    assert_eq!(timeline_marks(&run).await, (false, true));
}

/// N6: a child the program started in its own session is gone within 1 s of Stop or Close.
#[cfg(target_os = "macos")]
async fn detached_child_is_gone_within_a_second(via_close: bool) {
    let h = Harness::new();
    let source = format!(
        "import subprocess, sys, time\n\
         sleeper = 'import os, time; open({0:?}, \"w\").write(str(os.getpid())); time.sleep(300)'\n\
         subprocess.Popen([sys.executable, '-c', sleeper], start_new_session=True)\n\
         while True:\n    time.sleep(0.01)\n",
        h.root().join("pid").to_string_lossy()
    );
    let (id, mut events) = h.run_source(&source).await;
    let pid: u32 = wait_for_file(&h.root().join("pid")).await.parse().unwrap();
    events.until(is_progress).await;
    if via_close {
        h.runner.close(id).await.unwrap();
    } else {
        h.runner.get(id).unwrap().stop().await;
        assert_eq!(status_of(&events.done().await), "stopped");
    }
    let deadline = Instant::now() + Duration::from_secs(1);
    while !gone(pid) {
        assert!(
            Instant::now() < deadline,
            "the detached child {pid} is still alive 1 s after the run ended"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn stop_kills_a_detached_child_within_a_second() {
    detached_child_is_gone_within_a_second(false).await;
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn close_kills_a_detached_child_within_a_second() {
    detached_child_is_gone_within_a_second(true).await;
}
