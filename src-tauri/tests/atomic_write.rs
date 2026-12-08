//! Saves replace the file whole or not at all (review sol3 point 2).
use std::fs;
use std::io::{self, Write};
use std::path::Path;

use stepscope_lib::atomic_write::{
    save_failed, write_atomic, write_atomic_with, write_atomic_with_create,
    write_atomic_with_rename,
};

const ORIGINAL: &str = "print('original')\n";

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

fn saved(dir: &Path) -> std::path::PathBuf {
    let path = dir.join("main.py");
    fs::write(&path, ORIGINAL).unwrap();
    path
}

#[test]
fn a_write_that_fails_after_some_bytes_leaves_the_original_and_no_temporary() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    let err = write_atomic_with(&path, |file| {
        file.write_all(b"print('half of the new")?;
        Err(io::Error::other("disk full"))
    })
    .unwrap_err();
    assert!(err.to_string().contains("disk full"), "{err}");
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn a_successful_write_replaces_the_text_and_leaves_no_temporary() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    write_atomic(&path, "x = 'è'\n").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "x = 'è'\n");
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn a_new_file_is_created() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("new.py");
    write_atomic(&path, "y = 1\n").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()), ["new.py"]);
}

#[test]
fn a_missing_folder_is_an_error_and_creates_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("gone").join("main.py");
    assert!(write_atomic(&path, "y = 1\n").is_err());
    assert!(names(dir.path()).is_empty());
}

#[test]
fn a_folder_in_place_of_the_file_is_an_error_and_stays_whole() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("main.py");
    fs::create_dir(&path).unwrap();
    fs::write(path.join("inner"), "keep").unwrap();
    assert!(write_atomic(&path, "y = 1\n").is_err());
    assert_eq!(names(dir.path()), ["main.py"]);
    assert_eq!(fs::read_to_string(path.join("inner")).unwrap(), "keep");
}

#[test]
fn a_relative_path_is_refused() {
    assert!(write_atomic(Path::new("main.py"), "y = 1\n").is_err());
    assert!(write_atomic(Path::new("/"), "y = 1\n").is_err());
}

#[cfg(unix)]
#[test]
fn the_mode_of_the_file_is_kept() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    write_atomic(&path, "y = 1\n").unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o755
    );
}

#[cfg(unix)]
#[test]
fn a_symlink_is_written_through_and_stays_a_link() {
    let dir = tempfile::tempdir().unwrap();
    let real = saved(dir.path());
    let link = dir.path().join("link.py");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    write_atomic(&link, "y = 1\n").unwrap();
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(fs::read_to_string(&real).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()), ["link.py", "main.py"]);
}

fn denied(_: &Path) -> io::Result<fs::File> {
    Err(io::Error::from(io::ErrorKind::PermissionDenied))
}

// These do not depend on the permissions of the folder, so they run as root too.
#[test]
fn when_no_temporary_file_can_be_made_the_file_is_written_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    write_atomic_with_create(&path, denied, |file| file.write_all(b"y = 1\n")).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn an_in_place_write_that_fails_halfway_puts_the_old_bytes_back() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    let err = write_atomic_with_create(&path, denied, |file| {
        file.write_all(b"print('half of the new")?;
        Err(io::Error::other("disk full"))
    })
    .unwrap_err();
    assert!(err.to_string().contains("disk full"), "{err}");
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn a_new_file_is_not_written_in_place_when_no_temporary_file_can_be_made() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("new.py");
    let err =
        write_atomic_with_create(&path, denied, |file| file.write_all(b"y = 1\n")).unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    assert!(names(dir.path()).is_empty());
}

#[test]
fn another_temporary_file_error_is_not_a_reason_to_write_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    let err = write_atomic_with_create(&path, |_| Err(io::Error::other("no inodes")), |_| Ok(()))
        .unwrap_err();
    assert!(err.to_string().contains("no inodes"), "{err}");
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
}

#[test]
fn a_rename_denied_over_a_writable_file_writes_in_place_and_leaves_no_temporary() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    write_atomic_with_rename(
        &path,
        |_, _| Err(io::ErrorKind::PermissionDenied.into()),
        |file| file.write_all(b"y = 1\n"),
    )
    .unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn a_permission_error_while_filling_is_not_a_reason_to_write_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    let err = write_atomic_with(&path, |file| {
        file.write_all(b"print('half of the new")?;
        Err(io::ErrorKind::PermissionDenied.into())
    })
    .unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn another_rename_error_is_not_a_reason_to_write_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    let err = write_atomic_with_rename(
        &path,
        |_, _| Err(io::Error::other("cross-device")),
        |file| file.write_all(b"y = 1\n"),
    )
    .unwrap_err();
    assert!(err.to_string().contains("cross-device"), "{err}");
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[test]
fn a_rename_denied_for_a_new_file_is_an_error_and_leaves_no_temporary() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("new.py");
    let err = write_atomic_with_rename(
        &path,
        |_, _| Err(io::ErrorKind::PermissionDenied.into()),
        |file| file.write_all(b"y = 1\n"),
    )
    .unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    assert!(names(dir.path()).is_empty());
}

#[cfg(unix)]
mod unix_access {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn is_root() -> bool {
        // SAFETY: geteuid has no preconditions and cannot fail.
        unsafe { libc::geteuid() == 0 }
    }

    fn chmod(path: &Path, mode: u32) {
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    }

    /// The folder is made read-only; it is made writable again so that the tempdir can be removed.
    struct ReadOnlyFolder<'a>(&'a Path);

    impl<'a> ReadOnlyFolder<'a> {
        fn new(dir: &'a Path) -> Self {
            chmod(dir, 0o555);
            Self(dir)
        }
    }

    impl Drop for ReadOnlyFolder<'_> {
        fn drop(&mut self) {
            chmod(self.0, 0o755);
        }
    }

    #[test]
    fn a_writable_file_in_a_read_only_folder_is_saved_in_place() {
        if is_root() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let path = saved(dir.path());
        chmod(&path, 0o644);
        let _guard = ReadOnlyFolder::new(dir.path());
        write_atomic(&path, "y = 1\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
        assert_eq!(names(dir.path()), ["main.py"]);
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o644
        );
    }

    #[test]
    fn an_in_place_write_that_fails_halfway_restores_the_old_content() {
        if is_root() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let path = saved(dir.path());
        let _guard = ReadOnlyFolder::new(dir.path());
        let err = write_atomic_with(&path, |file| {
            file.write_all(b"print('half of the new")?;
            Err(io::Error::other("disk full"))
        })
        .unwrap_err();
        assert!(err.to_string().contains("disk full"), "{err}");
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert_eq!(names(dir.path()), ["main.py"]);
    }

    #[test]
    fn a_file_we_cannot_write_in_a_writable_folder_is_refused_and_unchanged() {
        if is_root() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let path = saved(dir.path());
        chmod(&path, 0o444);
        let err = write_atomic(&path, "y = 1\n").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert_eq!(names(dir.path()), ["main.py"]);
    }

    /// A child started while another test holds a file open for writing inherits that descriptor
    /// until it execs, and then running that file fails with ETXTBSY: tests that start programs
    /// take this lock around the file they write and the start.
    static SPAWN: std::sync::Mutex<()> = std::sync::Mutex::new(());

    const AS_NOBODY: &str = "STEPSCOPE_SAVE_AS_NOBODY";

    // A real sticky folder: the file belongs to root and anyone can write it, so the rename of
    // another user fails with EPERM. Needs root, to make the file and to become uid 65534: the
    // test runs itself again, and that second process drops to uid 65534 and saves.
    #[test]
    fn another_users_writable_file_in_a_sticky_folder_is_saved_in_place() {
        if let Some(path) = std::env::var_os(AS_NOBODY) {
            // SAFETY: setgroups gets length 0 and a null list, and the others take plain ids. The C library
            // applies the change to every thread of the process (this one and the test harness thread), and
            // this process runs only this test and starts no thread of its own.
            let dropped = unsafe {
                libc::setgroups(0, std::ptr::null()) == 0
                    && libc::setgid(65534) == 0
                    && libc::setuid(65534) == 0
            };
            assert!(dropped, "cannot become uid 65534");
            write_atomic(Path::new(&path), "y = 1\n").unwrap();
            return;
        }
        if !is_root() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        chmod(dir.path(), 0o1777);
        let path = saved(dir.path());
        chmod(&path, 0o666);
        let spawning = SPAWN.lock().unwrap_or_else(|e| e.into_inner());
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "unix_access::another_users_writable_file_in_a_sticky_folder_is_saved_in_place",
            ])
            .env(AS_NOBODY, &path)
            .output()
            .unwrap();
        drop(spawning);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success() && stdout.contains("1 passed"),
            "the save as uid 65534 failed: {stdout}{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
        assert_eq!(names(dir.path()), ["main.py"]);
    }

    /// Kills the child on drop so that the tempdir can be removed.
    #[cfg(target_os = "linux")]
    struct Running(std::process::Child);

    #[cfg(target_os = "linux")]
    impl Drop for Running {
        fn drop(&mut self) {
            drop(self.0.kill());
            drop(self.0.wait());
        }
    }

    // The mode bits say writable, and even root cannot open a running program for writing
    // (ETXTBSY); a rename would silently replace it. So this fails before the fix as root too.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_file_that_cannot_be_opened_for_writing_is_refused_whatever_its_mode_bits() {
        let spawning = SPAWN.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        // Named `sleep`: a multicall coreutils binary picks its program from its own name.
        let path = dir.path().join("sleep");
        fs::copy("/bin/sleep", &path).unwrap();
        chmod(&path, 0o755);
        let mut child = Running(std::process::Command::new(&path).arg("60").spawn().unwrap());
        drop(spawning);
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "the program is not running"
        );
        let result = write_atomic(&path, "y = 1\n");
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "the program stopped during the save"
        );
        assert!(result.is_err());
        assert!(
            fs::metadata(&path).unwrap().len() > 100,
            "the program was replaced"
        );
        assert_eq!(names(dir.path()), ["sleep"]);
    }

    #[test]
    fn a_new_file_in_a_read_only_folder_is_refused() {
        if is_root() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let _guard = ReadOnlyFolder::new(dir.path());
        let err = write_atomic(&dir.path().join("new.py"), "y = 1\n").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
        assert!(names(dir.path()).is_empty());
    }
}

#[test]
fn a_file_name_of_250_characters_is_saved() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(format!("{}.py", "a".repeat(247)));
    fs::write(&path, ORIGINAL).unwrap();
    write_atomic(&path, "y = 1\n").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()).len(), 1);
}

#[test]
fn a_failed_save_is_coded_with_the_path_and_the_os_reason() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("missing").join("main.py");
    let err = write_atomic(&path, "y = 1\n").unwrap_err();
    let coded: serde_json::Value = serde_json::from_str(&save_failed(&path, &err)).unwrap();
    assert_eq!(coded["code"], "save_failed");
    assert_eq!(coded["params"]["path"], path.to_str().unwrap());
    assert_eq!(coded["params"]["detail"], err.to_string());
    assert_eq!(
        coded["message"],
        format!("cannot write {}: {err}", path.display())
    );
}
