pub mod atomic_write;
pub mod interpreters;
pub mod kv;
pub mod packages;
pub mod project;
pub mod pyenv;
pub mod runner;
pub mod trace;
pub mod tree;
pub mod update;

use std::path::{Path, PathBuf};

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::UpdaterExt;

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

/// The packages installed in the app environment (see `packages`).
#[tauri::command]
async fn pip_list(runner: State<'_, Runner>) -> Res<Vec<packages::PipPackage>> {
    runner.pip_list().await
}

/// Installs packages into the app environment, streaming pip's output to `on_event`.
#[tauri::command]
async fn pip_install(
    runner: State<'_, Runner>,
    spec: String,
    on_event: Channel<packages::PipEvent>,
) -> Res<packages::PipResult> {
    runner
        .pip_install(&spec, move |event| {
            let _ = on_event.send(event);
        })
        .await
}

/// Kills the running package installation, which then ends as `cancelled`.
#[tauri::command]
async fn pip_cancel(runner: State<'_, Runner>) -> Res<()> {
    runner.pip_cancel();
    Ok(())
}

/// The interpreters to offer (see `interpreters`): the app environment, PATH, the project's
/// virtual environments and conda. `root` is the project folder, absolute, or null.
#[tauri::command]
async fn list_interpreters(
    runner: State<'_, Runner>,
    root: Option<String>,
) -> Res<Vec<interpreters::Interpreter>> {
    if root.as_deref().is_some_and(|r| !Path::new(r).is_absolute()) {
        return Err("root must be an absolute path".into());
    }
    let found = interpreters::Discovery {
        path_var: std::env::var_os("PATH").unwrap_or_default(),
        root: root.map(PathBuf::from),
        conda: std::env::var_os("CONDA_EXE").unwrap_or_else(|| "conda".into()),
        py: cfg!(windows).then(|| "py".into()),
    };
    Ok(interpreters::discover(runner.app_python(), runner.bundled_python(), &found).await)
}

/// Saves a file whole or not at all (see `atomic_write`). The text is the new content of the file.
//NOTE: unlike the fs plugin's write, this command is not limited to the plugin's scope: the window only loads the app's own pages.
#[tauri::command]
async fn write_text_file_atomic(path: String, text: String) -> Res<()> {
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        atomic_write::write_atomic(Path::new(&target), &text)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| atomic_write::save_failed(Path::new(&path), &e))
}

/// The fields of `settings.json` or `session.json` in the app data folder, read from the file now (see `kv`).
#[tauri::command]
async fn kv_read<R: Runtime>(app: AppHandle<R>, name: String) -> Res<kv::Record> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || kv::read(&dir, &name).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Merges `set` into the file, after removing the fields of `remove`, then the entries of `merge` into its objects, under the lock of `kv::update_merging`.
#[tauri::command]
async fn kv_update<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    set: kv::Record,
    remove: Vec<String>,
    merge: Option<kv::Record>,
) -> Res<()> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        kv::update_merging(&dir, &name, set, &remove, &merge.unwrap_or_default())
            .map_err(|e| format!("cannot write {name}.json: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stop_run(runner: State<'_, Runner>, run_id: u64) -> Res<()> {
    runner.get(run_id)?.stop().await;
    Ok(())
}

/// Stop or discard of a launch that has not spawned yet: the pending `start_run` is refused.
#[tauri::command]
async fn cancel_start(runner: State<'_, Runner>) -> Res<()> {
    runner.cancel_start();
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
async fn locate_call(
    runner: State<'_, Runner>,
    run_id: u64,
    call_id: u64,
) -> Res<Vec<trace::CallStep>> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::locate_call(db, n, call_id))
        .await
}

/// The `.py` files under the absolute folder `root` (see `project`), for the sidebar.
#[tauri::command]
async fn list_project_files(root: String) -> Res<project::ProjectFiles> {
    tauri::async_runtime::spawn_blocking(move || project::list_project_files(Path::new(&root)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_exceptions(runner: State<'_, Runner>, run_id: u64) -> Res<Vec<trace::ExceptionRow>> {
    runner.get(run_id)?.query(trace::get_exceptions).await
}

#[tauri::command]
async fn get_problems(
    runner: State<'_, Runner>,
    run_id: u64,
    offset: u64,
    limit: u64,
) -> Res<trace::Problems> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_problems(db, n, offset, limit))
        .await
}

#[tauri::command]
async fn get_traceback(runner: State<'_, Runner>, run_id: u64, origin: u64) -> Res<Option<String>> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_traceback(db, n, origin))
        .await
}

#[tauri::command]
async fn get_exceptions_at(
    runner: State<'_, Runner>,
    run_id: u64,
    steps: Vec<u64>,
) -> Res<Vec<trace::ExceptionAt>> {
    runner
        .get(run_id)?
        .query(move |db, n| trace::get_exceptions_at(db, n, &steps))
        .await
}

#[tauri::command]
async fn get_files(runner: State<'_, Runner>, run_id: u64) -> Res<Vec<trace::TraceFile>> {
    runner.get(run_id)?.query(trace::get_files).await
}

/// The update the check at start found (F43), or null. Waits for the check of this launch when
/// it is still running.
#[tauri::command]
async fn get_update_status(status: State<'_, update::Status>) -> Res<Option<update::UpdateInfo>> {
    Ok(status.wait().await)
}

/// The `Runner` the app manages, reachable from a hook that must outlive the command.
struct ManagedRunner<R: Runtime>(AppHandle<R>);

impl<R: Runtime> std::ops::Deref for ManagedRunner<R> {
    type Target = Runner;

    fn deref(&self) -> &Runner {
        self.0.state::<Runner>().inner()
    }
}

/// Starts the new version and ends this one. An AppImage that runs extracted (no FUSE) starts the
/// new copy extracted too, which the restart of Tauri would not (see `update::extracted_relaunch`).
/// Called after the runner shutdown, so the new process finds the app's files free.
fn restart_app<R: Runtime>(app: &AppHandle<R>) {
    let args = app.env().args_os.into_iter().skip(1);
    let relaunch = update::extracted_relaunch(
        std::env::var_os("APPIMAGE"),
        std::env::var_os("APPDIR"),
        args,
    );
    match relaunch.map(|mut command| command.spawn()) {
        Some(Ok(_)) => app.exit(0),
        Some(Err(e)) => {
            eprintln!("cannot relaunch the extracted AppImage: {e}");
            app.request_restart();
        }
        None => app.request_restart(),
    }
}

/// Installs the update the check found, then ends the run and restarts the app; see
/// `update::install_update`, `update::finish_install` and `update::before_exit_hook`.
#[tauri::command]
async fn install_update<R: Runtime>(
    app: AppHandle<R>,
    runner: State<'_, Runner>,
    status: State<'_, update::Status>,
) -> Res<Option<update::UpdateInfo>> {
    let cleaning = app.clone();
    let hook = update::before_exit_hook(ManagedRunner(app.clone()), move || {
        cleaning.cleanup_before_exit()
    });
    let updater = update::with_deadlines(app.updater_builder(), update::DEADLINES)
        .on_before_exit(hook)
        .build()
        .map_err(|e| update::update_failed(&e.to_string()))?;
    let bundle = tauri::utils::platform::bundle_type();
    if let Some(new_offer) = update::install_update(
        &runner,
        &updater,
        bundle,
        &status,
        update::DEADLINES,
        &update::other_instances_now(),
    )
    .await?
    {
        return Ok(Some(new_offer));
    }
    update::finish_install(&runner, || restart_app(&app)).await;
    Ok(None)
}

/// Startup (TDD 5.2, 5.3): removes the traces of dead sessions, registers the runner and
/// starts creating the app environment, so the first run does not wait for it.
/// `resources` is the `resources` folder of the bundle.
fn setup<R: Runtime>(
    app: &AppHandle<R>,
    runs_dir: PathBuf,
    resources: PathBuf,
    data_dir: PathBuf,
    check_at_start: bool,
) {
    runner::cleanup_stale(&runs_dir);
    runner::cleanup_stale(&data_dir.join("pip-tmp"));
    app.manage(Runner::new(
        runs_dir,
        resources.join("tracer").join("run.py"),
        pyenv::bundled_python(&resources),
        data_dir,
    ));
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = handle.state::<Runner>().ensure_env().await {
            eprintln!("{e}");
        }
    });
    // The status is Running before anything can ask for it, so an early `get_update_status` waits.
    app.manage(update::Status::new(check_at_start));
    if check_at_start {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            update::check_at_start(&handle, &handle.state::<update::Status>()).await;
        });
    }
}

/// App close (TDD 5.3): kills the active run and deletes the traces.
fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &tauri::RunEvent) {
    if let tauri::RunEvent::Exit = event {
        tauri::async_runtime::block_on(app.state::<Runner>().shutdown());
    }
}

/// Id of the Quit menu item that replaces the platform's own.
#[doc(hidden)]
pub const QUIT_ID: &str = "quit";
/// Its accelerator: Cmd+Q on macOS, Ctrl+Q elsewhere. Checking the key itself needs a Mac.
#[doc(hidden)]
pub const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";

/// Quit (the menu item and Cmd+Q) asks the window to close, which the frontend guards against
/// losing unsaved tabs. The platform's own Quit (macOS `terminate:`) ends the app without a
/// close request.
fn on_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if id == QUIT_ID {
        for window in app.webview_windows().values() {
            if let Err(e) = window.close() {
                eprintln!("cannot ask the window to close: {e}");
            }
        }
    }
}

/// Replaces the predefined Quit item of the menu (in whichever submenu it is) with an item of
/// ours, at the same place and with the same accelerator.
#[doc(hidden)]
pub fn route_quit<R: Runtime>(
    app: &AppHandle<R>,
    menu: &tauri::menu::Menu<R>,
) -> tauri::Result<()> {
    use tauri::menu::{MenuItem, MenuItemKind};
    for kind in menu.items()? {
        let MenuItemKind::Submenu(submenu) = kind else {
            continue;
        };
        for (at, item) in submenu.items()?.into_iter().enumerate() {
            // The text is "Quit" or, with a mnemonic, "&Quit".
            if matches!(&item, MenuItemKind::Predefined(p) if p.text()?.trim_start_matches('&').starts_with("Quit"))
            {
                let text = format!("Quit {}", app.package_info().name);
                let ours = MenuItem::with_id(app, QUIT_ID, text, true, Some(QUIT_ACCELERATOR))?;
                submenu.remove(&item)?;
                submenu.insert(&ours, at)?;
            }
        }
    }
    Ok(())
}

/// The command list, shared by the app and the tests so they cannot drift apart.
fn invoke_handler<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        get_app_interpreter,
        list_interpreters,
        pip_list,
        pip_install,
        pip_cancel,
        write_text_file_atomic,
        kv_read,
        kv_update,
        list_project_files,
        start_run,
        stop_run,
        cancel_start,
        close_run,
        send_input,
        continue_run,
        get_steps,
        get_output,
        get_timeline,
        find_step,
        get_calls,
        locate_call,
        get_exceptions,
        get_exceptions_at,
        get_problems,
        get_traceback,
        get_files,
        get_update_status,
        install_update
    ]
}

pub type MenuFn<R> = fn(&AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>>;

/// The platform's default menu, with its Quit item routed to the guarded close.
#[doc(hidden)]
pub fn guarded_default_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    let menu = tauri::menu::Menu::default(app)?;
    route_quit(app, &menu)?;
    Ok(menu)
}

/// The menu wiring of the app, shared by the app and the tests: `menu` replaces the default one and
/// every menu event goes to `on_menu_event`.
#[doc(hidden)]
pub fn configure<R: Runtime>(
    builder: tauri::Builder<R>,
    menu: Option<MenuFn<R>>,
) -> tauri::Builder<R> {
    let builder = match menu {
        Some(menu) => builder.menu(menu),
        None => builder,
    };
    builder.on_menu_event(|app, event| on_menu_event(app, event.id().as_ref()))
}

pub fn run() {
    // The default menu exists on macOS only: its Quit item must not end the app unasked. Other
    // platforms have no menu, and must not get one.
    let guarded = cfg!(target_os = "macos").then_some(guarded_default_menu as MenuFn<tauri::Wry>);
    let app = configure(tauri::Builder::default(), guarded)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            setup(
                app.handle(),
                app.path().app_cache_dir()?.join("runs"),
                app.path().resource_dir()?.join("resources"),
                app.path().app_data_dir()?,
                update::should_check_at_start(cfg!(debug_assertions)),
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
            dir.to_path_buf(),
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
            .manage(update::Status::default())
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
            // The origin of the app's own pages: Windows and Android serve them over http.
            url: if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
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
        assert_eq!(names.len(), 28, "{names:?}");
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
    fn cancel_start_answers_null_and_does_not_refuse_later_starts() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, rx) = build_app(Some(new_runner(dir.path())));
        assert_eq!(call(&w, "cancel_start", json!({})), Ok(Value::Null));
        let cfg = cfg_json(dir.path(), "x = 1\n");
        let id = call(
            &w,
            "start_run",
            json!({"cfg": cfg, "onEvent": "__CHANNEL__:7"}),
        );
        assert_eq!(id, Ok(json!(1)));
        assert_eq!(events_until_done(&rx).last().unwrap()["status"], "ok");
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
            ("locate_call", json!({"callId": 1})),
            ("get_exceptions", json!({})),
            ("get_exceptions_at", json!({"steps": [0]})),
            ("get_problems", json!({"offset": 0, "limit": 10})),
            ("get_traceback", json!({"origin": 0})),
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
            call(&w, "locate_call", run(json!({"callId": 1}))).unwrap(),
            json!([{"id": 1, "parent": 0, "offset": 0}])
        );
        assert_eq!(
            call(&w, "locate_call", run(json!({"callId": 99}))).unwrap(),
            json!([])
        );
        assert_eq!(
            call(&w, "get_exceptions", run(json!({}))).unwrap(),
            json!([])
        );
        assert_eq!(
            call(&w, "get_exceptions_at", run(json!({"steps": [0, 1]}))).unwrap(),
            json!([])
        );
        assert_eq!(
            call(&w, "get_problems", run(json!({"offset": 0, "limit": 10}))).unwrap(),
            json!({"groups": [], "total": 0, "uncaught": null})
        );
        assert_eq!(
            call(&w, "get_traceback", run(json!({"origin": 0}))).unwrap(),
            json!(null)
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

    #[test]
    fn write_text_file_atomic_replaces_the_file_and_reports_a_failure_as_a_string() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, _rx) = build_app(None);
        let path = dir.path().join("main.py");
        std::fs::write(&path, "old").unwrap();
        let args = |p: &Path| json!({"path": p, "text": "new"});
        assert_eq!(
            call(&w, "write_text_file_atomic", args(&path)),
            Ok(Value::Null)
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        // a folder where the file should be: an error string, and the folder is untouched
        let folder = dir.path().join("folder.py");
        std::fs::create_dir(&folder).unwrap();
        let err = call(&w, "write_text_file_atomic", args(&folder)).unwrap_err();
        let coded: Value = serde_json::from_str(err.as_str().unwrap()).unwrap();
        assert_eq!(coded["code"], "save_failed", "{err}");
        assert_eq!(coded["params"]["path"], folder.to_str().unwrap());
        assert!(folder.is_dir());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn list_project_files_answers_through_the_command() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("main.py"), "").unwrap();
        let (_app, w, _rx) = build_app(None);
        assert_eq!(
            call(&w, "list_project_files", json!({"root": dir.path()})),
            Ok(json!({"files": ["main.py"], "truncated": false}))
        );
        let err = call(&w, "list_project_files", json!({"root": "relative"})).unwrap_err();
        assert!(err.as_str().unwrap().contains("not absolute"), "{err}");
    }

    #[test]
    fn list_interpreters_answers_through_the_command_with_the_app_first() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, _rx) = build_app(Some(new_runner(dir.path())));
        let list = call(&w, "list_interpreters", json!({"root": null})).unwrap();
        let expected = pyenv::venv_python(&dir.path().join("env"));
        assert_eq!(list[0]["path"], expected.to_string_lossy().as_ref());
        assert_eq!(list[0]["source"], "app");
        assert_eq!(list[0]["version"].as_array().unwrap().len(), 3);
        let err = call(&w, "list_interpreters", json!({"root": "relative"})).unwrap_err();
        assert!(err.as_str().unwrap().contains("absolute"), "{err}");
    }

    #[test]
    fn pip_list_answers_through_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, _rx) = build_app(Some(new_runner(dir.path())));
        let list = call(&w, "pip_list", json!({})).unwrap();
        let pip = list.as_array().unwrap().iter().find(|p| p["name"] == "pip");
        assert!(pip.is_some_and(|p| p["version"].is_string()), "{list}");
    }

    #[test]
    fn get_update_status_is_null_until_a_check_finds_an_update() {
        let (app, w, _rx) = build_app(None);
        assert_eq!(call(&w, "get_update_status", json!({})), Ok(Value::Null));
        let info = update::UpdateInfo {
            version: "1.0.1".into(),
            notes: Some("Faster timeline".into()),
            date: None,
            installable: true,
        };
        app.state::<update::Status>().set(Some(info));
        assert_eq!(
            call(&w, "get_update_status", json!({})),
            Ok(json!({
                "version": "1.0.1", "notes": "Faster timeline", "date": null, "installable": true,
            }))
        );
    }

    /// A window that asks for the update status while the check of this launch is still on its way
    /// (the manifest is held 300 ms) gets the update the check finds, not "none yet". Goes through
    /// `setup` and the command, the two wires of the fix.
    #[test]
    fn get_update_status_asked_while_setup_check_runs_returns_what_it_finds() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/latest.json", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = stream.read(&mut request).unwrap();
            std::thread::sleep(Duration::from_millis(300));
            let body = json!({"version": "1.0.1", "url": "http://127.0.0.1:1/x", "signature": "x",
                "notes": "Faster timeline"})
            .to_string();
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(reply.as_bytes()).unwrap();
        });
        let mut context = mock_context(noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({
                "pubkey": include_str!("../tests/fixtures/updater/test-only.key.pub").trim(),
                "endpoints": [endpoint],
                "dangerousInsecureTransportProtocol": true,
            }),
        );
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .invoke_handler(invoke_handler())
            .build(context)
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        setup(
            app.handle(),
            dir.path().join("runs"),
            resources(),
            dir.path().to_path_buf(),
            true,
        );
        // Asked at once: the check is still running.
        let status = call(&window, "get_update_status", json!({})).unwrap();
        assert_eq!(status["version"], "1.0.1", "{status}");
        assert_eq!(status["notes"], "Faster timeline");
        server.join().unwrap();
        tauri::async_runtime::block_on(app.state::<Runner>().shutdown());
    }

    #[cfg(unix)]
    #[test]
    fn write_text_file_atomic_saves_a_writable_file_in_a_read_only_folder() {
        use std::os::unix::fs::PermissionsExt;
        // SAFETY: geteuid has no preconditions and cannot fail.
        if unsafe { libc::geteuid() } == 0 {
            return; // root writes anywhere
        }
        let dir = tempfile::tempdir().unwrap();
        let (_app, w, _rx) = build_app(None);
        let path = dir.path().join("main.py");
        std::fs::write(&path, "old").unwrap();
        let chmod = |mode| {
            std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(mode)).unwrap()
        };
        chmod(0o555);
        let saved = call(
            &w,
            "write_text_file_atomic",
            json!({"path": &path, "text": "new"}),
        );
        chmod(0o755);
        assert_eq!(saved, Ok(Value::Null));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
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
    fn the_bundle_ships_exactly_python_tracer_and_notices_as_resources() {
        let conf =
            std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"))
                .unwrap();
        let conf: Value = serde_json::from_str(&conf).unwrap();
        assert_eq!(
            conf["bundle"]["resources"],
            json!([
                "resources/python",
                "resources/tracer",
                "resources/THIRD-PARTY-NOTICES.md"
            ])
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
        let runs = dir.path().join("runs");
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
        let pip_tmp = dir.path().join("pip-tmp");
        for pid in [dead_pid, live.id()] {
            std::fs::create_dir_all(pip_tmp.join(pid.to_string()).join("0")).unwrap();
        }

        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        setup(
            app.handle(),
            runs.clone(),
            resources(),
            dir.path().to_path_buf(),
            false,
        );
        // TDD 5.3: leftovers of dead sessions go, live ones stay.
        assert!(!runs.join(dead_pid.to_string()).exists());
        assert!(runs.join(live.id().to_string()).exists());
        // The pip folders of dead processes go too: a crash or a locked file leaves them.
        assert!(!pip_tmp.join(dead_pid.to_string()).exists());
        assert!(pip_tmp.join(live.id().to_string()).exists());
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

    #[test]
    fn the_quit_menu_item_requests_a_window_close_instead_of_exiting() {
        use std::sync::{Arc, Mutex};
        use tauri::{RunEvent, WindowEvent};

        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        // The mock runtime handles window messages only inside its loop: the menu event comes once
        // the loop runs. The frontend's guard (App.tsx) answers a close request; here the callback
        // keeps the window, notes the request and then destroys the window to end the loop.
        let log = Arc::new(Mutex::new(Vec::new()));
        let seen = log.clone();
        app.run(move |app, event| match event {
            RunEvent::Ready => on_menu_event(app, QUIT_ID),
            RunEvent::WindowEvent {
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } => {
                api.prevent_close();
                seen.lock().unwrap().push("close requested");
                window.destroy().unwrap();
            }
            RunEvent::ExitRequested { code, .. } => {
                seen.lock().unwrap().push(if code.is_some() {
                    "exit asked"
                } else {
                    "last window gone"
                });
            }
            _ => {}
        });
        assert_eq!(
            *log.lock().unwrap(),
            ["close requested", "last window gone"]
        );
    }
}
