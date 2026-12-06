//! Python variables inherited by the app (AppImage AppRun, or set globally by the user) must not
//! reach the Pythons the app starts. Own test binary: it changes the process environment.
#![cfg(unix)]
mod common;

use std::process::Command;

use common::{status_of, Harness};
use stepscope_lib::runner::Run;
use stepscope_lib::trace;

/// Sets the variables once for every test of this binary: they run in parallel in one process.
fn set_inherited_variables() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(set_variables);
}

fn set_variables() {
    std::env::set_var("PYTHONHOME", "/nonexistent/home");
    std::env::set_var("PYTHONPATH", "/user/lib:/tmp/appdir-test/usr/lib");
    std::env::set_var("APPDIR", "/tmp/appdir-test");
    std::env::set_var("LD_LIBRARY_PATH", "/tmp/appdir-test/usr/lib:/keep/lib");
    std::env::set_var(
        "PATH",
        format!(
            "/tmp/appdir-test/usr/bin:{}",
            std::env::var("PATH").unwrap()
        ),
    );
}

#[tokio::test]
async fn inherited_python_variables_do_not_break_the_environment_or_runs() {
    set_inherited_variables();
    let h = Harness::new();
    h.runner.ensure_env().await.unwrap();
    assert!(h.runner.app_python().exists());

    let source = "import os\nprint(os.environ.get('PYTHONHOME'), os.environ.get('PYTHONPATH'))\nprint(os.environ.get('LD_LIBRARY_PATH'))\nprint('/tmp/appdir-test' in os.environ['PATH'])\n";
    let mut cfg = h.config(source);
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    let run = h.runner.get(id).unwrap();
    let n = run.readable();
    let page = serde_json::to_value(trace::get_output(&run.db, n, n, 0, 100).unwrap()).unwrap();
    let text: String = page["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["text"].as_str().unwrap())
        .collect();
    assert_eq!(text, "None None\n/keep/lib\nFalse\n");
}

fn output_text(run: &Run) -> String {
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

const PRINT: &str =
    "import os\nprint(os.environ.get('PYTHONPATH'), os.environ.get('PYTHONHOME'))\n";

async fn printed(h: &Harness, interpreter: &std::path::Path) -> String {
    let mut cfg = h.config(PRINT);
    cfg.interpreter = interpreter.to_string_lossy().into_owned();
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    output_text(&h.runner.get(id).unwrap()).trim().to_owned()
}

#[tokio::test]
async fn user_interpreter_keeps_pythonpath_and_the_app_one_is_cleaned() {
    let h = Harness::new();
    // A second venv made from the bundled Python: a user interpreter, not the app one.
    let user_env = h.dir.path().join("user-venv");
    let made = Command::new(common::python())
        .args(["-m", "venv", "--without-pip"])
        .arg(&user_env)
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .status()
        .unwrap();
    assert!(made.success());
    let user = stepscope_lib::pyenv::venv_python(&user_env);

    set_inherited_variables();

    assert_eq!(printed(&h, &user).await, "/user/lib None");
    assert_eq!(printed(&h, h.runner.app_python()).await, "None None");
}
