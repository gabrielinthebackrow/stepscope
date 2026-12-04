//! Saves replace the file whole or not at all (review sol3 point 2).
use std::fs;
use std::io::{self, Write};
use std::path::Path;

use stepscope_lib::atomic_write::{write_atomic, write_atomic_with};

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
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o755);
}

#[cfg(unix)]
#[test]
fn a_read_only_file_is_not_replaced() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = saved(dir.path());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    assert!(write_atomic(&path, "y = 1\n").is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
    assert_eq!(names(dir.path()), ["main.py"]);
}

#[cfg(unix)]
#[test]
fn a_symlink_is_written_through_and_stays_a_link() {
    let dir = tempfile::tempdir().unwrap();
    let real = saved(dir.path());
    let link = dir.path().join("link.py");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    write_atomic(&link, "y = 1\n").unwrap();
    assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
    assert_eq!(fs::read_to_string(&real).unwrap(), "y = 1\n");
    assert_eq!(names(dir.path()), ["link.py", "main.py"]);
}
