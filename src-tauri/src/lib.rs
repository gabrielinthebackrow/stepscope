pub mod pyenv;
pub mod runner;
pub mod trace;
pub mod tree;

use std::path::PathBuf;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};

use runner::{RunConfig, RunEvent, Runner};
use trace::{FindQuery, Res, SourceLine};

#[tauri::command]
async fn start_run(
    runner: State<'_, Runner>,
    cfg: RunConfig,
    on_event: Channel<RunEvent>,
) -> Res<u64> {
    runner
        .start(cfg, move |event| {
            let _ = on_event.send(event);
        })
        .await
}

/// Path of the app environment's Python, the default interpreter for `start_run`.
#[tauri::command]
async fn get_app_interpreter(runner: State<'_, Runner>) -> Res<String> {
    Ok(runner.app_python().to_string_lossy().into_owned())
}

#[tauri::command]
async fn stop_run(runner: State<'_, Runner>, run_id: u64) -> Res<()> {
    runner.get(run_id)?.stop().await;
    Ok(())
}

/// Closing the tab: kills the run and deletes its trace.
#[tauri::command]
async fn close_run(runner: State<'_, Runner>, run_id: u64) -> Res<()> {
    runner.close(run_id).await
}

#[tauri::command]
async fn send_input(runner: State<'_, Runner>, run_id: u64, value: Option<String>) -> Res<()> {
    runner.get(run_id)?.send_input(value).await
}

#[tauri::command]
async fn continue_run(runner: State<'_, Runner>, run_id: u64, limit: u64) -> Res<()> {
    runner.get(run_id)?.continue_run(limit).await
}

#[tauri::command]
async fn get_steps(
    runner: State<'_, Runner>,
    run_id: u64,
    from: u64,
    to: u64,
) -> Res<trace::StepBatch> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_steps(db, n, from, to))
        .await
}

#[tauri::command]
async fn get_output(
    runner: State<'_, Runner>,
    run_id: u64,
    upto: u64,
    offset: u64,
    limit: u64,
) -> Res<trace::OutputPage> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_output(db, n, upto, offset, limit))
        .await
}

#[tauri::command]
async fn get_timeline(
    runner: State<'_, Runner>,
    run_id: u64,
    buckets: u64,
    breakpoints: Option<Vec<SourceLine>>,
) -> Res<trace::Timeline> {
    runner.get(run_id)?.timeline(buckets, breakpoints).await
}

#[tauri::command]
async fn find_step(runner: State<'_, Runner>, run_id: u64, query: FindQuery) -> Res<Option<u64>> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::find_step(db, n, &query))
        .await
}

#[tauri::command]
async fn get_calls(
    runner: State<'_, Runner>,
    run_id: u64,
    parent: u64,
    offset: u64,
    limit: u64,
) -> Res<trace::CallsPage> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_calls(db, n, parent, offset, limit))
        .await
}

#[tauri::command]
async fn get_exceptions(runner: State<'_, Runner>, run_id: u64) -> Res<Vec<trace::ExceptionRow>> {
    runner.get(run_id)?.query(trace::get_exceptions).await
}

#[tauri::command]
async fn get_files(runner: State<'_, Runner>, run_id: u64) -> Res<Vec<trace::TraceFile>> {
    runner.get(run_id)?.query(trace::get_files).await
}

/// Startup (TDD 5.2, 5.3): removes the traces of dead sessions, registers the runner and
/// starts creating the app environment, so the first run does not wait for it.
/// `resources` is the `resources` folder of the bundle.
fn setup<R: Runtime>(app: &AppHandle<R>, runs_dir: PathBuf, resources: PathBuf, env_dir: PathBuf) {
    runner::cleanup_stale(&runs_dir);
    app.manage(Runner::new(
        runs_dir,
        resources.join("tracer").join("run.py"),
        pyenv::bundled_python(&resources),
        env_dir,
    ));
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = handle.state::<Runner>().ensure_env().await {
            eprintln!("{e}");
        }
    });
}

/// App close (TDD 5.3): kills the active run and deletes the traces.
fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &tauri::RunEvent) {
    if let tauri::RunEvent::Exit = event {
        tauri::async_runtime::block_on(app.state::<Runner>().shutdown());
    }
}

/// The command list, shared by the app and the tests so they cannot drift apart.
fn invoke_handler<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        get_app_interpreter,
        start_run,
        stop_run,
        close_run,
        send_input,
        continue_run,
        get_steps,
        get_output,
        get_timeline,
        find_step,
        get_calls,
        get_exceptions,
        get_files
    ]
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_os::init())
        .setup(|app| {
            setup(
                app.handle(),
                app.path().app_cache_dir()?.join("runs"),
                app.path().resource_dir()?.join("resources"),
                app.path().app_data_dir()?.join("env"),
            );
            Ok(())
        })
        .invoke_handler(invoke_handler())
        .build(tauri::generate_context!())
        .expect("error while building Stepscope");
    app.run(|app, event| on_run_event(app, &event));
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::mpsc::{channel, Receiver};
    use std::time::{Duration, Instant};

    use serde_json::{json, Value};
    use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
    use tauri::test::{
        get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY,
    };
    use tauri::webview::InvokeRequest;
    use tauri::WebviewWindow;

    use super::*;

    type Window = WebviewWindow<MockRuntime>;

    fn resources() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")
    }

    fn new_runner(dir: &Path) -> Runner {
        let resources = resources();
        Runner::new(
            dir.join("runs"),
            resources.join("tracer").join("run.py"),
            pyenv::bundled_python(&resources),
            dir.join("env"),
        )
    }

    /// The `cfg` argument of start_run as the frontend sends it. Writes `main.py` in `dir/proj`.
    fn cfg_json(dir: &Path, source: &str) -> Value {
        let root = dir.join("proj");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("main.py"), source).unwrap();
        json!({
            "interpreter": pyenv::bundled_python(&resources()), "entry": root.join("main.py"),
            "root": root, "single_file": false, "args": [], "limit": 0, "preview": 100,
            "primitives": "inline", "show_stdlib": false, "exclude": [],
        })
    }

    /// Mock app with the real handlers. Channel messages arrive on the returned receiver.
    fn build_app(runner: Option<Runner>) -> (tauri::App<MockRuntime>, Window, Receiver<Value>) {
        let (tx, rx) = channel();
        let mut builder = mock_builder().channel_interceptor(move |_, _, _, body| {
            if let InvokeResponseBody::Json(text) = body {
                drop(tx.send(serde_json::from_str(text).unwrap()));
            }
            true
        });
        if let Some(runner) = runner {
            builder = builder.manage(runner);
        }
        let app = builder
            .invoke_handler(invoke_handler())
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        (app, window, rx)
    }

    fn call(window: &Window, cmd: &str, args: Value) -> Result<Value, Value> {
        let request = InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        get_ipc_response(window, request).map(|body| body.deserialize().unwrap())
    }

    /// Reads channel messages up to the first `done`.
    fn events_until_done(rx: &Receiver<Value>) -> Vec<Value> {
        let mut events = vec![];
        loop {
            events.push(rx.recv_timeout(Duration::from_secs(60)).unwrap());
            if events.last().unwrap()["t"] == "done" {
                return events;
            }
        }
    }

    fn wait_for_file(path: &Path) -> String {
        let end = Instant::now() + Duration::from_secs(30);
        while Instant::now() < end {
            if let Ok(text) = std::fs::read_to_string(path) {
                if !text.is_empty() {
                    return text;
                }
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("{} was not written", path.display());
    }

    fn wait_until(what: &str, f: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(60);
        while !f() {
            assert!(Instant::now() < end, "timeout: {what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// A mock app whose runner already ran `x = 1; y = 2` through the start_run command.
    fn app_with_finished_run() -> (tauri::App<MockRuntime>, Window, u64, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let (app, window, rx) = build_app(Some(new_runner(dir.path())));
        let cfg = cfg_json(dir.path(), "x = 1\ny = 2\n");
        let id = call(
            &window,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:1"}),
        )
        .unwrap();
        events_until_done(&rx);
        (app, window, id.as_u64().unwrap(), dir)
    }

    /// Everything the frontend reads for one program run through the real commands. `picks`
    /// holds `get_steps(i, i + 1)` for a few steps (the batches start at the nearest keyframe)
    /// and `reference` the states of the same steps rebuilt by tracer/tests/reconstruct.py.
    fn dump_program(source: &str) -> Value {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, rx) = build_app(Some(new_runner(dir.path())));
        let cfg = cfg_json(dir.path(), source);
        let id = call(
            &w,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:1"}),
        )
        .unwrap();
        let events = events_until_done(&rx);
        let q = |cmd: &str, mut args: Value| {
            args["runId"] = id.clone();
            call(&w, cmd, args).unwrap()
        };
        let steps = events.last().unwrap()["steps"].as_u64().unwrap();
        let mut indexes: Vec<u64> = [199, 200, 201, 350, steps - 1]
            .into_iter()
            .filter(|i| *i < steps)
            .collect();
        indexes.dedup();
        let picks: Vec<Value> = indexes
            .iter()
            .map(|i| q("get_steps", json!({"from": i, "to": i + 1})))
            .collect();

        let runs = dir.path().join("runs");
        let pid_dir = std::fs::read_dir(&runs).unwrap().next().unwrap().unwrap();
        let db = std::fs::read_dir(pid_dir.path())
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.extension().is_some_and(|e| e == "sqlite"))
            .unwrap();
        let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tracer/tests");
        let script = "import json, sys\nsys.path.insert(0, sys.argv[1])\nimport reconstruct\n\
                      t = reconstruct.Trace(sys.argv[2])\n\
                      print(json.dumps([t.state(int(i)) for i in sys.argv[3:]]))";
        let reference = std::process::Command::new(pyenv::bundled_python(&resources()))
            .args(["-c", script])
            .arg(tests)
            .arg(&db)
            .args(indexes.iter().map(|i| i.to_string()))
            .output()
            .unwrap();
        assert!(reference.status.success(), "{reference:?}");

        json!({
            "source": source,
            "events": events,
            "steps": q("get_steps", json!({"from": 0, "to": steps})),
            "output": q("get_output", json!({"upto": steps, "offset": 0, "limit": 100})),
            "calls": q("get_calls", json!({"parent": 0, "offset": 0, "limit": 100})),
            "timeline": q("get_timeline", json!({"buckets": 4})),
            "files": q("get_files", json!({})),
            "exceptions": q("get_exceptions", json!({})),
            "indexes": indexes,
            "picks": picks,
            "reference": serde_json::from_slice::<Value>(&reference.stdout).unwrap(),
        })
    }

    /// Input of `src/trace/e2e.test.ts`: sample programs run through the real commands. Writes
    /// every reply the frontend reads to the file named by STEPSCOPE_E2E_OUT.
    #[test]
    #[ignore = "run by src/trace/e2e.test.ts"]
    fn dump_trace_for_frontend() {
        let out = std::env::var("STEPSCOPE_E2E_OUT").unwrap();
        let dump = json!({
            "basic": dump_program("def add(a, b):\n    total = a + b\n    return total\n\nxs = [1, 2]\nxs.append(add(3, 4))\nprint(xs)\n"),
            // More than 400 steps: keyframes at 0, 200 and 400.
            "long": dump_program("xs = []\nfor i in range(300):\n    xs.append(i)\n"),
            "uncaught": dump_program("xs = [1, 2]\nprint(xs[5])\n"),
        });
        std::fs::write(out, dump.to_string()).unwrap();
    }

    #[test]
    fn every_frontend_command_is_registered() {
        // The Commands interface of types.ts: its entries are the 2-space-indented keys.
        let types = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/trace/types.ts"),
        )
        .unwrap();
        let body = types.split("export interface Commands {").nth(1).unwrap();
        let body = body.split("\n}").next().unwrap();
        let names: Vec<&str> = body
            .lines()
            .filter(|l| l.starts_with("  ") && !l.starts_with("   "))
            .filter_map(|l| l.trim().split_once(": {").map(|(name, _)| name))
            .collect();
        assert_eq!(names.len(), 13, "{names:?}");
        let (_app, w, _rx) = build_app(None);
        for name in names {
            let err = call(&w, name, json!({})).err().map(|e| e.to_string());
            assert!(
                !err.unwrap_or_default().contains("not found"),
                "{name} is not registered"
            );
        }
    }

    #[test]
    fn start_run_binds_cfg_and_channel() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, rx) = build_app(Some(new_runner(dir.path())));
        let cfg = cfg_json(dir.path(), "x = 1\n");
        let id = call(
            &w,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:7"}),
        )
        .unwrap();
        assert_eq!(id, json!(1));
        let events = events_until_done(&rx);
        let kinds: Vec<_> = events.iter().map(|e| e["t"].as_str().unwrap()).collect();
        assert_eq!(kinds.last(), Some(&"done"));
        assert!(
            kinds.contains(&"progress")
                && kinds.iter().position(|k| *k == "progress")
                    < kinds.iter().position(|k| *k == "done")
        );
        let done = events.last().unwrap();
        assert_eq!(
            (done["status"].as_str(), done["steps"].as_u64().unwrap() > 0),
            (Some("ok"), true)
        );

        // A relative entry path rejects with a string.
        let mut relative = cfg_json(dir.path(), "x = 1\n");
        relative["entry"] = json!("main.py");
        let err = call(
            &w,
            "start_run",
            json!({"cfg": relative, "onEvent": "__CHANNEL__:8"}),
        )
        .unwrap_err();
        assert!(err.as_str().unwrap().contains("absolute"));
        // The binding is camelCase for the argument names, snake_case inside cfg.
        let mut camel = cfg_json(dir.path(), "x = 1\n");
        camel["singleFile"] = camel["single_file"].take();
        assert!(call(
            &w,
            "start_run",
            json!({"cfg": camel, "onEvent": "__CHANNEL__:9"})
        )
        .is_err());
        assert!(call(
            &w,
            "start_run",
            json!({"cfg": cfg_json(dir.path(), "x = 1\n"), "on_event": "__CHANNEL__:9"})
        )
        .is_err());
    }

    #[test]
    fn every_command_with_a_run_id_rejects_an_unknown_run() {
        let (_app, w, _id, _dir) = app_with_finished_run();
        let unknown = json!("unknown run");
        let cases = [
            ("stop_run", json!({})),
            ("close_run", json!({})),
            ("send_input", json!({"value": null})),
            ("continue_run", json!({"limit": 0})),
            ("get_steps", json!({"from": 0, "to": 1})),
            ("get_output", json!({"upto": 1, "offset": 0, "limit": 10})),
            ("get_timeline", json!({"buckets": 4})),
            (
                "find_step",
                json!({"query": {"kind": "step_over", "from": 0}}),
            ),
            ("get_calls", json!({"parent": 0, "offset": 0, "limit": 10})),
            ("get_exceptions", json!({})),
            ("get_files", json!({})),
        ];
        for (cmd, mut args) in cases {
            args["runId"] = json!(999);
            assert_eq!(call(&w, cmd, args), Err(unknown.clone()), "{cmd}");
        }
    }

    #[test]
    fn commands_map_their_arguments_and_results() {
        let (_app, w, id, dir) = app_with_finished_run();
        let run = |extra: Value| {
            let mut args = extra;
            args["runId"] = json!(id);
            args
        };
        let steps = call(&w, "get_steps", run(json!({"from": 0, "to": 2}))).unwrap();
        assert_eq!(steps["keyframe_idx"], 0);
        assert_eq!(steps["steps"].as_array().unwrap().len(), 2);
        assert_eq!(steps["steps"][0]["data"]["frames"][0]["name"], "<module>");
        assert!(call(&w, "get_steps", run(json!({"from": 2, "to": 2}))).is_err());

        let output = call(
            &w,
            "get_output",
            run(json!({"upto": 100, "offset": 0, "limit": 10})),
        )
        .unwrap();
        assert_eq!(output, json!({"chunks": [], "total": 0}));
        let timeline = call(&w, "get_timeline", run(json!({"buckets": 2}))).unwrap();
        assert_eq!(timeline["buckets"].as_array().unwrap().len(), 2);
        let found = call(
            &w,
            "find_step",
            run(json!({"query": {"kind": "step_over", "from": 0}})),
        )
        .unwrap();
        assert!(found.is_u64());
        let calls = call(
            &w,
            "get_calls",
            run(json!({"parent": 0, "offset": 0, "limit": 10})),
        )
        .unwrap();
        assert_eq!(calls["total"], 1);
        assert_eq!(
            call(&w, "get_exceptions", run(json!({}))).unwrap(),
            json!([])
        );
        let files = call(&w, "get_files", run(json!({}))).unwrap();
        assert!(files[0]["path"].as_str().unwrap().ends_with("main.py"));
        assert!(call(&w, "send_input", run(json!({"value": null}))).is_err());
        assert!(call(&w, "continue_run", run(json!({"limit": 0}))).is_err());

        let python = call(&w, "get_app_interpreter", json!({})).unwrap();
        let expected = pyenv::venv_python(&dir.path().join("env"));
        assert_eq!(python.as_str().unwrap(), expected.to_string_lossy());

        assert_eq!(call(&w, "stop_run", run(json!({}))), Ok(Value::Null));
        assert_eq!(call(&w, "close_run", run(json!({}))), Ok(Value::Null));
        assert_eq!(
            call(&w, "get_files", run(json!({}))),
            Err(json!("unknown run"))
        );
    }

    /// Reads channel messages up to and including the first one with `t == kind`.
    fn events_until(rx: &Receiver<Value>, kind: &str) -> Vec<Value> {
        let mut events = vec![];
        loop {
            events.push(rx.recv_timeout(Duration::from_secs(60)).unwrap());
            if events.last().unwrap()["t"] == kind {
                return events;
            }
        }
    }

    /// `run()` reads `resource_dir()/resources`, which is where the tauri-build step puts
    /// every `bundle.resources` entry next to the binary (target/<profile>/resources). The
    /// mock resolver does not return real paths, so this checks that layout instead.
    #[test]
    fn the_build_places_python_and_tracer_under_resources() {
        let profile_dir = Path::new(env!("OUT_DIR"))
            .ancestors()
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n == "debug" || n == "release")
            })
            .unwrap();
        let resources = profile_dir.join("resources");
        assert!(pyenv::bundled_python(&resources).is_file());
        assert!(resources.join("tracer").join("run.py").is_file());
    }

    #[test]
    fn the_bundle_ships_exactly_python_and_tracer_as_resources() {
        let conf =
            std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"))
                .unwrap();
        let conf: Value = serde_json::from_str(&conf).unwrap();
        assert_eq!(
            conf["bundle"]["resources"],
            json!(["resources/python", "resources/tracer"])
        );
    }

    #[test]
    fn send_input_delivers_the_typed_text_through_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, rx) = build_app(Some(new_runner(dir.path())));
        let cfg = cfg_json(dir.path(), "name = input('Name? ')\nprint('hi', name)\n");
        let id = call(
            &w,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:1"}),
        )
        .unwrap();
        let events = events_until(&rx, "input_request");
        assert_eq!(events.last().unwrap()["prompt"], "Name? ");
        let sent = call(&w, "send_input", json!({"runId": id, "value": "Ada"}));
        assert_eq!(sent, Ok(Value::Null));
        let done = events_until_done(&rx);
        assert_eq!(done.last().unwrap()["status"], "ok");
        let steps = done.last().unwrap()["steps"].clone();
        let output = call(
            &w,
            "get_output",
            json!({"runId": id, "upto": steps, "offset": 0, "limit": 10}),
        )
        .unwrap();
        let text: String = output["chunks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["text"].as_str().unwrap())
            .collect();
        assert!(text.contains("hi Ada\n"), "{text:?}");
    }

    #[test]
    fn continue_run_resumes_a_limit_pause_through_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, rx) = build_app(Some(new_runner(dir.path())));
        let mut cfg = cfg_json(dir.path(), "for i in range(20):\n    x = i\n");
        cfg["limit"] = json!(3);
        let id = call(
            &w,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:1"}),
        )
        .unwrap();
        let paused = events_until(&rx, "limit_reached");
        let steps = paused.last().unwrap()["steps"].as_u64().unwrap();
        assert_eq!(steps, 3);
        // The limit is an absolute count: the doubled value pauses again at exactly 2 * steps.
        let sent = call(&w, "continue_run", json!({"runId": id, "limit": 2 * steps}));
        assert_eq!(sent, Ok(Value::Null));
        let paused = events_until(&rx, "limit_reached");
        assert_eq!(paused.last().unwrap()["steps"], 2 * steps);
        assert_eq!(
            call(&w, "continue_run", json!({"runId": id, "limit": 0})),
            Ok(Value::Null)
        );
        let done = events_until_done(&rx);
        assert_eq!(done.last().unwrap()["status"], "ok");
    }

    #[test]
    fn setup_cleans_up_creates_the_environment_and_exit_kills_the_run() {
        let dir = tempfile::tempdir().unwrap();
        let (runs, env) = (dir.path().join("runs"), dir.path().join("env"));
        let python = pyenv::bundled_python(&resources());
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
        for pid in [dead_pid, live.id()] {
            std::fs::create_dir_all(runs.join(pid.to_string())).unwrap();
            std::fs::write(runs.join(pid.to_string()).join("1.sqlite"), b"x").unwrap();
        }

        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        setup(app.handle(), runs.clone(), resources(), env.clone());
        // TDD 5.3: leftovers of dead sessions go, live ones stay.
        assert!(!runs.join(dead_pid.to_string()).exists());
        assert!(runs.join(live.id().to_string()).exists());
        live.kill().unwrap();
        live.wait().unwrap();
        // TDD 5.2: the app environment appears without any start_run.
        let runner = app.state::<Runner>();
        wait_until("app environment", || runner.app_python().exists());
        tauri::async_runtime::block_on(runner.ensure_env()).unwrap();

        // TDD 5.3: closing the app kills the active run and deletes the traces.
        let pid_file = dir.path().join("pid");
        let source = format!(
            "import os, time\nopen({:?}, 'w').write(str(os.getpid()))\nwhile True:\n    time.sleep(0.01)\n",
            pid_file.to_string_lossy()
        );
        let cfg = serde_json::from_value(cfg_json(dir.path(), &source)).unwrap();
        tauri::async_runtime::block_on(runner.start(cfg, |_| {})).unwrap();
        let pid: u32 = wait_for_file(&pid_file).parse().unwrap();
        let own = runs.join(std::process::id().to_string());
        assert!(own.exists() && tree::process_alive(pid));
        on_run_event(app.handle(), &tauri::RunEvent::Ready);
        assert!(tree::process_alive(pid) && own.exists());
        on_run_event(app.handle(), &tauri::RunEvent::Exit);
        wait_until("tracer killed", || !tree::process_alive(pid));
        assert!(!own.exists());
    }
}
