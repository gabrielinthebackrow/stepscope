//! Package specs typed by the user, checked before pip sees them (TDD 5.1, `pip_install`). pip
//! reads a file for `-r`, and takes URLs, paths and `name @ url`: only plain names, extras and
//! version specifiers get through. `pip_list` lists the packages of the app environment.
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

use crate::pyenv;
use crate::trace::Res;

const PIP_LIST_TIMEOUT: Duration = Duration::from_secs(30);

const MAX_LEN: usize = 200;
/// Characters that make an item a URL, a path, a direct reference or an environment marker.
const FORBIDDEN: [char; 5] = ['@', '/', '\\', ':', ';'];
/// Comparison operators of a version specifier; two-character ones first.
const OPERATORS: [&str; 7] = ["==", "!=", ">=", "<=", "~=", "<", ">"];

/// Splits a spec on whitespace into items that are safe to pass to pip after `--`: each is a
/// PEP 508 name, optional extras in `[...]` and optional comma-separated version specifiers.
pub fn parse_spec(spec: &str) -> Res<Vec<String>> {
    if spec.chars().count() > MAX_LEN {
        return Err(format!("the package spec is longer than {MAX_LEN} characters"));
    }
    let items: Vec<String> = spec.split_whitespace().map(str::to_owned).collect();
    if items.is_empty() {
        return Err("the package spec is empty".into());
    }
    for item in &items {
        check_item(item).map_err(|reason| format!("{item:?} is not a package name: {reason}"))?;
    }
    Ok(items)
}

fn check_item(item: &str) -> Result<(), String> {
    if item.starts_with('-') {
        return Err("options are not allowed".into());
    }
    if let Some(c) = item.chars().find(|c| FORBIDDEN.contains(c)) {
        return Err(format!("{c:?} is not allowed (no URLs, paths or markers)"));
    }
    let (name, rest) = item.split_at(item.find(['[', '=', '!', '<', '>', '~']).unwrap_or(item.len()));
    check_name(name)?;
    let specifiers = match rest.strip_prefix('[') {
        Some(inside) => {
            let (extras, after) = inside.split_once(']').ok_or("the extras are not closed")?;
            extras.split(',').try_for_each(check_name)?;
            after
        }
        None => rest,
    };
    if specifiers.is_empty() {
        return Ok(());
    }
    specifiers.split(',').try_for_each(check_specifier)
}

/// Letters and digits, with `.`, `_` and `-` inside only.
fn check_name(name: &str) -> Result<(), String> {
    let alnum = |c: char| c.is_ascii_alphanumeric();
    let inside = |c: char| alnum(c) || matches!(c, '.' | '_' | '-');
    let ok = name.starts_with(alnum) && name.ends_with(alnum) && name.chars().all(inside);
    if ok { Ok(()) } else { Err(format!("{name:?} is not a valid name")) }
}

/// An operator and a version of letters, digits and `. + ! * - _`.
fn check_specifier(part: &str) -> Result<(), String> {
    let operator = OPERATORS.iter().find(|op| part.starts_with(**op));
    let version = operator.map_or("", |op| &part[op.len()..]);
    let version_char = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '!' | '*' | '-' | '_');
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

/// Runs `<python> -m pip list --format=json --disable-pip-version-check` with the environment of
/// the app interpreter and a 30 s limit (the process is killed when it is over). A failure is
/// the last error line of pip.
pub async fn pip_list(python: &Path) -> Res<Vec<PipPackage>> {
    let mut cmd = Command::new(python);
    pyenv::clean_python_env(&mut cmd);
    cmd.args(["-m", "pip", "list", "--format=json", "--disable-pip-version-check"])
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
        return Err(last.map_or_else(|| format!("pip list failed: {}", out.status), |l| l.trim().to_owned()));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("cannot read the output of pip list: {e}"))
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
            ("pandas[performance]>=2,<3", vec!["pandas[performance]>=2,<3"]),
            ("Foo.bar_baz-2 a1", vec!["Foo.bar_baz-2", "a1"]),
            ("pkg[a,b-c]~=1.4.2", vec!["pkg[a,b-c]~=1.4.2"]),
            ("pkg!=1.0.*", vec!["pkg!=1.0.*"]),
            ("pkg==1!2.0rc1+local.1", vec!["pkg==1!2.0rc1+local.1"]),
        ] {
            assert_eq!(parse_spec(spec), Ok(items.into_iter().map(String::from).collect()), "{spec:?}");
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

    #[test]
    fn refuses_malformed_names_extras_and_specifiers() {
        for spec in [
            "_x", "x_", "-x", "x-", ".x", "x.", "num py=1", "numpy=2", "numpy===2", "numpy==", "numpy==2,",
            "numpy==2,,<3", "numpy>=", "numpy>>2", "pandas[", "pandas[]", "pandas[a", "pandas[a,]", "pandas[a b]",
            "pandas[a]x", "numpy>=2<3", "numpy==2 .1", "numpy>=", "==2", "[x]", "n$mpy", "nümpy",
        ] {
            assert!(parse_spec(spec).is_err(), "{spec:?}");
        }
    }

    #[test]
    fn reads_the_json_of_pip_list() {
        let json = br#"[{"name": "pip", "version": "26.0"}, {"name": "Foo", "version": "1.0", "editable_project_location": "/x"}]"#;
        let list: Vec<PipPackage> = serde_json::from_slice(json).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!((list[1].name.as_str(), list[1].version.as_str()), ("Foo", "1.0"));
    }
}
