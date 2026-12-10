//! The settings and session files: a save merges into the file on disk, so two windows never undo each other.
use std::path::Path;
use std::sync::{Arc, Barrier};
use std::thread;
use std::{fs, io};

use serde_json::{json, Value};
use stepscope_lib::kv::{read, update_merging, Record};

/// `update_merging` with nothing to merge.
fn update(dir: &Path, name: &str, set: Record, remove: &[String]) -> io::Result<()> {
    update_merging(dir, name, set, remove, &Record::new())
}

fn record(value: Value) -> Record {
    value.as_object().unwrap().clone()
}

fn on_disk(dir: &std::path::Path) -> Value {
    serde_json::from_str(&fs::read_to_string(dir.join("settings.json")).unwrap()).unwrap()
}

#[test]
fn a_save_of_one_field_keeps_what_another_window_saved_since_the_load() {
    let dir = tempfile::tempdir().unwrap();
    // B loads before A saves
    let loaded_by_b = read(dir.path(), "settings").unwrap();
    assert!(loaded_by_b.is_empty());
    // A saves the theme and the arguments
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark", "args": {"/p/a.py": "1 2"}})),
        &[],
    )
    .unwrap();
    // B saves only its interpreter
    update(
        dir.path(),
        "settings",
        record(json!({"interpreter": "/usr/bin/python3"})),
        &[],
    )
    .unwrap();
    assert_eq!(
        read(dir.path(), "settings").unwrap(),
        record(
            json!({"theme": "dark", "args": {"/p/a.py": "1 2"}, "interpreter": "/usr/bin/python3"})
        )
    );
}

#[test]
fn an_args_patch_for_one_file_keeps_the_other_files_saved_since_the_load() {
    let dir = tempfile::tempdir().unwrap();
    // B loads before A saves
    assert!(read(dir.path(), "settings").unwrap().is_empty());
    // A saves the arguments of two files
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark", "args": {"/p/a.py": "1", "/p/b.py": "2"}})),
        &[],
    )
    .unwrap();
    // B changes the line of one file, and another one is emptied
    update_merging(
        dir.path(),
        "settings",
        record(json!({"editorFontSize": 16})),
        &[],
        &record(json!({"args": {"/p/c.py": "3", "/p/b.py": null}})),
    )
    .unwrap();
    assert_eq!(
        read(dir.path(), "settings").unwrap(),
        record(
            json!({"theme": "dark", "editorFontSize": 16, "args": {"/p/a.py": "1", "/p/c.py": "3"}})
        )
    );
}

#[test]
fn a_merge_into_a_field_that_is_missing_or_not_an_object_starts_it_anew() {
    let dir = tempfile::tempdir().unwrap();
    update_merging(
        dir.path(),
        "settings",
        Record::new(),
        &[],
        &record(json!({"args": {"/p/a.py": "1"}})),
    )
    .unwrap();
    assert_eq!(on_disk(dir.path()), json!({"args": {"/p/a.py": "1"}}));
    update(dir.path(), "settings", record(json!({"args": "junk"})), &[]).unwrap();
    update_merging(
        dir.path(),
        "settings",
        Record::new(),
        &[],
        &record(json!({"args": {"/p/b.py": "2"}})),
    )
    .unwrap();
    assert_eq!(on_disk(dir.path()), json!({"args": {"/p/b.py": "2"}}));
}

#[test]
fn a_merge_that_is_not_an_object_of_entries_is_refused_and_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark"})),
        &[],
    )
    .unwrap();
    let error = update_merging(
        dir.path(),
        "settings",
        record(json!({"theme": "light"})),
        &[],
        &record(json!({"args": "x"})),
    )
    .unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
    assert_eq!(on_disk(dir.path()), json!({"theme": "dark"}));
}

#[test]
fn a_read_never_writes_the_file() {
    let dir = tempfile::tempdir().unwrap();
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark"})),
        &[],
    )
    .unwrap();
    let before = fs::read(dir.path().join("settings.json")).unwrap();
    read(dir.path(), "settings").unwrap();
    assert_eq!(fs::read(dir.path().join("settings.json")).unwrap(), before);
}

/// What used to put a window's stale copy back when it quit was the store plugin: it saves every store
/// that was loaded, on `RunEvent::Exit`, even with `autoSave` off. So nothing may register it again.
#[test]
fn no_store_plugin_is_part_of_the_app() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let text = |path: &str| fs::read_to_string(root.join(path)).unwrap();
    for (path, needle) in [
        ("Cargo.toml", "tauri-plugin-store"),
        ("src/lib.rs", "tauri_plugin_store"),
        ("capabilities/default.json", "store:"),
        ("../package.json", "plugin-store"),
    ] {
        assert!(!text(path).contains(needle), "{path} mentions {needle}");
    }
}

#[test]
fn a_read_creates_no_file() {
    let dir = tempfile::tempdir().unwrap();
    assert!(read(dir.path(), "session").unwrap().is_empty());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn simultaneous_saves_of_different_fields_are_all_kept() {
    let dir = tempfile::tempdir().unwrap();
    let writers = 16;
    let start = Arc::new(Barrier::new(writers));
    let handles: Vec<_> = (0..writers)
        .map(|i| {
            let (path, start) = (dir.path().to_path_buf(), start.clone());
            thread::spawn(move || {
                start.wait();
                for round in 0..10 {
                    let key = format!("field{i}");
                    update(&path, "settings", record(json!({ key: round })), &[]).unwrap();
                }
            })
        })
        .collect();
    for handle in handles {
        handle.join().unwrap();
    }
    let got = read(dir.path(), "settings").unwrap();
    assert_eq!(got.len(), writers, "{got:?}");
    assert!(got.values().all(|v| v == &json!(9)), "{got:?}");
}

#[test]
fn remove_deletes_only_the_named_fields() {
    let dir = tempfile::tempdir().unwrap();
    update(
        dir.path(),
        "session",
        record(json!({"session": 1, "other": 2})),
        &[],
    )
    .unwrap();
    update(
        dir.path(),
        "session",
        Record::new(),
        &["session".to_string()],
    )
    .unwrap();
    assert_eq!(
        read(dir.path(), "session").unwrap(),
        record(json!({"other": 2}))
    );
}

#[test]
fn a_file_that_is_not_an_object_reads_as_empty_and_a_save_replaces_it() {
    let dir = tempfile::tempdir().unwrap();
    for text in ["{oops", "[1, 2]", ""] {
        fs::write(dir.path().join("settings.json"), text).unwrap();
        assert!(read(dir.path(), "settings").unwrap().is_empty(), "{text}");
    }
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark"})),
        &[],
    )
    .unwrap();
    assert_eq!(on_disk(dir.path()), json!({"theme": "dark"}));
}

#[test]
fn a_name_that_is_not_a_plain_word_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["", "../settings", "a/b", "Settings", "x.json"] {
        assert!(read(dir.path(), name).is_err(), "{name}");
        assert!(
            update(dir.path(), name, Record::new(), &[]).is_err(),
            "{name}"
        );
    }
}

#[test]
fn a_save_in_a_folder_that_does_not_exist_yet_creates_it() {
    let dir = tempfile::tempdir().unwrap();
    let nested = dir.path().join("data").join("app");
    update(&nested, "settings", record(json!({"theme": "dark"})), &[]).unwrap();
    assert_eq!(
        read(&nested, "settings").unwrap(),
        record(json!({"theme": "dark"}))
    );
}

#[test]
fn a_failed_save_is_an_error_and_keeps_the_old_file() {
    let dir = tempfile::tempdir().unwrap();
    update(
        dir.path(),
        "settings",
        record(json!({"theme": "dark"})),
        &[],
    )
    .unwrap();
    // a folder where the file should be: no permissions involved, so it fails as root too
    fs::remove_file(dir.path().join("settings.json")).unwrap();
    fs::create_dir(dir.path().join("settings.json")).unwrap();
    assert!(update(
        dir.path(),
        "settings",
        record(json!({"theme": "light"})),
        &[]
    )
    .is_err());
    assert!(dir.path().join("settings.json").is_dir());
}
