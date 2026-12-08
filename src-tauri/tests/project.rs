//! The `.py` files of a project folder, for the sidebar.
use std::fs;
use std::path::Path;

use stepscope_lib::project::{list_project_files, list_project_files_capped, MAX_FILES};
use tempfile::TempDir;

fn touch(root: &Path, relative: &str) {
    let path = root.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, "x = 1\n").unwrap();
}

fn listed(root: &Path) -> (Vec<String>, bool) {
    let found = list_project_files(root).unwrap();
    (found.files, found.truncated)
}

#[test]
fn lists_the_py_files_sorted_and_skips_what_the_tracer_skips() {
    let dir = TempDir::new().unwrap();
    let root = dir.path().join("project");
    for file in [
        "main.py",
        "pkg/mod.py",
        "pkg/sub/deep.py",
        "a.py",
        "pkg/notes.txt",
        "README.md",
        ".venv/x.py",
        "venv/x.py",
        "env/x.py",
        "pkg/site-packages/x.py",
        "pkg/__pycache__/y.py",
        ".git/hooks/x.py",
        "node_modules/x.py",
    ] {
        touch(&root, file);
    }
    assert_eq!(
        listed(&root),
        (
            ["a.py", "main.py", "pkg/mod.py", "pkg/sub/deep.py"]
                .map(String::from)
                .to_vec(),
            false
        )
    );
}

#[cfg(unix)]
#[test]
fn does_not_follow_symlinks_out_of_the_root() {
    let dir = TempDir::new().unwrap();
    let root = dir.path().join("project");
    touch(&root, "main.py");
    touch(&root, "real/inner.py");
    touch(dir.path(), "outside/secret.py");
    touch(dir.path(), "outside.py");
    std::os::unix::fs::symlink(dir.path().join("outside"), root.join("link_dir")).unwrap();
    std::os::unix::fs::symlink(dir.path().join("outside.py"), root.join("link_out.py")).unwrap();
    std::os::unix::fs::symlink(root.join("real/inner.py"), root.join("link_in.py")).unwrap();
    // A link back to the root must not loop.
    std::os::unix::fs::symlink(&root, root.join("real/loop")).unwrap();
    assert_eq!(
        listed(&root),
        (
            ["link_in.py", "main.py", "real/inner.py"]
                .map(String::from)
                .to_vec(),
            false
        )
    );
}

#[test]
fn caps_the_list_and_says_so() {
    let dir = TempDir::new().unwrap();
    for i in 0..5 {
        touch(dir.path(), &format!("f{i}.py"));
    }
    let three = list_project_files_capped(dir.path(), 3).unwrap();
    assert_eq!((three.files.len(), three.truncated), (3, true));
    let five = list_project_files_capped(dir.path(), 5).unwrap();
    assert_eq!((five.files.len(), five.truncated), (5, false));

    assert_eq!(MAX_FILES, 5000);
    let big = TempDir::new().unwrap();
    for i in 0..MAX_FILES + 1 {
        touch(big.path(), &format!("d{}/f{i}.py", i % 10));
    }
    let (files, truncated) = listed(big.path());
    assert_eq!((files.len(), truncated), (MAX_FILES, true));
    assert!(files.windows(2).all(|w| w[0] < w[1]));
}

#[test]
fn rejects_a_relative_root_and_a_root_that_is_not_a_folder() {
    assert!(list_project_files(Path::new("project")).is_err());
    let dir = TempDir::new().unwrap();
    touch(dir.path(), "main.py");
    assert!(list_project_files(&dir.path().join("main.py")).is_err());
    assert!(list_project_files(&dir.path().join("missing")).is_err());
    assert_eq!(listed(dir.path()), (vec!["main.py".to_string()], false));
}

#[test]
fn an_unreadable_root_is_coded_with_the_path_and_the_os_reason() {
    let dir = TempDir::new().unwrap();
    touch(dir.path(), "main.py");
    // A missing folder fails at the first step, a file in place of the folder at the listing.
    for root in [dir.path().join("missing"), dir.path().join("main.py")] {
        let err = list_project_files(&root).unwrap_err();
        let coded: serde_json::Value = serde_json::from_str(&err).unwrap();
        assert_eq!(coded["code"], "project_unreadable", "{err}");
        assert_eq!(coded["params"]["path"], root.to_str().unwrap());
        let detail = coded["params"]["detail"].as_str().unwrap();
        assert!(!detail.is_empty());
        assert_eq!(
            coded["message"],
            format!("cannot read {}: {detail}", root.display())
        );
    }
}

#[test]
fn skips_every_hidden_folder_and_dist_packages() {
    let dir = TempDir::new().unwrap();
    for file in [
        ".cache/a.py",
        ".tox/b.py",
        "src/.mypy_cache/e.py",
        "lib/dist-packages/d.py",
        "src/c.py",
    ] {
        touch(dir.path(), file);
    }
    assert_eq!(listed(dir.path()), (vec!["src/c.py".to_string()], false));
}

#[test]
fn hidden_files_do_not_use_up_the_cap_that_the_visible_ones_need() {
    let dir = TempDir::new().unwrap();
    for i in 0..10 {
        touch(dir.path(), &format!(".cache/h{i}.py"));
    }
    for file in ["main.py", "src/util.py"] {
        touch(dir.path(), file);
    }
    let found = list_project_files_capped(dir.path(), 3).unwrap();
    assert_eq!(
        (found.files, found.truncated),
        (["main.py", "src/util.py"].map(String::from).to_vec(), false)
    );
}
