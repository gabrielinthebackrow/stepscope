//! The app environment is built from a stable copy of the bundled Python, so it survives the
//! bundle being mounted anew at each launch (AppImage).
#![cfg(unix)]
mod common;

use std::path::Path;
use std::process::Command;

use stepscope_lib::pyenv;

fn run(python: &Path, code: &str) -> std::process::Output {
    Command::new(python).args(["-c", code]).output().unwrap()
}

#[tokio::test]
async fn environment_made_from_another_home_is_repaired_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let env = dir.path().join("env");
    let bundled = pyenv::bundled_python(&common::resources());
    let python = pyenv::ensure(&bundled, dir.path()).await.unwrap();
    let out = run(
        &python,
        "import sysconfig; print(sysconfig.get_paths()['purelib'])",
    );
    let purelib = String::from_utf8(out.stdout).unwrap();
    std::fs::write(Path::new(purelib.trim()).join("fakepkg.py"), "VALUE = 42\n").unwrap();
    std::fs::write(env.join("marker"), "kept").unwrap();

    // pyvenv.cfg says another Python made the venv, while this one is still in place.
    let other = dir.path().join("other");
    std::fs::create_dir(&other).unwrap();
    let cfg = std::fs::read_to_string(env.join("pyvenv.cfg")).unwrap();
    let edited: Vec<String> = cfg
        .lines()
        .map(|l| {
            if l.starts_with("home") {
                format!("home = {}", other.display())
            } else {
                l.to_string()
            }
        })
        .collect();
    std::fs::write(env.join("pyvenv.cfg"), edited.join("\n")).unwrap();

    let python = pyenv::ensure(&bundled, dir.path()).await.unwrap();
    let out = run(
        &python,
        "import fakepkg, sys; print(fakepkg.VALUE, sys.base_prefix)",
    );
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8(out.stdout).unwrap();
    let (value, prefix) = text.trim().split_once(' ').unwrap();
    // The stable copy of the bundle, the only one under runtime/.
    let version = std::fs::read_dir(dir.path().join("runtime")).unwrap().next();
    let bundle = version.unwrap().unwrap().path().join("python");
    let bundle = bundle.canonicalize().unwrap();
    assert_eq!(
        (value, Path::new(prefix).canonicalize().unwrap()),
        ("42", bundle.clone())
    );
    let cfg = std::fs::read_to_string(env.join("pyvenv.cfg")).unwrap();
    let home = cfg.lines().find_map(|l| l.strip_prefix("home = ")).unwrap();
    assert_eq!(Path::new(home).canonicalize().unwrap(), bundle.join("bin"));
    assert!(env.join("marker").exists());
}

/// Bytes of a folder as the bundler stores it: symlinks are followed and stored as copies.
fn bundled_size(dir: &Path, big_aliases: &mut Vec<String>) -> u64 {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| {
            let path = entry.unwrap().path();
            let link = std::fs::symlink_metadata(&path).unwrap();
            let meta = std::fs::metadata(&path).unwrap();
            if meta.is_dir() {
                bundled_size(&path, big_aliases)
            } else {
                if link.is_symlink() && meta.len() > 1_000_000 {
                    big_aliases.push(path.display().to_string());
                }
                meta.len()
            }
        })
        .sum()
}

#[test]
fn bundled_python_is_small_and_has_no_big_aliases() {
    // PRD N7: the installer is about 40-60 MB. A symlink to the 30 MB interpreter or libpython
    // is bundled as a full copy, so there must be none.
    let bundle = common::resources().join("python");
    let mut aliases = vec![];
    let size = bundled_size(&bundle, &mut aliases);
    assert!(aliases.is_empty(), "big symlinks: {aliases:?}");
    assert!(size < 130_000_000, "bundled Python is {size} bytes");
    let python = pyenv::bundled_python(&common::resources());
    assert!(std::fs::symlink_metadata(&python).unwrap().is_file());
}

#[tokio::test]
async fn environment_without_pip_gets_pip_and_keeps_packages() {
    let dir = tempfile::tempdir().unwrap();
    let env = dir.path().join("env");
    let bundled = pyenv::bundled_python(&common::resources());
    // What an interrupted `python -m venv` leaves: the venv without pip.
    let made = Command::new(&bundled)
        .args(["-m", "venv", "--without-pip"])
        .arg(&env)
        .status()
        .unwrap();
    assert!(made.success());
    let python = pyenv::venv_python(&env);
    let out = run(
        &python,
        "import sysconfig; print(sysconfig.get_paths()['purelib'])",
    );
    let purelib = String::from_utf8(out.stdout).unwrap();
    std::fs::write(Path::new(purelib.trim()).join("fakepkg.py"), "VALUE = 42\n").unwrap();

    let python = pyenv::ensure(&bundled, dir.path()).await.unwrap();
    let pip = Command::new(&python)
        .args(["-m", "pip", "--version"])
        .output()
        .unwrap();
    assert!(
        pip.status.success(),
        "{}",
        String::from_utf8_lossy(&pip.stderr)
    );
    let out = run(&python, "import fakepkg; print(fakepkg.VALUE)");
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "42");
    assert!(env.join(".stepscope-ready").is_file());

    // A ready environment is left alone.
    let before = std::fs::metadata(env.join("pyvenv.cfg"))
        .unwrap()
        .modified()
        .unwrap();
    pyenv::ensure(&bundled, dir.path()).await.unwrap();
    let after = std::fs::metadata(env.join("pyvenv.cfg"))
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(before, after);
}

/// A copy of `resources/python` in `<dir>/<name>/python`: one "mount" of the bundle.
fn mount(dir: &Path, name: &str) -> std::path::PathBuf {
    let root = dir.join(name);
    std::fs::create_dir(&root).unwrap();
    let copied = Command::new("cp")
        .arg("-R")
        .arg(common::resources().join("python"))
        .arg(root.join("python"))
        .status()
        .unwrap();
    assert!(copied.success());
    pyenv::bundled_python(&root)
}

fn purelib(python: &Path) -> std::path::PathBuf {
    let out = run(
        python,
        "import sysconfig; print(sysconfig.get_paths()['purelib'])",
    );
    Path::new(String::from_utf8(out.stdout).unwrap().trim()).to_path_buf()
}

fn imports_fakepkg(python: &Path) {
    let out = run(python, "import sys, fakepkg; print(fakepkg.VALUE)");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "42");
}

#[tokio::test]
async fn environment_survives_the_deletion_of_the_mounts_it_was_made_from() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let (a, b) = (mount(dir.path(), "a"), mount(dir.path(), "b"));

    let python = pyenv::ensure(&a, &data).await.unwrap();
    std::fs::write(purelib(&python).join("fakepkg.py"), "VALUE = 42\n").unwrap();
    std::fs::write(data.join("env").join("marker"), "kept").unwrap();
    // Another launch from another mount.
    let python = pyenv::ensure(&b, &data).await.unwrap();
    std::fs::remove_dir_all(b.parent().unwrap().parent().unwrap()).unwrap();
    imports_fakepkg(&python);
    std::fs::remove_dir_all(a.parent().unwrap().parent().unwrap()).unwrap();
    imports_fakepkg(&python);
    assert!(data.join("env").join("marker").exists());
}

#[tokio::test]
async fn environment_made_from_a_mount_moves_to_the_stable_copy() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let (a, b) = (mount(dir.path(), "a"), mount(dir.path(), "b"));
    let env = data.join("env");

    // What the previous version left: the env made directly from a mount.
    let made = Command::new(&a)
        .args(["-m", "venv"])
        .arg(&env)
        .status()
        .unwrap();
    assert!(made.success());
    let python = pyenv::venv_python(&env);
    std::fs::write(purelib(&python).join("fakepkg.py"), "VALUE = 42\n").unwrap();

    let python = pyenv::ensure(&b, &data).await.unwrap();
    imports_fakepkg(&python);
    let cfg = std::fs::read_to_string(env.join("pyvenv.cfg")).unwrap();
    let home = cfg.lines().find_map(|l| l.strip_prefix("home = ")).unwrap();
    assert!(
        Path::new(home)
            .canonicalize()
            .unwrap()
            .starts_with(data.join("runtime").canonicalize().unwrap()),
        "home = {home}"
    );
}
