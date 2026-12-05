//! Checks of a user-chosen interpreter before a run (PRD F14, TDD 5.2): it must exist, start,
//! import `sqlite3` (the tracer needs it) and be Python 3.9 or newer.
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;

use crate::pyenv;
use crate::trace::Res;

/// Oldest Python that Stepscope supports.
const MIN_VERSION: (u32, u32) = (3, 9);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, PartialEq)]
pub struct Probe {
    pub version: (u32, u32, u32),
    pub prefix: String,
}

/// Parses `(3, 8, 20) /usr`, what `print(sys.version_info[:3], sys.prefix)` writes.
fn parse(line: &str) -> Option<Probe> {
    let (version, prefix) = line.strip_prefix('(')?.split_once(") ")?;
    let mut parts = version.split(", ").map(|n| n.parse::<u32>());
    let version = (parts.next()?.ok()?, parts.next()?.ok()?, parts.next()?.ok()?);
    Some(Probe { version, prefix: prefix.to_owned() })
}

/// Runs the interpreter once, with the environment of a run and a 5 s limit (the process is
/// killed when it is over). The error is the reason, for the message to the user.
pub async fn probe(path: &Path) -> Res<Probe> {
    let mut cmd = Command::new(path);
    pyenv::clean_user_python_env(&mut cmd);
    cmd.args(["-c", "import sys, sqlite3; print(sys.version_info[:3], sys.prefix)"])
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(PROBE_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let reason = stderr.lines().rev().find(|l| !l.trim().is_empty());
        return Err(reason.map_or_else(|| out.status.to_string(), |l| l.trim().to_owned()));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let line = stdout.lines().next().unwrap_or_default();
    parse(line).ok_or_else(|| format!("unexpected output: {line:?}"))
}

/// The checks of `start_run` for an interpreter that is not the app one.
pub async fn require(path: &Path) -> Res<()> {
    let shown = path.display();
    if !path.exists() {
        return Err(format!("interpreter not found: {shown}"));
    }
    let probe = probe(path)
        .await
        .map_err(|reason| format!("{shown} is not a usable Python: {reason}"))?;
    let (major, minor, patch) = probe.version;
    if (major, minor) < MIN_VERSION {
        return Err(format!(
            "{shown} is Python {major}.{minor}.{patch}; Stepscope needs Python {}.{} or newer",
            MIN_VERSION.0, MIN_VERSION.1
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_what_python_prints() {
        assert_eq!(
            parse("(3, 13, 1) /opt/my python"),
            Some(Probe { version: (3, 13, 1), prefix: "/opt/my python".into() })
        );
        assert_eq!(parse("3.13.1 /usr"), None);
        assert_eq!(parse("(3, x, 1) /usr"), None);
    }
}
