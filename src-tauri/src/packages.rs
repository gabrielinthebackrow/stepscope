//! Package specs typed by the user, checked before pip sees them (TDD 5.1, `pip_install`). pip
//! reads a file for `-r`, and takes URLs, paths and `name @ url`: only plain names, extras and
//! version specifiers get through. `pip_list` lists the packages of the app environment.
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::{Child, Command};

use crate::interpreters::coded;
use crate::pyenv;
use crate::trace::Res;
use crate::tree::{Tree, TAG_VAR};

const PIP_LIST_TIMEOUT: Duration = Duration::from_secs(30);
/// An install that is not over by then is killed.
pub const INSTALL_LIMIT: Duration = Duration::from_secs(10 * 60);
/// How long the pipes are read after pip exited: a survivor could hold them open forever.
const DRAIN_WAIT: Duration = Duration::from_secs(2);

const MAX_LEN: usize = 200;
/// Characters that make an item a URL, a path, a direct reference or an environment marker.
const FORBIDDEN: [char; 5] = ['@', '/', '\\', ':', ';'];
/// Comparison operators of a version specifier; two-character ones first.
const OPERATORS: [&str; 7] = ["==", "!=", ">=", "<=", "~=", "<", ">"];

/// Splits a spec on whitespace into items that are safe to pass to pip after `--`: each is a
/// PEP 508 name, optional extras in `[...]` and optional comma-separated version specifiers. A
/// refusal is the coded error `package_spec_invalid {spec, reason}`: `reason` is `empty`,
/// `too_long`, `option`, `url_or_path`, `marker` or `name`, and `spec` is the spec for the first
/// two and the item at fault for the others.
pub fn parse_spec(spec: &str) -> Res<Vec<String>> {
    let refuse = |spec: &str, reason: &str, message: String| {
        coded(
            "package_spec_invalid",
            serde_json::json!({"spec": spec, "reason": reason}),
            &message,
        )
    };
    if spec.chars().count() > MAX_LEN {
        let message = format!("the package spec is longer than {MAX_LEN} characters");
        return Err(refuse(spec, "too_long", message));
    }
    let items: Vec<String> = spec.split_whitespace().map(str::to_owned).collect();
    if items.is_empty() {
        return Err(refuse(spec, "empty", "the package spec is empty".into()));
    }
    for item in &items {
        check_item(item).map_err(|(reason, why)| {
            refuse(
                item,
                reason,
                format!("{item:?} is not a package name: {why}"),
            )
        })?;
    }
    Ok(items)
}

/// `Err` is the reason code and the English detail.
fn check_item(item: &str) -> Result<(), (&'static str, String)> {
    if item.starts_with('-') {
        return Err(("option", "options are not allowed".into()));
    }
    if let Some(c) = item.chars().find(|c| FORBIDDEN.contains(c)) {
        let reason = if c == ';' { "marker" } else { "url_or_path" };
        let why = format!("{c:?} is not allowed (no URLs, paths or markers)");
        return Err((reason, why));
    }
    let bad = |why: String| ("name", why);
    let (name, rest) = item.split_at(
        item.find(['[', '=', '!', '<', '>', '~'])
            .unwrap_or(item.len()),
    );
    check_name(name).map_err(bad)?;
    let specifiers = match rest.strip_prefix('[') {
        Some(inside) => {
            let (extras, after) = inside
                .split_once(']')
                .ok_or_else(|| bad("the extras are not closed".into()))?;
            extras.split(',').try_for_each(check_name).map_err(bad)?;
            after
        }
        None => rest,
    };
    if specifiers.is_empty() {
        return Ok(());
    }
    specifiers
        .split(',')
        .try_for_each(check_specifier)
        .map_err(bad)
}

/// Letters and digits, with `.`, `_` and `-` inside only.
fn check_name(name: &str) -> Result<(), String> {
    let alnum = |c: char| c.is_ascii_alphanumeric();
    let inside = |c: char| alnum(c) || matches!(c, '.' | '_' | '-');
    let ok = name.starts_with(alnum) && name.ends_with(alnum) && name.chars().all(inside);
    if ok {
        Ok(())
    } else {
        Err(format!("{name:?} is not a valid name"))
    }
}

/// An operator and a version of letters, digits and `. + ! * - _`.
fn check_specifier(part: &str) -> Result<(), String> {
    let operator = OPERATORS.iter().find(|op| part.starts_with(**op));
    let version = operator.map_or("", |op| &part[op.len()..]);
    let version_char =
        |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '!' | '*' | '-' | '_');
    if !version.is_empty() && version.chars().all(version_char) {
        Ok(())
    } else {
        Err(format!("{part:?} is not a version specifier"))
    }
}

/// A package of the app environment, as `pip list --format=json` reports it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct PipPackage {
    pub name: String,
    pub version: String,
}

/// Runs `<python> -I -m pip list --format=json --disable-pip-version-check` in `cwd` (the app
/// data folder, so no module of the launch folder is imported) with the environment of the app
/// interpreter and a 30 s limit (the process is killed when it is over). A failure is the last
/// error line of pip. `PIP_USER` and `PIP_PATH` are removed: they narrow the listing to the user
/// site or to a folder.
pub async fn pip_list(python: &Path, cwd: &Path) -> Res<Vec<PipPackage>> {
    let mut cmd = Command::new(python);
    pyenv::clean_python_env(&mut cmd);
    cmd.env_remove("PIP_USER")
        .env_remove("PIP_PATH")
        .current_dir(cwd)
        .args([
            "-I",
            "-m",
            "pip",
            "list",
            "--format=json",
            "--disable-pip-version-check",
        ])
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(PIP_LIST_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "pip list timed out after 30 s".to_string())?
        .map_err(|e| format!("cannot run pip: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let last = stderr.lines().rev().find(|l| !l.trim().is_empty());
        return Err(last.map_or_else(
            || format!("pip list failed: {}", out.status),
            |l| l.trim().to_owned(),
        ));
    }
    serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("cannot read the output of pip list: {e}"))
}

/// What `pip_install` streams to the Channel: a line of pip's stdout or stderr.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum PipEvent {
    Line { text: String },
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PipStatus {
    Ok,
    Failed,
    Cancelled,
}

/// How an install ended. `message` is pip's last `ERROR:` line when it failed.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct PipResult {
    pub status: PipStatus,
    pub code: Option<i32>,
    pub message: Option<String>,
}

/// Install-destination settings pip reads from the environment: any of them would send the
/// package outside the app environment.
/// `PIP_PYTHON` (pip 22.3 and later) sends the install to another interpreter.
const DESTINATION_VARS: [&str; 5] = [
    "PIP_TARGET",
    "PIP_PREFIX",
    "PIP_ROOT",
    "PIP_USER",
    "PIP_PYTHON",
];

/// `pip install` of `items` (already checked by `parse_spec`, so they come after `--`) in `cwd`
/// (the app data folder, so no module of the launch folder is imported) and in its own process
/// group, tagged for the kill of its tree, with `extra_env` added. `tmp` is the temporary folder
/// of the install (`TMPDIR`, `TEMP` and `TMP`): pip's build folders go there, so the caller can
/// remove them all. It installs into the
/// interpreter's environment whatever the user's settings say: the destination variables are
/// removed, `--no-user` is passed and no `pip.conf` is read (`PIP_CONFIG_FILE` is the null
/// device). The index and offline variables still apply.
pub fn install_command(
    python: &Path,
    items: &[String],
    extra_env: &[(String, String)],
    tag: &str,
    cwd: &Path,
    tmp: &Path,
) -> Command {
    let mut cmd = Command::new(python);
    pyenv::clean_python_env(&mut cmd);
    for var in DESTINATION_VARS {
        cmd.env_remove(var);
    }
    // `-I` ignores PYTHONUNBUFFERED, so `-u` asks for unbuffered output.
    cmd.current_dir(cwd)
        .args([
            "-I",
            "-u",
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "--no-input",
            "--no-user",
        ])
        .args([
            "--progress-bar",
            "off",
            "--retries",
            "1",
            "--timeout",
            "15",
            "--",
        ])
        .args(items)
        .env(TAG_VAR, tag)
        .envs(["TMPDIR", "TEMP", "TMP"].map(|name| (name, tmp)))
        .env(
            "PIP_CONFIG_FILE",
            if cfg!(windows) { "nul" } else { "/dev/null" },
        )
        .envs(extra_env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // A group of its own, so the kill reaches every subprocess of pip.
    #[cfg(unix)]
    cmd.process_group(0);
    // CREATE_NO_WINDOW | CREATE_SUSPENDED: `Tree::new` puts the process in its job before it runs.
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000 | 0x0000_0004);
    cmd
}

/// How the pip process ended.
pub struct Finished {
    /// `None` when it was killed by a signal or could not be waited for.
    pub code: Option<i32>,
    pub success: bool,
    pub timed_out: bool,
    /// The last line that starts with `ERROR:`, without that prefix.
    pub last_error: Option<String>,
}

/// Sends the lines of `src` to `emit` as they arrive, and remembers the last `ERROR:` one.
async fn stream_lines(
    src: impl AsyncRead + Unpin,
    emit: Arc<dyn Fn(PipEvent) + Send + Sync>,
    last_error: Arc<Mutex<Option<String>>>,
) {
    let mut reader = BufReader::new(src);
    let mut raw = Vec::new();
    loop {
        raw.clear();
        match reader.read_until(b'\n', &mut raw).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let text = String::from_utf8_lossy(&raw)
            .trim_end_matches(['\r', '\n'])
            .to_owned();
        if let Some(error) = text.strip_prefix("ERROR:") {
            *last_error.lock().unwrap() = Some(error.trim().to_owned());
        }
        emit(PipEvent::Line { text });
    }
}

/// Streams the output of `child` and waits for it, at most `limit`: then its tree is killed.
/// `tree` must contain `child`.
pub async fn finish(
    mut child: Child,
    tree: &Tree,
    emit: Arc<dyn Fn(PipEvent) + Send + Sync>,
    limit: Duration,
) -> Finished {
    let last_error = Arc::new(Mutex::new(None));
    let mut readers = vec![];
    if let Some(out) = child.stdout.take() {
        readers.push(tokio::spawn(stream_lines(
            out,
            emit.clone(),
            last_error.clone(),
        )));
    }
    if let Some(err) = child.stderr.take() {
        readers.push(tokio::spawn(stream_lines(err, emit, last_error.clone())));
    }
    let waited = tokio::time::timeout(limit, child.wait()).await;
    let timed_out = waited.is_err();
    let status = match waited {
        Ok(status) => status.ok(),
        Err(_) => {
            tree.kill();
            child.wait().await.ok()
        }
    };
    for reader in readers {
        let aborter = reader.abort_handle();
        if tokio::time::timeout(DRAIN_WAIT, reader).await.is_err() {
            aborter.abort();
        }
    }
    let last_error = last_error.lock().unwrap().take();
    Finished {
        code: status.and_then(|s| s.code()),
        success: status.is_some_and(|s| s.success()) && !timed_out,
        timed_out,
        last_error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_names_extras_and_version_specifiers() {
        for (spec, items) in [
            ("numpy", vec!["numpy"]),
            ("numpy pandas", vec!["numpy", "pandas"]),
            ("  numpy \t pandas\n", vec!["numpy", "pandas"]),
            ("numpy==2.1", vec!["numpy==2.1"]),
            (
                "pandas[performance]>=2,<3",
                vec!["pandas[performance]>=2,<3"],
            ),
            ("Foo.bar_baz-2 a1", vec!["Foo.bar_baz-2", "a1"]),
            ("pkg[a,b-c]~=1.4.2", vec!["pkg[a,b-c]~=1.4.2"]),
            ("pkg!=1.0.*", vec!["pkg!=1.0.*"]),
            ("pkg==1!2.0rc1+local.1", vec!["pkg==1!2.0rc1+local.1"]),
        ] {
            assert_eq!(
                parse_spec(spec),
                Ok(items.into_iter().map(String::from).collect()),
                "{spec:?}"
            );
        }
    }

    #[test]
    fn refuses_what_pip_would_read_as_something_else() {
        let long = "a".repeat(201);
        for spec in [
            "",
            "   ",
            "-r /etc/hostname",
            "--index-url=http://x",
            "numpy -r x",
            "foo @ http://h/f.whl",
            "foo@http://h/f.whl",
            "./pkg",
            "../pkg",
            "/etc/hostname",
            r"C:\pkg",
            r"pkg\sub",
            "https://h/p.whl",
            "numpy;python_version<'3'",
            long.as_str(),
        ] {
            assert!(parse_spec(spec).is_err(), "{spec:?}");
        }
        assert!(parse_spec(&"a".repeat(200)).is_ok());
    }

    /// The `code`, `reason` and `spec` of the coded error that `parse_spec` returns for `spec`.
    fn refusal(spec: &str) -> (String, String, String) {
        let error = parse_spec(spec).unwrap_err();
        let json: serde_json::Value = serde_json::from_str(&error).expect(&error);
        let text = |v: &serde_json::Value| v.as_str().unwrap().to_owned();
        (
            text(&json["code"]),
            text(&json["params"]["reason"]),
            text(&json["params"]["spec"]),
        )
    }

    #[test]
    fn a_refused_spec_is_a_coded_error_with_a_reason() {
        let long = "a".repeat(201);
        for (spec, reason, offending) in [
            ("", "empty", ""),
            ("  ", "empty", "  "),
            (long.as_str(), "too_long", long.as_str()),
            ("-r x", "option", "-r"),
            (
                "numpy --index-url=http://x",
                "option",
                "--index-url=http://x",
            ),
            ("foo@http://h/f.whl", "url_or_path", "foo@http://h/f.whl"),
            ("./pkg", "url_or_path", "./pkg"),
            (r"C:\pkg", "url_or_path", r"C:\pkg"),
            (
                "numpy;python_version<'3'",
                "marker",
                "numpy;python_version<'3'",
            ),
            ("num py=1", "name", "py=1"),
            ("_x", "name", "_x"),
            ("pandas[a", "name", "pandas[a"),
            ("numpy==", "name", "numpy=="),
        ] {
            assert_eq!(
                refusal(spec),
                (
                    "package_spec_invalid".into(),
                    reason.into(),
                    offending.into()
                ),
                "{spec:?}"
            );
        }
    }

    #[test]
    fn the_message_of_a_refusal_stays_in_english() {
        let error = parse_spec("-r x").unwrap_err();
        let json: serde_json::Value = serde_json::from_str(&error).unwrap();
        assert_eq!(
            json["message"],
            "\"-r\" is not a package name: options are not allowed"
        );
    }

    #[test]
    fn refuses_malformed_names_extras_and_specifiers() {
        for spec in [
            "_x",
            "x_",
            "-x",
            "x-",
            ".x",
            "x.",
            "num py=1",
            "numpy=2",
            "numpy===2",
            "numpy==",
            "numpy==2,",
            "numpy==2,,<3",
            "numpy>=",
            "numpy>>2",
            "pandas[",
            "pandas[]",
            "pandas[a",
            "pandas[a,]",
            "pandas[a b]",
            "pandas[a]x",
            "numpy>=2<3",
            "numpy==2 .1",
            "numpy>=",
            "==2",
            "[x]",
            "n$mpy",
            "nümpy",
        ] {
            assert!(parse_spec(spec).is_err(), "{spec:?}");
        }
    }

    #[test]
    fn reads_the_json_of_pip_list() {
        let json = br#"[{"name": "pip", "version": "26.0"}, {"name": "Foo", "version": "1.0", "editable_project_location": "/x"}]"#;
        let list: Vec<PipPackage> = serde_json::from_slice(json).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(
            (list[1].name.as_str(), list[1].version.as_str()),
            ("Foo", "1.0")
        );
    }
}
