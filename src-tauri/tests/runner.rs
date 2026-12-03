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
    assert_eq!(output_text(&run), "Name? hi Ada\n");
    // The run is not waiting any more.
    assert!(run.send_input(None).await.is_err());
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
    run.stop();
    let done = events.done().await;
    assert!(started.elapsed() < Duration::from_secs(1));
    assert_eq!(status_of(&done), "stopped");
    assert!(steps_of(&done) >= n);
    let n = run.readable();
    assert!(trace::get_steps(&run.db, n, 0, 1).is_ok());

    // A second stop resolves without a second done.
    run.stop();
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
    h.runner.get(id).unwrap().stop();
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
import os, threading, time
os.write(1, b'raw \\xc3\\xa8\\n')
def late():
    time.sleep(0.5)
    os.write(1, b'late\\n')
threading.Thread(target=late).start()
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
async fn malformed_config_rejects_and_spawn_failure_is_an_event() {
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

    let mut cfg = h.config("x = 1\n");
    cfg.interpreter = "/nonexistent/python".into();
    let (id, mut events) = h.start(cfg).await;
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
    assert!(h.runner.get(id).unwrap().send_input(None).await.is_err());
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
    h.runner.get(id).unwrap().stop();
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
            h.runner.shutdown();
            assert!(!folder.exists());
        } else {
            h.finished("x = 1\n").await;
        }
        wait_gone(child).await;
    }
}

/// A program whose non-daemon thread keeps the process alive after the tracer sent `done`.
fn lingering_program(root: &Path) -> String {
    format!(
        "import os, threading, time\n\
         open({:?}, 'w').write(str(os.getpid()))\n\
         threading.Thread(target=lambda: time.sleep(300)).start()\n",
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
        assert!(!gone(pid), "the process should outlive done");
        match action {
            "stop" => h.runner.get(id).unwrap().stop(),
            "start" => drop(h.finished("x = 1\n").await),
            _ => h.runner.shutdown(),
        }
        wait_gone(pid).await;
        events.settle(200).await;
        assert_eq!(events.done_count(), 1, "{action}");
    }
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
    run.stop();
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
    h.runner.close(id).unwrap();
    assert!(!db.exists());
    wait_gone(child).await;
    assert_eq!(h.runner.get(id).err().as_deref(), Some("unknown run"));
    assert_eq!(h.runner.close(id).err().as_deref(), Some("unknown run"));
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
