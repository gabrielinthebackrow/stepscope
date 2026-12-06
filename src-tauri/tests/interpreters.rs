//! `list_interpreters`: discovery of the app env, PATH, project venv and conda environments.
#![cfg(unix)]
mod common;

use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use stepscope_lib::interpreters::{discover, require, Discovery, Source};
use stepscope_lib::pyenv;

fn script(path: &Path, body: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn venv(dir: &Path) {
    let made = Command::new(common::python())
        .args(["-m", "venv", "--without-pip"])
        .arg(dir)
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .status()
        .unwrap();
    assert!(made.success());
}

#[tokio::test]
async fn discovers_the_app_path_project_and_conda_interpreters() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();

    // PATH: a folder with the bundled Python, a symlink to that folder, an old Python, a hanging one.
    let (bin1, bin2, bin3) = (base.join("bin1"), base.join("bin2"), base.join("bin3"));
    std::fs::create_dir(&bin1).unwrap();
    symlink(common::python(), bin1.join("python3")).unwrap();
    symlink(&bin1, &bin2).unwrap();
    script(&bin3.join("python3"), "echo '(3, 8, 20) /old'");
    script(&bin3.join("python"), "exec sleep 60");
    let path_var = std::env::join_paths([&bin1, &bin2, &bin3]).unwrap();

    // The project's .venv, and a venv that only conda knows.
    let root = base.join("proj");
    venv(&root.join(".venv"));
    let other: PathBuf = base.join("conda-env");
    venv(&other);
    let conda = base.join("conda");
    script(
        &conda,
        &format!("echo '{{\"envs\": [\"{}\"]}}'", other.display()),
    );

    let app_python = pyenv::venv_python(&base.join("data").join("env"));
    let found = Discovery {
        path_var,
        root: Some(root.clone()),
        conda: conda.into(),
        py: None,
    };
    let began = Instant::now();
    let list = discover(&app_python, &common::python(), &found).await;
    assert!(
        began.elapsed() < Duration::from_secs(8),
        "{:?}",
        began.elapsed()
    );

    let summary: Vec<(Source, PathBuf)> = list
        .iter()
        .map(|i| (i.source, PathBuf::from(&i.path)))
        .collect();
    assert_eq!(
        summary,
        vec![
            (Source::App, app_python.clone()),
            (Source::Path, bin1.join("python3")),
            (Source::Project, pyenv::venv_python(&root.join(".venv"))),
            (Source::Conda, pyenv::venv_python(&other)),
        ]
    );
    assert!(list.iter().all(|i| i.version >= (3, 9, 0)));
    assert_eq!(list[0].version, list[1].version);
}

#[tokio::test]
async fn missing_sources_give_only_the_app_interpreter() {
    let dir = tempfile::tempdir().unwrap();
    let app_python = pyenv::venv_python(&dir.path().join("env"));
    let found = Discovery {
        path_var: dir.path().join("empty").into(),
        root: None,
        conda: dir.path().join("no-conda").into(),
        py: None,
    };
    let list = discover(&app_python, &common::python(), &found).await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].source, Source::App);
}

/// The rejection of `require` as JSON: `{code, params, message}`.
async fn rejection(path: &Path) -> serde_json::Value {
    let err = require(path).await.unwrap_err();
    serde_json::from_str(&err).unwrap_or_else(|e| panic!("not JSON ({e}): {err}"))
}

#[tokio::test]
async fn a_missing_interpreter_is_coded_not_found() {
    let err = rejection(Path::new("/nonexistent/python")).await;
    assert_eq!(err["code"], "interpreter_not_found");
    assert_eq!(
        err["params"],
        serde_json::json!({"path": "/nonexistent/python"})
    );
    assert_eq!(err["message"], "interpreter not found: /nonexistent/python");
}

#[tokio::test]
async fn an_interpreter_below_3_9_is_coded_too_old() {
    let dir = tempfile::tempdir().unwrap();
    let python = dir.path().join("python");
    script(&python, "echo '(3, 8, 20) /usr'");
    let err = rejection(&python).await;
    let path = python.to_string_lossy();
    assert_eq!(err["code"], "interpreter_too_old");
    assert_eq!(
        err["params"],
        serde_json::json!({"path": path, "version": "3.8", "min": "3.9"})
    );
    assert_eq!(
        err["message"],
        format!("{path} is Python 3.8.20; Stepscope needs Python 3.9 or newer")
    );
}

#[tokio::test]
async fn a_failing_or_odd_interpreter_is_coded_unusable_with_the_reason() {
    let dir = tempfile::tempdir().unwrap();
    let python = dir.path().join("python");
    let path = python.to_string_lossy();
    script(
        &python,
        "echo 'ModuleNotFoundError: no sqlite3' >&2; exit 1",
    );
    let err = rejection(&python).await;
    assert_eq!(err["code"], "interpreter_unusable");
    assert_eq!(
        err["params"],
        serde_json::json!({"path": path, "detail": "ModuleNotFoundError: no sqlite3"})
    );
    assert_eq!(
        err["message"],
        format!("{path} is not a usable Python: ModuleNotFoundError: no sqlite3")
    );

    script(&python, "echo hello");
    let err = rejection(&python).await;
    assert_eq!(err["code"], "interpreter_unusable");
    assert_eq!(err["params"]["detail"], "unexpected output: \"hello\"");
}

#[tokio::test]
async fn a_relative_path_entry_is_searched_from_the_launch_folder() {
    let dir = tempfile::tempdir().unwrap();
    let env = dir.path().join("env");
    venv(&env);

    // The same folder written relative to the launch folder, without changing it: `../..` up to
    // the root of the file system, then down to the venv.
    let launch = std::env::current_dir().unwrap();
    let up = launch.components().count() - 1;
    let relative: PathBuf = std::iter::repeat_n("..", up)
        .collect::<PathBuf>()
        .join(env.strip_prefix("/").unwrap())
        .join("bin");
    assert!(relative.is_relative());

    let found = Discovery {
        path_var: relative.clone().into(),
        root: None,
        conda: dir.path().join("no-conda").into(),
        py: None,
    };
    let app_python = pyenv::venv_python(&dir.path().join("data").join("env"));
    let list = discover(&app_python, &common::python(), &found).await;
    let on_path: Vec<&str> = list
        .iter()
        .filter(|i| i.source == Source::Path)
        .map(|i| i.path.as_str())
        .collect();
    let expected = launch.join(&relative).join("python3");
    assert_eq!(on_path, [expected.to_str().unwrap()]);
    assert!(expected.is_absolute() && expected.to_str().unwrap().contains(".."));
}
