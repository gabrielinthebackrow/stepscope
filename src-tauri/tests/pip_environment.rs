//! The pip tests that change the environment or the working directory of the test process: they
//! need a binary of their own, so no other test runs beside them, and they take
//! `PROCESS_STATE` so they do not overlap each other.
mod common;

use std::process::Command;
use std::sync::{Arc, Mutex};

use common::{lines_into, offline_index, Harness, PROCESS_STATE};
use stepscope_lib::packages::PipStatus;

#[tokio::test]
async fn pip_list_ignores_the_variables_that_narrow_the_listing() {
    let _state = PROCESS_STATE.lock().await;
    let h = Harness::new();
    // The environment exists before the variables are set, as `start_run` makes it.
    h.runner.ensure_env().await.unwrap();
    let elsewhere = h.dir.path().join("elsewhere");
    for (name, value) in [
        ("PIP_USER", "1".as_ref()),
        ("PIP_PATH", elsewhere.as_os_str()),
    ] {
        let _var = EnvVar::set(name, value);
        let list = h.runner.pip_list().await.unwrap();
        assert!(list.iter().any(|p| p.name == "pip"), "{name}: {list:?}");
    }
}

#[tokio::test]
async fn pip_never_imports_modules_from_the_launch_folder() {
    let launch = common::LaunchFolder::new().await;
    let h = Harness::new();
    *h.runner.pip_env.lock().unwrap() = offline_index(h.dir.path());

    // The environment is made, pip lists real packages, and an install that cannot succeed fails.
    let list = h.runner.pip_list().await.unwrap();
    assert!(list.iter().any(|p| p.name == "pip"), "{list:?}");
    assert!(!list.iter().any(|p| p.name == "fake-pip"), "{list:?}");
    let lines = Arc::new(Mutex::new(vec![]));
    let result = h
        .runner
        .pip_install("not-there", lines_into(&lines))
        .await
        .unwrap();
    let text = lines.lock().unwrap().join("\n");
    assert_eq!(result.status, PipStatus::Failed, "{text}");
    assert!(!launch.pip_ran(), "the pip.py of the launch folder ran");
}

/// Sets an environment variable of the test process (the app inherits its environment) and
/// removes it when dropped.
struct EnvVar(&'static str);

impl EnvVar {
    fn set(name: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
        std::env::set_var(name, value);
        EnvVar(name)
    }
}

impl Drop for EnvVar {
    fn drop(&mut self) {
        std::env::remove_var(self.0);
    }
}

#[tokio::test]
async fn an_install_cannot_be_redirected_outside_the_environment() {
    let _state = PROCESS_STATE.lock().await;
    let h = Harness::new();
    *h.runner.pip_env.lock().unwrap() = offline_index(h.dir.path());
    let target = h.dir.path().join("target");
    std::fs::create_dir(&target).unwrap();
    let conf = h.dir.path().join("pip.conf");
    std::fs::write(&conf, format!("[install]\ntarget = {}\n", target.display())).unwrap();
    let cases = [
        ("PIP_TARGET", target.as_os_str()),
        ("PIP_PREFIX", target.as_os_str()),
        ("PIP_ROOT", target.as_os_str()),
        ("PIP_USER", "1".as_ref()),
        ("PIP_PYTHON", "/other/python".as_ref()),
        ("PIP_CONFIG_FILE", conf.as_os_str()),
    ];
    let python = |args: &[&str]| {
        let out = Command::new(h.runner.app_python().as_os_str())
            .args(args)
            .env_remove("PIP_PYTHON") // the check itself must reach the app environment
            .current_dir(h.dir.path())
            .output()
            .unwrap();
        (
            out.status.success(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        )
    };
    // The environment exists before the variables are set, as `start_run` makes it.
    h.runner.ensure_env().await.unwrap();
    // Every case runs, so a failure names all the cases that the code lets through.
    let mut problems = vec![];
    for (name, value) in cases {
        let _var = EnvVar::set(name, value);
        let lines = Arc::new(Mutex::new(vec![]));
        let result = h
            .runner
            .pip_install("stepscope-probe", lines_into(&lines))
            .await
            .unwrap();
        let text = lines.lock().unwrap().join("\n");
        if result.status != PipStatus::Ok {
            problems.push(format!(
                "{name}: the install ended {:?}: {text}",
                result.status
            ));
            continue;
        }
        let (imported, stderr) = python(&["-c", "import stepscope_probe"]);
        if !imported {
            problems.push(format!(
                "{name}: the package is not in the environment: {stderr}"
            ));
        }
        let left: Vec<_> = std::fs::read_dir(&target).unwrap().collect();
        if !left.is_empty() {
            problems.push(format!("{name}: {left:?}"));
        }
        let (removed, stderr) = python(&["-m", "pip", "uninstall", "-y", "stepscope-probe"]);
        if !removed {
            problems.push(format!("{name}: {stderr}"));
        }
    }
    assert!(problems.is_empty(), "{problems:#?}");
}
