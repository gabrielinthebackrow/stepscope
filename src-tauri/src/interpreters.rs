//! Interpreters for the user (PRD F14, TDD 5.1, 5.2): the discovery behind `list_interpreters` and
//! the checks of a user-chosen interpreter before a run. An interpreter must exist, start, import
//! `sqlite3` (the tracer needs it) and be Python 3.9 or newer.
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;

use crate::pyenv;
use crate::trace::Res;

/// Oldest Python that Stepscope supports.
const MIN_VERSION: (u32, u32) = (3, 9);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// The probe error of a probe that ran out of time, which `require` codes as `interpreter_timeout`.
const TIMED_OUT: &str = "timed out";

/// A user-facing error as JSON text, `{"code","params","message"}`: the UI translates by `code`
/// and `params`, `message` is the English text.
pub(crate) fn coded(code: &str, params: serde_json::Value, message: &str) -> String {
    serde_json::json!({"code": code, "params": params, "message": message}).to_string()
}

#[derive(Debug, PartialEq)]
pub struct Probe {
    pub version: (u32, u32, u32),
    pub prefix: String,
}

/// Parses `(3, 8, 20) /usr`, what `print(sys.version_info[:3], sys.prefix)` writes.
fn parse(line: &str) -> Option<Probe> {
    let (version, prefix) = line.strip_prefix('(')?.split_once(") ")?;
    let mut parts = version.split(", ").map(|n| n.parse::<u32>());
    let version = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    Some(Probe {
        version,
        prefix: prefix.to_owned(),
    })
}

/// The last non-empty line of a process's stderr, trimmed: the reason of its failure.
pub(crate) fn last_line(stderr: &[u8]) -> Option<String> {
    let stderr = String::from_utf8_lossy(stderr);
    let line = stderr.lines().rev().find(|l| !l.trim().is_empty());
    line.map(|l| l.trim().to_owned())
}

/// Runs a command with a null stdin and the 5 s limit; the process is killed when it is over.
async fn output_within(mut cmd: Command) -> Res<std::process::Output> {
    cmd.stdin(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(crate::tree::CREATE_NO_WINDOW);
    tokio::time::timeout(PROBE_TIMEOUT, cmd.output())
        .await
        .map_err(|_| TIMED_OUT.to_string())?
        .map_err(|e| e.to_string())
}

/// Runs the interpreter once, with the environment of a run and a 5 s limit (the process is
/// killed when it is over). `cwd` is the project root, where a version shim (pyenv) reads its
/// `.python-version`; `-I` keeps the modules of that folder from being imported. The error is the
/// reason, for the message to the user.
pub async fn probe(path: &Path, cwd: Option<&Path>) -> Res<Probe> {
    let mut cmd = Command::new(path);
    pyenv::clean_user_python_env(&mut cmd);
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    cmd.args([
        "-I",
        "-c",
        "import sys, sqlite3; print(sys.version_info[:3], sys.prefix)",
    ]);
    let out = output_within(cmd).await?;
    if !out.status.success() {
        return Err(last_line(&out.stderr).unwrap_or_else(|| out.status.to_string()));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let line = stdout.lines().next().unwrap_or_default();
    parse(line).ok_or_else(|| format!("unexpected output: {line:?}"))
}

/// The checks of `start_run` for an interpreter that is not the app one, probed from `cwd` (the
/// root of the run) and its probe. The errors are `coded`:
/// `interpreter_not_found`, `interpreter_timeout`, `interpreter_unusable` and `interpreter_too_old`.
pub async fn require(path: &Path, cwd: &Path) -> Res<Probe> {
    let shown = path.display().to_string();
    if !path.exists() {
        let message = format!("interpreter not found: {shown}");
        return Err(coded(
            "interpreter_not_found",
            serde_json::json!({"path": shown}),
            &message,
        ));
    }
    let probe = probe(path, Some(cwd)).await.map_err(|reason| {
        let message = format!("{shown} is not a usable Python: {reason}");
        if reason == TIMED_OUT {
            coded(
                "interpreter_timeout",
                serde_json::json!({"path": shown}),
                &message,
            )
        } else {
            coded(
                "interpreter_unusable",
                serde_json::json!({"path": shown, "detail": reason}),
                &message,
            )
        }
    })?;
    let (major, minor, patch) = probe.version;
    if (major, minor) < MIN_VERSION {
        let message = format!(
            "{shown} is Python {major}.{minor}.{patch}; Stepscope needs Python {}.{} or newer",
            MIN_VERSION.0, MIN_VERSION.1
        );
        let params = serde_json::json!({
            "path": shown,
            "version": format!("{major}.{minor}"),
            "min": format!("{}.{}", MIN_VERSION.0, MIN_VERSION.1),
        });
        return Err(coded("interpreter_too_old", params, &message));
    }
    Ok(probe)
}

/// Whether `prefix` (the `sys.prefix` of a probe) is the app venv of `app_python`, whatever path
/// the interpreter was found by (`env/bin/python3` is `env/bin/python`).
pub fn is_app_env(prefix: &str, app_python: &Path) -> bool {
    let Some(env) = app_python.parent().and_then(Path::parent) else {
        return false;
    };
    match (Path::new(prefix).canonicalize(), env.canonicalize()) {
        (Ok(prefix), Ok(env)) => prefix == env,
        _ => false,
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    App,
    Path,
    Project,
    Conda,
    Py,
}

/// An interpreter that `list_interpreters` offers. `path` is as found, never canonicalized.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Interpreter {
    pub path: String,
    pub version: (u32, u32, u32),
    pub source: Source,
}

/// Where `discover` looks, so a test can point it at temporary folders and fake commands.
pub struct Discovery {
    /// The value of `PATH`.
    pub path_var: OsString,
    /// The project folder, whose `.venv` and `venv` are offered.
    pub root: Option<PathBuf>,
    /// The conda command (`conda env list --json`).
    pub conda: OsString,
    /// The Windows launcher (`py -0p`); `None` elsewhere.
    pub py: Option<OsString>,
}

/// The Windows Store alias `...\WindowsApps\python.exe`: it opens the Store instead of running.
fn is_windows_apps_alias(path: &Path) -> bool {
    let text = path.to_string_lossy().to_lowercase().replace('\\', "/");
    let mut parts = text.rsplit('/');
    let (name, parent) = (
        parts.next().unwrap_or_default(),
        parts.next().unwrap_or_default(),
    );
    parent == "windowsapps" && name.starts_with("python") && name.ends_with(".exe")
}

/// The paths in the output of `py -0p`: the text from the drive letter (`C:\`) to the line end.
fn parse_py_list(text: &str) -> Vec<PathBuf> {
    text.lines()
        .filter_map(|line| {
            let b = line.as_bytes();
            let colon = (1..b.len().saturating_sub(1)).find(|&i| {
                b[i] == b':'
                    && b[i + 1] == b'\\'
                    && b[i - 1].is_ascii_alphabetic()
                    && (i == 1 || b[i - 2].is_ascii_whitespace())
            })?;
            Some(PathBuf::from(line[colon - 1..].trim()))
        })
        .collect()
}

/// The prefixes in the output of `conda env list --json`.
fn parse_conda_envs(json: &[u8]) -> Vec<PathBuf> {
    let value: serde_json::Value = serde_json::from_slice(json).unwrap_or_default();
    let envs = value["envs"].as_array().into_iter().flatten();
    envs.filter_map(|e| e.as_str().map(PathBuf::from))
        .filter(|p| p.is_absolute())
        .collect()
}

fn conda_python(prefix: &Path) -> PathBuf {
    if cfg!(windows) {
        prefix.join("python.exe")
    } else {
        prefix.join("bin").join("python")
    }
}

/// `python3` and `python` in the folders of PATH (a relative one is read from the launch folder),
/// except the ones inside the AppImage.
fn path_candidates(path_var: &OsStr) -> Vec<PathBuf> {
    let appdir = std::env::var_os("APPDIR");
    let names = if cfg!(windows) {
        ["python3.exe", "python.exe"]
    } else {
        ["python3", "python"]
    };
    // A relative entry is read from the launch folder; the path is joined, never canonicalized.
    let launch = std::env::current_dir().ok();
    let dirs = std::env::split_paths(path_var)
        .filter_map(|d| match &launch {
            Some(launch) if d.is_relative() => Some(launch.join(d)),
            _ => d.is_absolute().then_some(d),
        })
        .filter(|d| !appdir.as_ref().is_some_and(|a| d.starts_with(a)));
    dirs.flat_map(|d| names.map(|n| d.join(n)))
        .filter(|p| p.is_file())
        .collect()
}

/// Runs `command args`, with the 5 s limit; `None` when it fails or does not exist.
async fn command_output(command: &OsStr, args: &[&str]) -> Option<Vec<u8>> {
    let mut cmd = Command::new(command);
    pyenv::clean_user_python_env(&mut cmd);
    cmd.args(args);
    let out = output_within(cmd).await.ok()?;
    out.status.success().then_some(out.stdout)
}

/// Probes the candidates in parallel and keeps, in order, the usable ones: they start, import
/// `sqlite3` and are 3.9 or newer. The prefix of each is returned for the removal of duplicates.
async fn probe_all(
    candidates: Vec<PathBuf>,
    source: Source,
    cwd: Option<&Path>,
) -> Vec<(Interpreter, String)> {
    let probes: Vec<_> = candidates
        .into_iter()
        .filter(|p| !is_windows_apps_alias(p))
        .map(|path| {
            let cwd = cwd.map(Path::to_path_buf);
            tokio::spawn(async move { (probe(&path, cwd.as_deref()).await, path) })
        })
        .collect();
    let mut found = vec![];
    for probe in probes {
        let Ok((Ok(probe), path)) = probe.await else {
            continue;
        };
        if (probe.version.0, probe.version.1) >= MIN_VERSION {
            let path = path.to_string_lossy().into_owned();
            found.push((
                Interpreter {
                    path,
                    version: probe.version,
                    source,
                },
                probe.prefix,
            ));
        }
    }
    found
}

/// The interpreters to offer, first the app environment (`app_python`, with the version of the
/// bundled Python it is made from: it is listed while the environment is still being prepared),
/// then PATH, `py -0p`, the project's `.venv` and `venv`, and conda. Every candidate is probed;
/// one with the same `(sys.prefix, version)` as an earlier one is dropped, and so is any other
/// path of the app environment (by its `sys.prefix`).
pub async fn discover(app_python: &Path, bundled: &Path, found: &Discovery) -> Vec<Interpreter> {
    // A root that is not a folder (yet) is not a working directory: the probes run where the app is.
    let cwd = found.root.as_deref().filter(|r| r.is_dir());
    let app = async {
        let probe = probe(bundled, cwd).await.ok()?;
        let path = app_python.to_string_lossy().into_owned();
        // The venv is its own prefix, which no other candidate can share.
        Some((
            Interpreter {
                path: path.clone(),
                version: probe.version,
                source: Source::App,
            },
            path,
        ))
    };
    let on_path = probe_all(path_candidates(&found.path_var), Source::Path, cwd);
    let py = async {
        let Some(py) = &found.py else { return vec![] };
        let text = command_output(py, &["-0p"]).await.unwrap_or_default();
        probe_all(
            parse_py_list(&String::from_utf8_lossy(&text)),
            Source::Py,
            cwd,
        )
        .await
    };
    let project = {
        let dirs = found
            .root
            .iter()
            .flat_map(|r| [r.join(".venv"), r.join("venv")]);
        let pythons = dirs
            .map(|d| pyenv::venv_python(&d))
            .filter(|p| p.exists())
            .collect();
        probe_all(pythons, Source::Project, cwd)
    };
    let conda = async {
        let json = command_output(&found.conda, &["env", "list", "--json"])
            .await
            .unwrap_or_default();
        let pythons = parse_conda_envs(&json)
            .iter()
            .map(|p| conda_python(p))
            .collect();
        probe_all(pythons, Source::Conda, cwd).await
    };
    let (app, on_path, py, project, conda) = tokio::join!(app, on_path, py, project, conda);

    let mut seen = vec![];
    let mut list = vec![];
    let others = on_path.into_iter().chain(py).chain(project).chain(conda);
    let others = others.filter(|(_, prefix)| !is_app_env(prefix, app_python));
    for (interpreter, prefix) in app.into_iter().chain(others) {
        let key = (prefix, interpreter.version);
        if !seen.contains(&key) {
            seen.push(key);
            list.push(interpreter);
        }
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_what_python_prints() {
        assert_eq!(
            parse("(3, 13, 1) /opt/my python"),
            Some(Probe {
                version: (3, 13, 1),
                prefix: "/opt/my python".into()
            })
        );
        assert_eq!(parse("3.13.1 /usr"), None);
        assert_eq!(parse("(3, x, 1) /usr"), None);
    }

    #[test]
    fn reads_the_paths_of_py_0p() {
        let output = "Installed Pythons found by py Launcher for Windows\n \
 -V:3.13 *        C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Python313\\python.exe\n \
 -V:3.12          C:\\Python312\\python.exe\n \
 -3.11-32         C:\\Program Files (x86)\\Python311\\python.exe\n\n";
        assert_eq!(
            parse_py_list(output),
            [
                r"C:\Users\me\AppData\Local\Programs\Python\Python313\python.exe",
                r"C:\Python312\python.exe",
                r"C:\Program Files (x86)\Python311\python.exe",
            ]
            .map(PathBuf::from)
        );
        assert!(parse_py_list("No installed Pythons found!\n").is_empty());
    }

    #[test]
    fn drops_only_the_windows_store_alias() {
        let alias = |p: &str| is_windows_apps_alias(Path::new(p));
        assert!(alias(
            r"C:\Users\me\AppData\Local\Microsoft\WindowsApps\python.exe"
        ));
        assert!(alias(
            r"C:\Users\me\AppData\Local\Microsoft\WindowsApps\python3.exe"
        ));
        assert!(!alias(
            r"C:\Users\me\AppData\Local\Programs\Python\Python313\python.exe"
        ));
        assert!(!alias(
            r"C:\Program Files\WindowsApps\PythonSoftwareFoundation.Python.3.13_x64\python.exe"
        ));
    }

    #[test]
    fn reads_the_prefixes_of_conda_env_list() {
        let root = PathBuf::from(if cfg!(windows) {
            r"C:\opt\conda"
        } else {
            "/opt/conda"
        });
        let env = root.join("envs").join("x");
        let json = serde_json::json!({"envs": [&root, &env, "relative"]}).to_string();
        assert_eq!(parse_conda_envs(json.as_bytes()), [root, env]);
        assert!(parse_conda_envs(b"not json").is_empty());
    }
}
