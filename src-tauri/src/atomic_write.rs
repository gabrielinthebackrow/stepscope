//! Saving without ever leaving a half-written file in place of the old one: the text goes to a
//! synced temporary file in the same folder, which then replaces the file in one rename. A failure
//! at any point leaves the old file as it was. (The fs plugin truncates the destination first.)
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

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
    if !path.is_absolute() {
        return Err(invalid("the path is not absolute"));
    }
    // A symlink is written through, so that it stays a link. A path that does not exist yet is new.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let name = target
        .file_name()
        .ok_or_else(|| invalid("the path has no file name"))?
        .to_string_lossy();
    let temp: PathBuf = target.with_file_name(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    let existing = fs::metadata(&target).ok().filter(|m| m.is_file());
    // The plugin could not write a read-only file; a rename would silently replace it.
    if existing.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied));
    }

    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let written = (|| {
        if let Some(meta) = &existing {
            file.set_permissions(meta.permissions())?;
        }
        fill(&mut file)?;
        file.sync_all()
    })();
    drop(file);
    //NOTE: the folder itself is not synced: after a power loss the old file may come back, never a partial one.
    let result = written.and_then(|()| fs::rename(&temp, &target));
    if result.is_err() {
        drop(fs::remove_file(&temp));
    }
    result
}
