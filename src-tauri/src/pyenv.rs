//! The app's own Python environment (TDD 5.2): a venv in `<app_data>/env` created on first use
//! from a stable copy of the bundled CPython in `<app_data>/runtime/<version>/python`. The bundle
//! can be read-only and an AppImage mounts it at a new path on every launch, so the venv is
//! neither inside it nor based on it.
use std::path::{Path, PathBuf};

use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};

use tokio::process::Command;
use tokio::sync::watch;

use crate::trace::Res;
use crate::tree::{process_alive, Tree, TAG_VAR};

/// Set to true when the app closes: `ensure_until` then refuses to start and ends its processes.
pub type Stop = watch::Receiver<bool>;

pub(crate) const CLOSING: &str = "the app is closing";

/// Resolves once `stop` is set.
async fn stopped(mut stop: Stop) {
    let _ = stop.wait_for(|stopped| *stopped).await;
}

/// Python of the bundled distribution inside the resource folder `resources/python`. On Unix it
/// is the real file `python3.13`: fetch-python.mjs drops the aliases (python, python3), because
/// the bundler would store each as a full copy.
pub fn bundled_python(resources: &Path) -> PathBuf {
    if cfg!(windows) {
        resources.join("python").join("python.exe")
    } else {
        resources.join("python").join("bin").join("python3.13")
    }
}

pub fn venv_python(env: &Path) -> PathBuf {
    if cfg!(windows) {
        env.join("Scripts").join("python.exe")
    } else {
        env.join("bin").join("python")
    }
}

/// Environment for a Python started by the app. The AppImage's AppRun sets PYTHONHOME,
/// PYTHONPATH and LD_LIBRARY_PATH for the app itself, which break any Python (the user may also
/// have PYTHONHOME or PYTHONPATH set globally). Entries inside the AppImage are dropped from
/// LD_LIBRARY_PATH and PATH, so programs do not load the bundle's libraries.
pub fn clean_python_env(cmd: &mut Command) {
    cmd.env_remove("PYTHONHOME").env_remove("PYTHONPATH");
    drop_appdir_entries(cmd, &["LD_LIBRARY_PATH", "PATH"]);
}

/// Like `clean_python_env`, for an interpreter the user chose: it keeps the user's PYTHONPATH
/// minus its entries inside the AppImage (a venv may rely on it). PYTHONHOME is still removed.
pub fn clean_user_python_env(cmd: &mut Command) {
    cmd.env_remove("PYTHONHOME");
    drop_appdir_entries(cmd, &["LD_LIBRARY_PATH", "PATH", "PYTHONPATH"]);
}

/// Removes the entries under `$APPDIR` from the path lists `names`; a list left empty is removed.
fn drop_appdir_entries(cmd: &mut Command, names: &[&str]) {
    let Some(appdir) = std::env::var_os("APPDIR") else {
        return;
    };
    for name in names {
        let Some(value) = std::env::var_os(name) else {
            continue;
        };
        let kept: Vec<_> = std::env::split_paths(&value)
            .filter(|p| !p.starts_with(&appdir))
            .collect();
        match std::env::join_paths(kept) {
            Ok(joined) if !joined.is_empty() => cmd.env(name, joined),
            _ => cmd.env_remove(name),
        };
    }
}

/// True when `pyvenv.cfg` says the venv was made from the bundled Python in its current place.
fn made_from(env: &Path, bundled: &Path) -> bool {
    let Ok(cfg) = std::fs::read_to_string(env.join("pyvenv.cfg")) else {
        return false;
    };
    let home = cfg.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        (key.trim() == "home").then(|| value.trim().to_owned())
    });
    let bin = bundled.parent().and_then(|dir| dir.canonicalize().ok());
    home.and_then(|home| Path::new(&home).canonicalize().ok()) == bin && bin.is_some()
}

/// Written in the env once its venv exists and pip works. Without it the env is not ready: an
/// interrupted `python -m venv` leaves a venv without pip (TDD 5.2).
const READY: &str = ".stepscope-ready";

/// A Python command with the app's clean environment (no console window on Windows). It runs
/// isolated (`-I`) in `cwd`, the app data folder, so it never imports a module of the folder the
/// app was launched from (a `pip.py` there would replace pip). It has a process group of its
/// own and carries `tag`, so a `Tree` reaches everything it starts (`ensurepip` is a child).
fn python_command(python: &Path, args: &[&str], cwd: &Path, tag: &str) -> Command {
    let mut cmd = Command::new(python);
    clean_python_env(&mut cmd);
    cmd.arg("-I").args(args).current_dir(cwd).env(TAG_VAR, tag);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    cmd.process_group(0);
    // CREATE_NO_WINDOW | CREATE_SUSPENDED: `Tree::new` puts the process in its job first.
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000 | 0x0000_0004);
    cmd
}

/// Unique among the processes of the app, like the tag of a run.
static NEXT_TAG: AtomicU64 = AtomicU64::new(1);

/// The coded error `env_failed` of the first-Run environment preparation: `step` is one of
/// `probe`, `data`, `copy`, `venv`, `ensurepip` and `lock`, `detail` the OS or Python text.
fn env_failed(step: &str, what: &str, detail: &str) -> String {
    crate::interpreters::coded(
        "env_failed",
        serde_json::json!({"step": step, "detail": detail}),
        &format!("cannot {what}: {detail}"),
    )
}

/// Runs `python args`; an error carries `what` and the stderr of the process when it fails: the
/// coded `env_failed` of `step`.
/// Starting an interpreter that was just copied can fail with "text file busy": another thread
/// forked while the copy held the file open for writing, and the child keeps that descriptor
/// until it runs its own program. It goes away in milliseconds, so the start is tried again.
/// When `stop` is set the process tree is killed and reaped before this returns, so the caller
/// still holds `env.lock` while no process of it is left.
async fn run_checked(
    python: &Path,
    args: &[&str],
    cwd: &Path,
    (what, step): (&str, &str),
    stop: &Stop,
) -> Res<std::process::Output> {
    let fail = |detail: String| env_failed(step, what, &detail);
    let tag = format!(
        "bootstrap-{}-{}",
        std::process::id(),
        NEXT_TAG.fetch_add(1, Ordering::Relaxed)
    );
    let mut busy = 0;
    let mut child = loop {
        match python_command(python, args, cwd, &tag).spawn() {
            Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy && busy < 100 => {
                busy += 1;
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            other => break other.map_err(|e| fail(e.to_string()))?,
        }
    };
    let tree = match Tree::new(&child, &tag) {
        Ok(tree) => tree,
        // Not contained: it must not run, nor be left unreaped.
        Err(e) => {
            let _ = child.start_kill();
            let _ = child.wait().await;
            return Err(fail(e.to_string()));
        }
    };
    let waited = child.wait_with_output();
    tokio::pin!(waited);
    let mut closing = false;
    let out = tokio::select! {
        out = &mut waited => out,
        () = stopped(stop.clone()) => {
            closing = true;
            tree.kill();
            waited.await
        }
    };
    let out = out.map_err(|e| fail(e.to_string()))?;
    if closing {
        return Err(CLOSING.into());
    }
    if out.status.success() {
        return Ok(out);
    }
    Err(fail(String::from_utf8_lossy(&out.stderr).into_owned()))
}

/// The app environment folder inside the app data folder.
pub fn env_dir(data: &Path) -> PathBuf {
    data.join("env")
}

/// The `python` folder of the bundle that holds `bundled` (see `bundled_python`).
fn python_root(bundled: &Path) -> PathBuf {
    let bin = bundled.parent().expect("bundled python folder");
    if cfg!(windows) {
        bin.to_path_buf()
    } else {
        bin.parent().expect("bundled python root").to_path_buf()
    }
}

/// Copies a folder tree, keeping symlinks on Unix (the bundle's Python has them).
fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let (from, to) = (entry.path(), dst.join(entry.file_name()));
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_tree(&from, &to)?;
        } else if cfg!(unix) && kind.is_symlink() {
            #[cfg(unix)]
            std::os::unix::fs::symlink(std::fs::read_link(&from)?, &to)?;
        } else {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

/// Copies the bundled Python to `dst` through a temporary sibling folder and a rename, so a
/// half copy is never used. A concurrent instance that renamed first wins.
fn copy_bundle(src: &Path, dst: &Path) -> std::io::Result<()> {
    let tmp = dst.with_extension(format!("tmp-{}", std::process::id()));
    std::fs::create_dir_all(tmp.parent().expect("runtime folder"))?;
    let _ = std::fs::remove_dir_all(&tmp);
    let renamed = copy_tree(src, &tmp).and_then(|()| std::fs::rename(&tmp, dst));
    if renamed.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
        if dst.is_dir() {
            return Ok(());
        }
    }
    renamed
}

/// The folder `<data>/runtime/<version>` that holds the stable copy of the bundled Python. The
/// version comes from the bundled Python itself.
async fn runtime_dir(bundled: &Path, data: &Path, stop: &Stop) -> Res<PathBuf> {
    let version = ["-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"];
    let out = run_checked(
        bundled,
        &version,
        data,
        ("probe the bundled Python", "probe"),
        stop,
    )
    .await?;
    let version = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if version.is_empty() {
        return Err(env_failed(
            "probe",
            "probe the bundled Python",
            "it printed no version",
        ));
    }
    Ok(data.join("runtime").join(version))
}

/// Removes the `python.tmp-<pid>` folders that a killed process left in `runtime` (a half copy,
/// up to about 110 MB). The caller holds `env.lock`; a folder of a live process is kept.
fn remove_dead_copies(runtime: &Path) {
    for entry in std::fs::read_dir(runtime).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let pid = name
            .to_str()
            .and_then(|n| n.strip_prefix("python.tmp-"))
            .and_then(|p| p.parse::<u32>().ok());
        if pid.is_some_and(|pid| !process_alive(pid)) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Copies the bundled Python to `<runtime>/python` unless it is there. Older runtime folders stay.
async fn copy_runtime(bundled: &Path, runtime: &Path) -> Res<()> {
    remove_dead_copies(runtime);
    if bundled_python(runtime).exists() {
        return Ok(());
    }
    let (src, dst) = (python_root(bundled), runtime.join("python"));
    tokio::task::spawn_blocking(move || copy_bundle(&src, &dst))
        .await
        .map_err(|e| env_failed("copy", "copy the bundled Python", &e.to_string()))?
        .map_err(|e| env_failed("copy", "copy the bundled Python", &e.to_string()))
}

/// Takes the exclusive lock `<data>/env.lock`, which other app instances on the same data folder
/// also take, and waits for it. Released when the returned file is dropped.
async fn lock_env(data: &Path) -> Res<std::fs::File> {
    let (dir, path) = (data.to_path_buf(), data.join("env.lock"));
    let locked = move || -> std::io::Result<std::fs::File> {
        std::fs::create_dir_all(dir)?;
        let file = std::fs::File::create(path)?;
        file.lock()?;
        Ok(file)
    };
    tokio::task::spawn_blocking(locked)
        .await
        .map_err(|e| env_failed("lock", "lock the app environment", &e.to_string()))?
        .map_err(|e| env_failed("lock", "lock the app environment", &e.to_string()))
}

/// `run_active` and `install_running` (coded errors): a run and an install on the Stepscope
/// Python refuse each other, also across app instances (see `use_env`).
pub(crate) fn run_active() -> String {
    crate::interpreters::coded(
        "run_active",
        serde_json::json!({}),
        "a run is active: stop it before installing packages",
    )
}

pub(crate) fn install_running() -> String {
    crate::interpreters::coded(
        "install_running",
        serde_json::json!({}),
        "a package installation is running",
    )
}

pub(crate) fn update_running() -> String {
    crate::interpreters::coded(
        "update_running",
        serde_json::json!({}),
        "an update is being installed",
    )
}

/// Takes the use lock `<data>/env.use` of the app environment, without waiting, and holds it
/// until the returned file is dropped. Separate from `env.lock`, which only covers the making of
/// the env. Shared for a run with the Stepscope Python (from its start to the exit of its
/// process), exclusive for pip (from its start to its exit and cleanup): so many runs may share
/// the env, and an install excludes runs and other installs, also in another app instance. A
/// conflict is the coded error `install_running` (an install holds it) or `run_active`.
pub fn use_env(data: &Path, exclusive: bool) -> Res<std::fs::File> {
    let in_data = |e: std::io::Error| {
        env_failed(
            "data",
            &format!("create {}", data.display()),
            &e.to_string(),
        )
    };
    let failed = |e: std::io::Error| env_failed("lock", "lock the app environment", &e.to_string());
    std::fs::create_dir_all(data).map_err(in_data)?;
    let file = std::fs::File::create(data.join("env.use")).map_err(in_data)?;
    match if exclusive {
        file.try_lock()
    } else {
        file.try_lock_shared()
    } {
        Ok(()) => Ok(file),
        Err(std::fs::TryLockError::Error(e)) => Err(failed(e)),
        // A shared lock is refused only by an install. An exclusive one by an install or by
        // runs: runs let a shared lock through.
        Err(std::fs::TryLockError::WouldBlock) if exclusive && file.try_lock_shared().is_ok() => {
            Err(run_active())
        }
        Err(std::fs::TryLockError::WouldBlock) => Err(install_running()),
    }
}

/// Python of the app environment `<data>/env`. A missing venv is created from the stable copy
/// of the bundled Python. A venv made from another Python (an older version of the app based it
/// on the bundle itself, which an AppImage mounts at a new path on every launch) is re-pointed
/// to the copy in place: the installed packages are kept (TDD 5.2, F15). The env is ready only
/// with pip: a venv with a `pyvenv.cfg` is never cleared, it is repaired in place.
///
/// Copying the runtime and making or repairing the env happen under `<data>/env.lock`, so two
/// app instances that start cold do not race; readiness is checked again once the lock is taken.
/// The lock is not held after `ensure` returns, so runs and installs do not hold it.
pub async fn ensure(bundled: &Path, data: &Path) -> Res<PathBuf> {
    // The sender stays alive here, so the receiver never reports a stop.
    let (_never, stop) = watch::channel(false);
    ensure_until(bundled, data, stop).await
}

/// `ensure`, which does nothing once `stop` is set and ends its processes (venv, ensurepip,
/// pip) when it is set meanwhile. The app sets it at shutdown: the processes are gone before
/// `env.lock` is released, so the next app instance does not work on the env beside them.
pub async fn ensure_until(bundled: &Path, data: &Path, stop: Stop) -> Res<PathBuf> {
    if *stop.borrow() {
        return Err(CLOSING.into());
    }
    // The folder every Python of the app runs in; a first launch has not made it yet.
    std::fs::create_dir_all(data).map_err(|e| {
        env_failed(
            "data",
            &format!("create {}", data.display()),
            &e.to_string(),
        )
    })?;
    let runtime = runtime_dir(bundled, data, &stop).await?;
    let stable = bundled_python(&runtime);
    let env = env_dir(data);
    let env = env.as_path();
    let python = venv_python(env);
    let marker = env.join(READY);
    let ready = || python.exists() && made_from(env, &stable) && marker.exists();
    if ready() {
        return Ok(python);
    }
    // Another instance may hold the lock for a long time: closing does not wait for it.
    let _lock = tokio::select! {
        lock = lock_env(data) => lock?,
        () = stopped(stop.clone()) => return Err(CLOSING.into()),
    };
    if ready() {
        return Ok(python);
    }
    copy_runtime(bundled, &runtime).await?;
    let made = python.exists() && made_from(env, &stable);
    if !made {
        let mut args = vec!["-m", "venv"];
        if env.join("pyvenv.cfg").exists() {
            // `venv` skips links that exist, so drop the interpreter links first (the pip and
            // other scripts are plain files and stay).
            for entry in std::fs::read_dir(python.parent().expect("bin folder"))
                .into_iter()
                .flatten()
                .flatten()
            {
                if entry.file_type().is_ok_and(|t| t.is_symlink()) {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
            args.push("--upgrade");
        } else {
            // --clear also repairs a folder left by an interrupted attempt.
            args.push("--clear");
        }
        let env_arg = env.to_string_lossy();
        args.push(&env_arg);
        let what = ("create the app environment", "venv");
        run_checked(&stable, &args, data, what, &stop).await?;
    }
    let pip = ["-m", "pip", "--version"];
    let run_pip = ("run pip", "ensurepip");
    if run_checked(&python, &pip, data, run_pip, &stop)
        .await
        .is_err()
    {
        let ensurepip = ["-m", "ensurepip", "--upgrade", "--default-pip"];
        let what = ("install pip", "ensurepip");
        run_checked(&python, &ensurepip, data, what, &stop).await?;
        run_checked(&python, &pip, data, run_pip, &stop).await?;
    }
    std::fs::write(&marker, "").map_err(|e| {
        env_failed(
            "data",
            &format!("write {}", marker.display()),
            &e.to_string(),
        )
    })?;
    Ok(python)
}
