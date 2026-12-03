//! Python variables inherited by the app (AppImage AppRun, or set globally by the user) must not
//! reach the Pythons the app starts. Own test binary: it changes the process environment.
#![cfg(unix)]
mod common;

use common::{status_of, Harness};
use stepscope_lib::trace;

#[tokio::test]
async fn inherited_python_variables_do_not_break_the_environment_or_runs() {
    std::env::set_var("PYTHONHOME", "/nonexistent/home");
    std::env::set_var("PYTHONPATH", "/nonexistent/path");
    std::env::set_var("APPDIR", "/tmp/appdir-test");
    std::env::set_var("LD_LIBRARY_PATH", "/tmp/appdir-test/usr/lib:/keep/lib");
    std::env::set_var(
        "PATH",
        format!(
            "/tmp/appdir-test/usr/bin:{}",
            std::env::var("PATH").unwrap()
        ),
    );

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
