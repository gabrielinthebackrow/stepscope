//! The small JSON files of the app data folder: `settings.json` and `session.json`, each one object of
//! named fields. Two windows (two processes) share them, so nothing is kept open or cached: a read
//! reads the file, and a save merges its fields into the file as it is on disk, under an exclusive lock
//! on `<name>.json.lock`, then replaces the file whole (`atomic_write`). A window therefore only
//! changes the fields it saves, and quitting writes nothing.
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::atomic_write;

pub type Record = Map<String, Value>;

/// `name` is a plain lowercase word: it is part of a file name.
fn file(dir: &Path, name: &str) -> io::Result<PathBuf> {
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_lowercase()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{name:?} is not a file name of the app"),
        ));
    }
    Ok(dir.join(format!("{name}.json")))
}

/// The fields of `<name>.json`; none when the file is missing. A file that is not a JSON object (a
/// hand edit gone wrong) reads as empty, as the settings fall back to their defaults.
pub fn read(dir: &Path, name: &str) -> io::Result<Record> {
    match fs::read(file(dir, name)?) {
        Ok(bytes) => Ok(match serde_json::from_slice(&bytes) {
            Ok(Value::Object(record)) => record,
            _ => Record::new(),
        }),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Record::new()),
        Err(e) => Err(e),
    }
}

/// Removes the fields in `remove`, then sets the fields of `set`, in the file as it is now. The
/// other fields are kept as they are, whoever wrote them.
pub fn update(dir: &Path, name: &str, set: Record, remove: &[String]) -> io::Result<()> {
    update_merging(dir, name, set, remove, &Record::new())
}

/// `update`, then for each field of `merge` (an object of entries) sets its entries one by one into
/// the object stored under that field, as the file is now: the other entries stay, an entry that is
/// `null` is removed, and a field that is missing or not an object starts anew. This is how a window
/// saves the arguments of one file without replacing the lines another window saved for the others.
pub fn update_merging(
    dir: &Path,
    name: &str,
    set: Record,
    remove: &[String],
    merge: &Record,
) -> io::Result<()> {
    if merge.values().any(|entries| !entries.is_object()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "a merged field is an object of entries",
        ));
    }
    let target = file(dir, name)?;
    fs::create_dir_all(dir)?;
    // The lock lives as long as `lock`: the OS drops it with the file, also when the process dies.
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(format!("{name}.json.lock")))?;
    lock.lock()?;
    let mut record = read(dir, name)?;
    for key in remove {
        record.remove(key);
    }
    record.extend(set);
    for (field, entries) in merge {
        let mut stored = match record.remove(field) {
            Some(Value::Object(stored)) => stored,
            _ => Record::new(),
        };
        for (key, value) in entries.as_object().into_iter().flatten() {
            if value.is_null() {
                stored.remove(key);
            } else {
                stored.insert(key.clone(), value.clone());
            }
        }
        record.insert(field.clone(), Value::Object(stored));
    }
    let text = serde_json::to_string_pretty(&record).map_err(io::Error::other)?;
    atomic_write::write_atomic(&target, &text)
}
