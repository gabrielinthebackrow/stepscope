//! Saving without ever leaving a half-written file in place of the old one: the text goes to a
//! synced temporary file in the same folder, which then replaces the file in one rename. A failure
//! at any point leaves the old file as it was. (The fs plugin truncates the destination first.)
//! In a folder we cannot write to, or one that refuses the rename (a sticky folder, a file of
//! another user), a file we can write is rewritten in place, with the old bytes put back if that
//! fails; a crash in the middle of that write is the one case that can lose text.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::interpreters::coded;

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

/// The error of `write_text_file_atomic` for the UI: `save_failed {path, detail}`, with the OS text
/// in `detail`.
pub fn save_failed(path: &Path, err: &io::Error) -> String {
    let (path, detail) = (path.display().to_string(), err.to_string());
    let message = format!("cannot write {path}: {detail}");
    coded(
        "save_failed",
        serde_json::json!({"path": path, "detail": detail}),
        &message,
    )
}

fn invalid(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, what)
}

pub fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    write_atomic_with(path, |file| file.write_all(text.as_bytes()))
}

/// `fill` writes the content into the temporary file; a test makes it fail halfway.
pub fn write_atomic_with(
    path: &Path,
    fill: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    write_atomic_with_create(path, create_temp, fill)
}

fn create_temp(temp: &Path) -> io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(temp)
}

/// `create` makes the temporary file; a test makes it fail with PermissionDenied, which reaches the
/// in-place fallback without a read-only folder (root writes anywhere, so a folder cannot do it).
pub fn write_atomic_with_create(
    path: &Path,
    create: impl FnOnce(&Path) -> io::Result<File>,
    fill: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    write_atomic_with_seams(path, create, |from, to| fs::rename(from, to), fill)
}

/// `rename` puts the temporary file in place; a test makes it fail with PermissionDenied, as a
/// sticky folder does for a file of another user.
pub fn write_atomic_with_rename(
    path: &Path,
    rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
    fill: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    write_atomic_with_seams(path, create_temp, rename, fill)
}

fn write_atomic_with_seams(
    path: &Path,
    create: impl FnOnce(&Path) -> io::Result<File>,
    rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
    fill: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    if !path.is_absolute() {
        return Err(invalid("the path is not absolute"));
    }
    // A symlink is written through, so that it stays a link. A path that does not exist yet is new.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if target.file_name().is_none() {
        return Err(invalid("the path has no file name"));
    }
    // A fixed prefix and a counter: the name of the file is not copied, so it cannot get too long.
    let temp: PathBuf = target.with_file_name(format!(
        ".stepscope-save.{}.{}.tmp",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    let existing = fs::metadata(&target).ok().filter(|m| m.is_file());
    // The plugin could not write a file we cannot write; a rename would silently replace it.
    // Mode bits do not tell (owner, ACLs), so the file is opened for writing, without truncating.
    if existing.is_some() {
        OpenOptions::new().write(true).open(&target)?;
    }

    let mut file = match create(&temp) {
        Ok(file) => file,
        Err(err)
            if existing.is_some()
                && matches!(
                    err.kind(),
                    io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
                ) =>
        {
            return write_in_place(&target, fill);
        }
        Err(err) => return Err(err),
    };
    let written = (|| {
        if let Some(meta) = &existing {
            file.set_permissions(meta.permissions())?;
        }
        fill(&mut file)?;
        file.sync_all()
    })();
    drop(file);
    //NOTE: the folder itself is not synced: after a power loss the old file may come back, never a partial one.
    if let Err(err) = written {
        drop(fs::remove_file(&temp));
        return Err(err);
    }
    let result = rename(&temp, &target);
    // A sticky folder (a shared /tmp) refuses the rename over a file of another user, which we
    // may still write: the text already in the temporary file is written in place instead.
    if let Err(err) = &result {
        if existing.is_some() && err.kind() == io::ErrorKind::PermissionDenied {
            if let Ok(bytes) = fs::read(&temp) {
                drop(fs::remove_file(&temp));
                return write_in_place(&target, |file| file.write_all(&bytes));
            }
        }
        drop(fs::remove_file(&temp));
    }
    result
}

/// For a folder we cannot create files in, or replace this file in: no atomic save is possible, so the old bytes are kept
/// in memory and put back when the write fails.
fn write_in_place(target: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let old = fs::read(target)?;
    let mut file = OpenOptions::new().write(true).truncate(true).open(target)?;
    let written = fill(&mut file).and_then(|()| file.sync_all());
    if let Err(err) = written {
        let restored = file
            .set_len(0)
            .and_then(|()| file.seek(SeekFrom::Start(0)))
            .and_then(|_| file.write_all(&old))
            .and_then(|()| file.sync_all());
        drop(restored); //NOTE: if the old bytes cannot be put back either, the first error is still the one reported.
        return Err(err);
    }
    Ok(())
}
