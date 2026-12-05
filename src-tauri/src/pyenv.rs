//! The app's own Python environment (TDD 5.2): a venv in `<app_data>/env` created from the
//! bundled CPython on first use. The bundle can be read-only, the venv is not inside it.
use std::path::{Path, PathBuf};

use tokio::process::Command;

use crate::trace::Res;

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
    let Some(appdir) = std::env::var_os("APPDIR") else {
        return;
    };
    for name in ["LD_LIBRARY_PATH", "PATH"] {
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

/// A Python command with the app's clean environment (no console window on Windows).
fn python_command(python: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new(python);
    clean_python_env(&mut cmd);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd
}

/// Runs `cmd`; an error carries `what` and the stderr of the process when it fails.
async fn run_checked(mut cmd: Command, what: &str) -> Res<std::process::Output> {
    let out = cmd.output().await.map_err(|e| format!("cannot {what}: {e}"))?;
    if out.status.success() {
        return Ok(out);
    }
    Err(format!("cannot {what}: {}", String::from_utf8_lossy(&out.stderr)))
}

/// Python of the app environment. A missing venv is created. A venv whose bundled Python moved
/// (an AppImage mounts at a new path on every launch, the interpreter links in `bin` then
/// dangle) is repaired in place: the installed packages are kept (TDD 5.2, F15). The env is
/// ready only with pip: a venv with a `pyvenv.cfg` is never cleared, it is repaired in place.
pub async fn ensure(bundled: &Path, env: &Path) -> Res<PathBuf> {
    let python = venv_python(env);
    let marker = env.join(READY);
    let made = python.exists() && made_from(env, bundled);
    if made && marker.exists() {
        return Ok(python);
    }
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
        run_checked(python_command(bundled, &args), "create the app environment").await?;
    }
    let pip = ["-m", "pip", "--version"];
    if run_checked(python_command(&python, &pip), "run pip").await.is_err() {
        let ensurepip = ["-m", "ensurepip", "--upgrade", "--default-pip"];
        run_checked(python_command(&python, &ensurepip), "install pip").await?;
        run_checked(python_command(&python, &pip), "run pip").await?;
    }
    std::fs::write(&marker, "").map_err(|e| format!("cannot write {}: {e}", marker.display()))?;
    Ok(python)
}
