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
    let version = std::fs::read_dir(dir.path().join("runtime"))
        .unwrap()
        .next();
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
        .current_dir(dir.path())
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

#[tokio::test]
async fn repairing_an_environment_without_pip_ignores_the_launch_folder() {
    let dir = tempfile::tempdir().unwrap();
    let bundled = pyenv::bundled_python(&common::resources());
    // A ready environment, then what a damaged one looks like: no pip and no ready marker, so
    // `ensure` finds `-m pip` failing and has to reach `ensurepip`.
    let python = pyenv::ensure(&bundled, dir.path()).await.unwrap();
    let site = purelib(&python);
    for entry in std::fs::read_dir(&site).unwrap().flatten() {
        if entry.file_name().to_string_lossy().starts_with("pip") {
            let path = entry.path();
            std::fs::remove_dir_all(&path).unwrap();
        }
    }
    std::fs::remove_file(dir.path().join("env").join(".stepscope-ready")).unwrap();

    let launch = common::LaunchFolder::new().await;
    let python = pyenv::ensure(&bundled, dir.path()).await.unwrap();
    // Run in the data folder, not in the launch folder that holds the fake pip.py.
    let pip = Command::new(&python)
        .args(["-m", "pip", "--version"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    assert!(
        pip.status.success(),
        "{}",
        String::from_utf8_lossy(&pip.stderr)
    );
    assert!(String::from_utf8_lossy(&pip.stdout).starts_with("pip "));
    assert!(!launch.pip_ran(), "the pip.py of the launch folder ran");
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

/// Not a test of its own: the child process of the lock tests. Calls `ensure` with the folders
/// that the parent passes in the environment.
#[ignore]
#[tokio::test]
async fn helper_ensure() {
    let bundled = std::env::var("STEPSCOPE_TEST_BUNDLED").unwrap();
    let data = std::env::var("STEPSCOPE_TEST_DATA").unwrap();
    pyenv::ensure(Path::new(&bundled), Path::new(&data))
        .await
        .unwrap();
}

fn spawn_helper(bundled: &Path, data: &Path) -> std::process::Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "helper_ensure", "--ignored"])
        .env("STEPSCOPE_TEST_BUNDLED", bundled)
        .env("STEPSCOPE_TEST_DATA", data)
        .spawn()
        .unwrap()
}

/// Waits for the child to exit, at most 120 s.
fn wait_success(mut child: std::process::Child) -> bool {
    for _ in 0..1200 {
        if let Some(status) = child.try_wait().unwrap() {
            return status.success();
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    child.kill().unwrap();
    panic!("helper did not finish");
}

#[tokio::test]
async fn ensure_waits_for_the_lock_of_another_process() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    std::fs::create_dir(&data).unwrap();
    let a = mount(dir.path(), "a");

    let lock = std::fs::File::create(data.join("env.lock")).unwrap();
    lock.lock().unwrap();
    let mut helper = spawn_helper(&a, &data);
    std::thread::sleep(std::time::Duration::from_secs(2));
    assert!(helper.try_wait().unwrap().is_none(), "helper finished");
    assert!(
        !data.join("env").exists(),
        "env made while the lock is held"
    );

    drop(lock);
    assert!(wait_success(helper));
    assert!(pyenv::venv_python(&data.join("env")).exists());
}

#[tokio::test]
async fn cold_starts_from_two_mounts_in_two_processes_agree() {
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (mount(dir.path(), "a"), mount(dir.path(), "b"));
    for round in 0..8 {
        let data = dir.path().join(format!("data{round}"));
        let helpers = [spawn_helper(&a, &data), spawn_helper(&b, &data)];
        for helper in helpers {
            assert!(wait_success(helper), "round {round}");
        }
        let env = data.join("env");
        let out = run(&pyenv::venv_python(&env), "import sys");
        assert!(out.status.success(), "round {round}");
        let cfg = std::fs::read_to_string(env.join("pyvenv.cfg")).unwrap();
        let home = cfg.lines().find_map(|l| l.strip_prefix("home = ")).unwrap();
        let runtime = data.join("runtime").canonicalize().unwrap();
        assert!(
            Path::new(home).canonicalize().unwrap().starts_with(runtime),
            "round {round}: home = {home}"
        );
    }
}

/// A fake bundled Python in `<root>/python/bin/python3.13`: it probes as 3.13.0 and its
/// `-m venv` makes a minimal venv. The first `-m venv` holds (waits for the file `release`)
/// and records its pid in `held.pid`; every later one appends `overlap` to `log` when the held
/// process is still alive at its start, then `write` before its first write.
fn fake_bundle(root: &Path, dir: &Path) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let python = pyenv::bundled_python(root);
    std::fs::create_dir_all(python.parent().unwrap()).unwrap();
    let d = dir.display();
    let script = format!(
        r#"#!/bin/sh
D='{d}'
if [ "$2" = -c ]; then echo 3.13.0; exit 0; fi
if [ "$3" = pip ]; then exit 0; fi
if mkdir "$D/first" 2>/dev/null; then
  echo $$ > "$D/held.pid"
  while [ ! -e "$D/release" ]; do sleep 0.05; done
elif kill -0 "$(cat "$D/held.pid")" 2>/dev/null; then
  echo overlap >> "$D/log"
fi
echo write >> "$D/log"
mkdir -p "$5/bin"
echo "home = $(dirname "$0")" > "$5/pyvenv.cfg"
cp "$0" "$5/bin/python"
"#
    );
    std::fs::write(&python, script).unwrap();
    std::fs::set_permissions(&python, std::fs::Permissions::from_mode(0o755)).unwrap();
    python
}

/// Lets the held fake process go when the test ends, also when an assertion fails.
struct Release<'a>(&'a Path);

impl Drop for Release<'_> {
    fn drop(&mut self) {
        let _ = std::fs::write(self.0.join("release"), "");
    }
}

#[tokio::test]
async fn shutdown_ends_the_bootstrap_before_another_runner_writes() {
    use std::sync::Arc;
    use std::time::Duration;
    use stepscope_lib::runner::Runner;

    let dir = tempfile::tempdir().unwrap();
    let (state, data) = (dir.path().join("state"), dir.path().join("data"));
    std::fs::create_dir(&state).unwrap();
    let _release = Release(&state);
    let bundled = fake_bundle(&dir.path().join("bundle"), &state);
    let new_runner = || {
        let runs = dir.path().join("runs");
        Arc::new(Runner::new(
            runs,
            dir.path().join("tracer.py"),
            bundled.clone(),
            data.clone(),
        ))
    };

    // Runner A: its `-m venv` waits.
    let a = new_runner();
    let task = tokio::spawn({
        let a = a.clone();
        async move { a.ensure_env().await }
    });
    let held = state.join("held.pid");
    for _ in 0..200 {
        if held.exists() && !std::fs::read_to_string(&held).unwrap().trim().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let pid: u32 = std::fs::read_to_string(&held)
        .unwrap()
        .trim()
        .parse()
        .unwrap();

    // The app closes: shutdown, then the process (and so the lock) goes away.
    tokio::time::timeout(Duration::from_secs(20), a.shutdown())
        .await
        .expect("shutdown did not finish");
    task.abort();
    let _ = task.await;
    assert!(
        !stepscope_lib::tree::process_alive(pid),
        "the bootstrap process outlived shutdown"
    );

    // Runner B, a new launch on the same data folder.
    let b = new_runner();
    tokio::time::timeout(Duration::from_secs(20), b.ensure_env())
        .await
        .expect("ensure_env did not finish")
        .unwrap();
    let log = std::fs::read_to_string(state.join("log")).unwrap();
    assert_eq!(log.trim(), "write", "B wrote while A's process ran: {log}");
}

#[tokio::test]
async fn a_half_copied_runtime_of_a_dead_process_is_removed() {
    let dir = tempfile::tempdir().unwrap();
    let (state, data) = (dir.path().join("state"), dir.path().join("data"));
    std::fs::create_dir(&state).unwrap();
    std::fs::write(state.join("release"), "").unwrap();
    let bundled = fake_bundle(&dir.path().join("bundle"), &state);

    // The runtime is copied already, so no copy runs: the cleanup does not depend on one.
    let runtime = data.join("runtime").join("3.13.0");
    std::fs::create_dir_all(&runtime).unwrap();
    let copied = Command::new("cp")
        .arg("-R")
        .arg(dir.path().join("bundle").join("python"))
        .arg(runtime.join("python"))
        .status()
        .unwrap();
    assert!(copied.success());
    // What a killed process left (a pid that is not alive), and what a live one is copying.
    let dead = runtime.join("python.tmp-999999");
    let own = runtime.join(format!("python.tmp-{}", std::process::id()));
    assert!(!stepscope_lib::tree::process_alive(999_999));
    for folder in [&dead, &own] {
        std::fs::create_dir_all(folder.join("lib")).unwrap();
        std::fs::write(folder.join("lib").join("half"), "x").unwrap();
    }

    pyenv::ensure(&bundled, &data).await.unwrap();

    assert!(
        !dead.exists(),
        "the folder of a dead process is still there"
    );
    assert!(own.exists(), "the folder of a live process was removed");
}

#[tokio::test]
async fn a_failed_venv_is_the_coded_error_env_failed_with_the_step() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let python = pyenv::bundled_python(&dir.path().join("bundle"));
    std::fs::create_dir_all(python.parent().unwrap()).unwrap();
    let script = "#!/bin/sh\nif [ \"$2\" = -c ]; then echo 3.13.0; exit 0; fi\n\
                  echo 'venv exploded' >&2\nexit 1\n";
    std::fs::write(&python, script).unwrap();
    std::fs::set_permissions(&python, std::fs::Permissions::from_mode(0o755)).unwrap();

    let error = pyenv::ensure(&python, &data).await.unwrap_err();

    let error: serde_json::Value = serde_json::from_str(&error)
        .unwrap_or_else(|_| panic!("the error is not coded JSON: {error}"));
    assert_eq!(error["code"], "env_failed");
    assert_eq!(error["params"]["step"], "venv");
    let detail = error["params"]["detail"].as_str().unwrap();
    assert!(detail.contains("venv exploded"), "detail: {detail}");
}

fn env_failed_step(error: &str) -> String {
    let error: serde_json::Value = serde_json::from_str(error)
        .unwrap_or_else(|_| panic!("the error is not coded JSON: {error}"));
    assert_eq!(error["code"], "env_failed");
    assert!(error["params"]["detail"].is_string());
    error["params"]["step"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn a_bundled_python_that_cannot_start_is_env_failed_with_the_step_probe() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("no-such-python");
    let (_keep, stop) = tokio::sync::watch::channel(false);

    let error = pyenv::ensure_until(&missing, &dir.path().join("data"), stop)
        .await
        .unwrap_err();

    assert_eq!(env_failed_step(&error), "probe");
}

#[tokio::test]
async fn a_data_folder_that_cannot_be_made_is_env_failed_with_the_step_data() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a-file");
    std::fs::write(&file, "").unwrap();
    let (_keep, stop) = tokio::sync::watch::channel(false);

    // A path under a regular file: the folder cannot be created, whatever the permissions.
    let error = pyenv::ensure_until(
        &pyenv::bundled_python(&common::resources()),
        &file.join("data"),
        stop,
    )
    .await
    .unwrap_err();

    assert_eq!(env_failed_step(&error), "data");
}

#[test]
fn use_env_in_a_data_folder_that_cannot_be_made_is_env_failed_with_the_step_data() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a-file");
    std::fs::write(&file, "").unwrap();

    let error = pyenv::use_env(&file.join("data"), false).unwrap_err();

    assert_eq!(env_failed_step(&error), "data");
}
