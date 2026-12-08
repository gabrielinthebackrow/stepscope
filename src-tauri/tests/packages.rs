//! `pip_list` and `pip_install` against a real app environment, offline: the index is a folder
//! with a hand-built wheel (pip reads PIP_NO_INDEX and PIP_FIND_LINKS itself).
mod common;

use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::{status_of, Harness};
use stepscope_lib::packages::{PipEvent, PipResult, PipStatus};
use stepscope_lib::trace;
use stepscope_lib::tree::process_alive;
use tokio::sync::mpsc::unbounded_channel;

const BUILD_WHEEL: &str = r#"
import sys, zipfile
files = {
    'stepscope_probe.py': 'VALUE = 42\n',
    'stepscope_probe-1.0.dist-info/METADATA': 'Metadata-Version: 2.1\nName: stepscope-probe\nVersion: 1.0\n',
    'stepscope_probe-1.0.dist-info/WHEEL': 'Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
}
record = ''.join(f'{name},,\n' for name in files) + 'stepscope_probe-1.0.dist-info/RECORD,,\n'
files['stepscope_probe-1.0.dist-info/RECORD'] = record
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    for name, text in files.items():
        z.writestr(name, text)
"#;

/// A folder with `stepscope_probe-1.0-py3-none-any.whl`, and the pip variables that make pip use only it.
fn offline_index(dir: &Path) -> Vec<(String, String)> {
    let links = dir.join("links");
    std::fs::create_dir(&links).unwrap();
    let built = Command::new(common::python())
        .args(["-c", BUILD_WHEEL])
        .arg(links.join("stepscope_probe-1.0-py3-none-any.whl"))
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .status()
        .unwrap();
    assert!(built.success());
    let var = |k: &str, v: &Path| (k.to_string(), v.to_string_lossy().into_owned());
    vec![
        ("PIP_NO_INDEX".into(), "1".into()),
        var("PIP_FIND_LINKS", &links),
        var("PIP_CACHE_DIR", &dir.join("pip-cache")),
    ]
}

/// A source package whose build backend writes the temporary folder it runs in to the file named
/// by SLOW_BUILD_MARK and then sleeps (a `setup.py` that sleeps, without needing setuptools).
const BUILD_SLOW_SDIST: &str = r#"
import io, sys, tarfile
files = {
    'pyproject.toml': '[build-system]\nrequires = []\nbuild-backend = "slow_backend"\nbackend-path = ["."]\n',
    'slow_backend.py': (
        'import os, tempfile, time\n'
        'def build_wheel(wheel_directory, config_settings=None, metadata_directory=None):\n'
        '    open(os.environ["SLOW_BUILD_MARK"], "w").write(tempfile.gettempdir())\n'
        '    time.sleep(120)\n'
    ),
}
with tarfile.open(sys.argv[1], 'w:gz') as t:
    for name, text in files.items():
        data = text.encode()
        info = tarfile.TarInfo('slowpkg-1.0/' + name)
        info.size = len(data)
        t.addfile(info, io.BytesIO(data))
"#;

/// Offline index with a package whose build is slow, and the file in which its build reports the
/// temporary folder it runs in.
fn slow_build_index(dir: &Path) -> (Vec<(String, String)>, std::path::PathBuf) {
    let mut env = offline_index(dir);
    let built = Command::new(common::python())
        .args(["-c", BUILD_SLOW_SDIST])
        .arg(dir.join("links").join("slowpkg-1.0.tar.gz"))
        .status()
        .unwrap();
    assert!(built.success());
    let mark = dir.join("build-tmp");
    env.push((
        "SLOW_BUILD_MARK".into(),
        mark.to_string_lossy().into_owned(),
    ));
    (env, mark)
}

/// The temporary folder of the build, once it runs: it is under the app data folder and pip has
/// put its build folders in it.
async fn build_tmp(mark: &Path, data: &Path) -> std::path::PathBuf {
    for _ in 0..1200 {
        match std::fs::read_to_string(mark) {
            Ok(text) if !text.is_empty() => {
                let tmp = std::path::PathBuf::from(text);
                assert!(
                    tmp.starts_with(data),
                    "{} is not in {}",
                    tmp.display(),
                    data.display()
                );
                assert!(
                    tmp.read_dir().unwrap().next().is_some(),
                    "{} is empty",
                    tmp.display()
                );
                return tmp;
            }
            _ => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
    panic!("the build did not start");
}

fn output_text(run: &stepscope_lib::runner::Run) -> String {
    let n = run.readable();
    let page = serde_json::to_value(trace::get_output(&run.db, n, n, 0, 10_000).unwrap()).unwrap();
    page["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["text"].as_str().unwrap())
        .collect()
}

fn lines_into(lines: &Arc<Mutex<Vec<String>>>) -> impl Fn(PipEvent) + Send + Sync + 'static {
    let lines = lines.clone();
    move |PipEvent::Line { text }| lines.lock().unwrap().push(text)
}

/// `an_install_cannot_be_redirected_outside_the_environment` sets `PIP_USER` and others in the
/// environment of the test process, which makes `pip list` list nothing: the tests that run
/// `pip list` take this lock too.
static PIP_ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tokio::test]
async fn pip_list_names_pip_in_the_app_environment() {
    let _env = PIP_ENV.lock().await;
    let h = Harness::new();
    // The first call creates the environment, as `start_run` does.
    let list = h.runner.pip_list().await.unwrap();
    assert!(h.runner.app_python().exists());
    let pip = list
        .iter()
        .find(|p| p.name == "pip")
        .expect("pip is listed");
    assert!(
        pip.version.starts_with(|c: char| c.is_ascii_digit()),
        "{}",
        pip.version
    );
}

#[tokio::test]
async fn pip_list_ignores_the_variables_that_narrow_the_listing() {
    let _env = PIP_ENV.lock().await;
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
    let launch = common::LaunchFolder::new();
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
    let _env = PIP_ENV.lock().await;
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
    for (name, value) in cases {
        let _var = EnvVar::set(name, value);
        let lines = Arc::new(Mutex::new(vec![]));
        let result = h
            .runner
            .pip_install("stepscope-probe", lines_into(&lines))
            .await
            .unwrap();
        let text = lines.lock().unwrap().join("\n");
        assert_eq!(result.status, PipStatus::Ok, "{name}: {text}");
        let (imported, stderr) = python(&["-c", "import stepscope_probe"]);
        assert!(
            imported,
            "{name}: the package is not in the environment: {stderr}"
        );
        let left: Vec<_> = std::fs::read_dir(&target).unwrap().collect();
        assert!(left.is_empty(), "{name}: {left:?}");
        let (removed, stderr) = python(&["-m", "pip", "uninstall", "-y", "stepscope-probe"]);
        assert!(removed, "{name}: {stderr}");
    }
}

#[tokio::test]
async fn installs_a_package_and_a_run_imports_it_and_a_missing_one_fails() {
    let _env = PIP_ENV.lock().await;
    let h = Harness::new();
    *h.runner.pip_env.lock().unwrap() = offline_index(h.dir.path());

    let lines = Arc::new(Mutex::new(vec![]));
    let result = h
        .runner
        .pip_install("stepscope-probe", lines_into(&lines))
        .await
        .unwrap();
    let text = lines.lock().unwrap().join("\n");
    assert_eq!(
        result,
        PipResult {
            status: PipStatus::Ok,
            code: Some(0),
            message: None
        },
        "{text}"
    );
    assert!(
        text.contains("Successfully installed stepscope-probe-1.0"),
        "{text}"
    );

    let list = h.runner.pip_list().await.unwrap();
    assert!(
        list.iter()
            .any(|p| p.name == "stepscope-probe" && p.version == "1.0"),
        "{list:?}"
    );

    let mut cfg = h.config("import stepscope_probe\nprint(stepscope_probe.VALUE)\n");
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    let (id, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    assert_eq!(output_text(&h.runner.get(id).unwrap()), "42\n");

    // A finished run does not block an install (once its process is gone); a package that does not
    // exist fails with pip's error.
    let lines = Arc::new(Mutex::new(vec![]));
    let result = h
        .runner
        .pip_install("not-there", lines_into(&lines))
        .await
        .unwrap();
    assert_eq!(result.status, PipStatus::Failed);
    assert_eq!(result.code, Some(1));
    let message = result.message.unwrap();
    assert!(message.contains("No matching distribution"), "{message}");
    assert!(!lines.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_invalid_spec_is_rejected_before_anything_runs() {
    let h = Harness::new();
    for spec in ["-r x", "", "foo @ http://h/f.whl", "./pkg"] {
        assert!(
            h.runner.pip_install(spec, |_| {}).await.is_err(),
            "{spec:?}"
        );
    }
    assert!(
        !h.runner.app_python().exists(),
        "no environment for a rejected spec"
    );
}

#[tokio::test]
async fn one_install_at_a_time_and_none_beside_a_run() {
    let h = Harness::new();
    // An index that accepts connections and never answers: the install hangs until it is killed.
    let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/simple", silent.local_addr().unwrap());
    *h.runner.pip_env.lock().unwrap() = vec![("PIP_INDEX_URL".into(), url)];

    let (tx, mut first_line) = unbounded_channel();
    let first = h
        .runner
        .pip_install("slow-one", move |PipEvent::Line { text }| {
            drop(tx.send(text))
        });
    let during = async {
        first_line.recv().await.expect("pip printed a line");
        let second = h.runner.pip_install("slow-two", |_| {}).await.unwrap_err();
        assert_eq!(code_of(&second), "install_running", "{second}");
        let mut cfg = h.config("x = 1\n");
        cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
        let start = h.runner.start(cfg, |_| {}).await.unwrap_err();
        assert_eq!(code_of(&start), "install_running", "{start}");
        // The app closing ends the install.
        h.runner.shutdown().await;
    };
    let (result, ()) = tokio::join!(first, during);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);
    drop(silent);
}

#[tokio::test]
async fn no_install_while_a_run_is_starting_or_live() {
    let h = Harness::new();
    let mut cfg = h.config("import time\nwhile True:\n    time.sleep(0.01)\n");
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    // The start is pending (it creates the environment) when the install arrives.
    let (started, early) = tokio::join!(
        h.runner.start(cfg, |_| {}),
        h.runner.pip_install("x", |_| {})
    );
    let early = early.unwrap_err();
    assert!(early.contains("run"), "{early}");
    let id = started.unwrap();

    let live = h.runner.pip_install("x", |_| {}).await.unwrap_err();
    assert!(live.contains("run"), "{live}");
    h.runner.close(id).await.unwrap();
}

/// A pip that waits for ever: the index is a socket that accepts and never answers. A
/// `sitecustomize` in the environment writes the pid of the process to `pid` (pip runs isolated:
/// it ignores PYTHONPATH, but not the site-packages of its venv).
struct Hung {
    _listener: std::net::TcpListener,
    pid: std::path::PathBuf,
}

async fn hang_pip(h: &Harness) -> Hung {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/simple", listener.local_addr().unwrap());
    h.runner.ensure_env().await.unwrap();
    let purelib = Command::new(h.runner.app_python())
        .args([
            "-c",
            "import sysconfig; print(sysconfig.get_paths()['purelib'])",
        ])
        .output()
        .unwrap();
    let site = String::from_utf8(purelib.stdout).unwrap();
    let pid = h.dir.path().join("pip.pid");
    let code = format!(
        "import os\nopen({:?}, 'w').write(str(os.getpid()))\n",
        pid.to_string_lossy()
    );
    std::fs::write(Path::new(site.trim()).join("sitecustomize.py"), code).unwrap();
    // The child inherits the environment of the test process, and a caller's `PIP_NO_INDEX=1` or
    // `PIP_EXTRA_INDEX_URL` would end pip before the cancel: every inherited `PIP_*` setting is
    // emptied (pip reads an empty value as unset; `PIP_CONFIG_FILE` stays, it keeps the null device
    // that `install_command` sets), and the loopback index is the only one left.
    let mut env: Vec<(String, String)> = std::env::vars_os()
        .filter_map(|(name, _)| name.into_string().ok())
        .filter(|name| name.starts_with("PIP_") && name != "PIP_CONFIG_FILE")
        .map(|name| (name, String::new()))
        .collect();
    env.push(("PIP_INDEX_URL".into(), url));
    *h.runner.pip_env.lock().unwrap() = env;
    Hung {
        _listener: listener,
        pid,
    }
}

/// The pid pip wrote, once it is there.
async fn pip_pid(hung: &Hung) -> u32 {
    for _ in 0..1200 {
        if let Ok(text) = std::fs::read_to_string(&hung.pid) {
            if let Ok(pid) = text.trim().parse() {
                return pid;
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("pip did not start");
}

#[tokio::test]
async fn pip_cancel_ends_the_install_and_leaves_no_process() {
    let h = Harness::new();
    let hung = hang_pip(&h).await;
    let install = h.runner.pip_install("slow-one", |_| {});
    let cancel = async {
        let pid = pip_pid(&hung).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert!(process_alive(pid));
        let at = std::time::Instant::now();
        h.runner.pip_cancel();
        (pid, at)
    };
    let (result, (pid, at)) = tokio::join!(install, cancel);
    let result = result.unwrap();
    assert_eq!(result.status, PipStatus::Cancelled, "{result:?}");
    assert_eq!(result.message, None);
    assert!(at.elapsed() < Duration::from_secs(2), "{:?}", at.elapsed());
    assert!(!process_alive(pid), "pip {pid} is still there");

    // With no install a cancel does nothing and is not remembered: the next install runs.
    h.runner.pip_cancel();
    *h.runner.pip_env.lock().unwrap() = vec![("PIP_NO_INDEX".into(), "1".into())];
    let next = h.runner.pip_install("not-there", |_| {}).await.unwrap();
    assert_eq!(next.status, PipStatus::Failed, "{next:?}");
}

#[tokio::test]
async fn pip_cancel_while_the_environment_is_prepared_starts_no_pip() {
    let h = Harness::new();
    let install = h.runner.pip_install("slow-one", |_| {});
    let cancel = async { h.runner.pip_cancel() };
    let (result, ()) = tokio::join!(install, cancel);
    let result = result.unwrap();
    assert_eq!(
        result,
        PipResult {
            status: PipStatus::Cancelled,
            code: None,
            message: None
        }
    );
}

#[tokio::test]
async fn cancelling_a_build_removes_the_temporary_folder_of_the_install() {
    let h = Harness::new();
    let (env, mark) = slow_build_index(h.dir.path());
    *h.runner.pip_env.lock().unwrap() = env;
    let install = h.runner.pip_install("slowpkg", |_| {});
    let cancel = async {
        let tmp = build_tmp(&mark, h.dir.path()).await;
        h.runner.pip_cancel();
        tmp
    };
    let (result, tmp) = tokio::join!(install, cancel);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);
    assert!(!tmp.exists(), "{} is still there", tmp.display());
}

#[tokio::test]
async fn shutdown_during_a_build_removes_the_temporary_folder_of_the_install() {
    let h = Harness::new();
    let (env, mark) = slow_build_index(h.dir.path());
    *h.runner.pip_env.lock().unwrap() = env;
    let install = h.runner.pip_install("slowpkg", |_| {});
    let close = async {
        let tmp = build_tmp(&mark, h.dir.path()).await;
        h.runner.shutdown().await;
        // The folder is gone when `shutdown` returns, not only once the install task ends.
        assert!(!tmp.exists(), "{} is still there", tmp.display());
        tmp
    };
    let (result, tmp) = tokio::join!(install, close);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);
    assert!(!tmp.exists(), "{} is still there", tmp.display());
}

#[tokio::test]
async fn shutdown_ends_the_install_and_leaves_no_process() {
    let h = Harness::new();
    let hung = hang_pip(&h).await;
    let install = h.runner.pip_install("slow-one", |_| {});
    let close = async {
        let pid = pip_pid(&hung).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        let at = std::time::Instant::now();
        h.runner.shutdown().await;
        (pid, at)
    };
    let (result, (pid, at)) = tokio::join!(install, close);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);
    assert!(at.elapsed() < Duration::from_secs(2), "{:?}", at.elapsed());
    assert!(!process_alive(pid), "pip {pid} is still there");
}

/// The `code` of a coded error (`{"code","params","message"}` as text).
fn code_of(err: &str) -> String {
    let coded: serde_json::Value =
        serde_json::from_str(err).unwrap_or_else(|_| panic!("not a coded error: {err}"));
    coded["code"].as_str().unwrap().to_string()
}

/// A second `Runner` on the data folder of `h`, like a second app instance.
fn second_instance(h: &Harness) -> stepscope_lib::runner::Runner {
    stepscope_lib::runner::Runner::new(
        h.dir.path().join("runs-b"),
        common::resources().join("tracer").join("run.py"),
        common::python(),
        h.dir.path().to_path_buf(),
    )
}

/// A config of a run that never ends, with the Stepscope Python (`app`) or the bundled one.
fn endless(h: &Harness, app: bool) -> stepscope_lib::runner::RunConfig {
    let mut cfg = h.config("import time\nwhile True:\n    time.sleep(0.01)\n");
    if app {
        cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    }
    cfg
}

/// Repeats `attempt` while it is refused with `code`, for at most 10 s. The use lock is released
/// when the process that held it is reaped, but a process that another test thread forked while
/// it was open can keep the lock for a few milliseconds more, until it runs its program.
async fn once_released<T, F: std::future::Future<Output = Result<T, String>>>(
    code: &str,
    mut attempt: impl FnMut() -> F,
) -> T {
    for _ in 0..200 {
        match attempt().await {
            Err(e) if code_of(&e) == code => tokio::time::sleep(Duration::from_millis(50)).await,
            other => return other.unwrap(),
        }
    }
    panic!("still refused with {code}");
}

#[tokio::test]
async fn two_instances_never_install_and_run_on_one_environment_together() {
    let h = Harness::new();
    let b = second_instance(&h);
    let hung = hang_pip(&h).await;

    // An install in A: B refuses a Stepscope run and an install, and allows a user interpreter.
    let install = h.runner.pip_install("slow-one", |_| {});
    let during = async {
        pip_pid(&hung).await;
        let refused = b.start(endless(&h, true), |_| {}).await.unwrap_err();
        assert_eq!(code_of(&refused), "install_running", "{refused}");
        let refused = b.pip_install("slow-two", |_| {}).await.unwrap_err();
        assert_eq!(code_of(&refused), "install_running", "{refused}");
        let id = b.start(endless(&h, false), |_| {}).await.unwrap();
        b.close(id).await.unwrap();
        h.runner.pip_cancel();
    };
    let (result, ()) = tokio::join!(install, during);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);

    // After the cancel B's Stepscope run starts; while it is live A refuses an install.
    let id = once_released("install_running", || b.start(endless(&h, true), |_| {})).await;
    let refused = h.runner.pip_install("x", |_| {}).await.unwrap_err();
    assert_eq!(code_of(&refused), "run_active", "{refused}");
    // Another Stepscope run is not refused by a run (they share the environment).
    let other = h.runner.start(endless(&h, true), |_| {}).await.unwrap();
    h.runner.close(other).await.unwrap();
    let refused = h.runner.pip_install("x", |_| {}).await.unwrap_err();
    assert_eq!(code_of(&refused), "run_active", "{refused}");

    // After the stop the install runs.
    b.close(id).await.unwrap();
    *h.runner.pip_env.lock().unwrap() = vec![("PIP_NO_INDEX".into(), "1".into())];
    let done = once_released("run_active", || h.runner.pip_install("not-there", |_| {})).await;
    assert_eq!(done.status, PipStatus::Failed, "{done:?}");

    // A finished install does not block a run in the other instance.
    let id = once_released("install_running", || b.start(endless(&h, true), |_| {})).await;
    b.close(id).await.unwrap();
}

#[tokio::test]
async fn an_install_right_after_done_waits_for_the_process_to_exit() {
    let h = Harness::new();
    *h.runner.pip_env.lock().unwrap() = vec![("PIP_NO_INDEX".into(), "1".into())];
    // The tracer runs the exit handlers before it sends `done`, so an `atexit` sleep would come
    // first. The interpreter finalizes after `done`: the `__del__` of an object kept in
    // `sys.modules` (it keeps what it needs as defaults, the modules are torn down by then)
    // holds the process for 1 s after `done`. (One kept as a global of the program is not freed
    // while the control pipe is open.) It waits by spinning on the clock: on Windows
    // `time.sleep` fails with "The handle is invalid" during finalization.
    let marker = h.dir.path().join("exit-finished");
    let source = format!(
        "import sys, time\nclass Slow:\n    def __del__(self, clock=time.monotonic, open=open):\n        end = clock() + 1\n        while clock() < end:\n            pass\n        open({:?}, 'w').write('x')\nsys.modules['slow'] = Slow()\n",
        marker.to_string_lossy()
    );
    let mut cfg = h.config(&source);
    cfg.interpreter = h.runner.app_python().to_string_lossy().into_owned();
    let (_, mut events) = h.start(cfg).await;
    assert_eq!(status_of(&events.done().await), "ok");
    assert!(!marker.exists(), "done came after the finalization");

    // Called at the `done` event: it waits for the process instead of refusing.
    let result = h.runner.pip_install("not-there", |_| {}).await.unwrap();
    assert_eq!(result.status, PipStatus::Failed, "{result:?}");
    assert!(marker.exists(), "the install did not wait for the exit");
}

/// The app venv under another name: `env/bin/python3`, as PATH discovery can list it (a Windows
/// venv has only `Scripts\python.exe`, so the tests that use it are for Unix).
#[cfg(unix)]
fn app_venv_alias(h: &Harness) -> String {
    let alias = h.runner.app_python().with_file_name("python3");
    assert!(alias.exists(), "{alias:?}");
    alias.to_string_lossy().into_owned()
}

#[cfg(unix)]
#[tokio::test]
async fn a_run_through_another_path_of_the_app_venv_is_a_run_with_the_app_venv() {
    let h = Harness::new();
    h.runner.ensure_env().await.unwrap();
    // The run is in another app instance, so only the use lock on the data folder can refuse.
    let b = second_instance(&h);
    let mut cfg = endless(&h, false);
    cfg.interpreter = app_venv_alias(&h);
    let id = b.start(cfg, |_| {}).await.unwrap();

    let refused = h.runner.pip_install("x", |_| {}).await.unwrap_err();
    assert_eq!(code_of(&refused), "run_active", "{refused}");

    b.close(id).await.unwrap();
    *h.runner.pip_env.lock().unwrap() = vec![("PIP_NO_INDEX".into(), "1".into())];
    let done = once_released("run_active", || h.runner.pip_install("not-there", |_| {})).await;
    assert_eq!(done.status, PipStatus::Failed, "{done:?}");
}

#[cfg(unix)]
#[tokio::test]
async fn no_run_through_another_path_of_the_app_venv_during_an_install() {
    let h = Harness::new();
    let hung = hang_pip(&h).await;
    let install = h.runner.pip_install("slow-one", |_| {});
    let during = async {
        pip_pid(&hung).await;
        let mut cfg = endless(&h, false);
        cfg.interpreter = app_venv_alias(&h);
        let b = second_instance(&h);
        let refused = b.start(cfg, |_| {}).await.unwrap_err();
        assert_eq!(code_of(&refused), "install_running", "{refused}");
        // A venv of the user is another environment: it runs during the install.
        let user = h.dir.path().join("user-venv");
        let made = Command::new(common::python())
            .args(["-m", "venv", "--without-pip"])
            .arg(&user)
            .env_remove("PYTHONHOME")
            .env_remove("PYTHONPATH")
            .status()
            .unwrap();
        assert!(made.success());
        let mut cfg = endless(&h, false);
        cfg.interpreter = stepscope_lib::pyenv::venv_python(&user)
            .to_string_lossy()
            .into_owned();
        let id = b.start(cfg, |_| {}).await.unwrap();
        b.close(id).await.unwrap();
        h.runner.pip_cancel();
    };
    let (result, ()) = tokio::join!(install, during);
    assert_eq!(result.unwrap().status, PipStatus::Cancelled);
}
