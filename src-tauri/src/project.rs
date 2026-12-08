//! The `.py` files of a project folder, for the sidebar.
use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::interpreters::coded;

/// At most this many files are listed; more sets `truncated`.
pub const MAX_FILES: usize = 5000;

/// Folders skipped at any depth, besides every folder whose name starts with `.` (`.venv`, `.git`,
/// `.cache`, `.tox`, `.idea`, ...): the tracer's default exclusions (TDD 4.2) and `node_modules`.
const SKIPPED: [&str; 6] = [
    "venv",
    "env",
    "site-packages",
    "dist-packages",
    "__pycache__",
    "node_modules",
];

#[derive(Serialize, Debug)]
pub struct ProjectFiles {
    /// Paths relative to the root, with `/`, sorted.
    pub files: Vec<String>,
    pub truncated: bool,
}

/// The error for a root that cannot be read: `project_unreadable {path, detail}`, the OS text in `detail`.
fn unreadable(root: &Path, err: &std::io::Error) -> String {
    let (path, detail) = (root.display().to_string(), err.to_string());
    let message = format!("cannot read {path}: {detail}");
    coded(
        "project_unreadable",
        serde_json::json!({"path": path, "detail": detail}),
        &message,
    )
}

pub fn list_project_files(root: &Path) -> Result<ProjectFiles, String> {
    list_project_files_capped(root, MAX_FILES)
}

/// Folders are walked in name order, so which files a cap leaves out does not change between calls.
/// A symlink to a folder is not entered; a symlink to a file is listed only if it points inside `root`.
pub fn list_project_files_capped(root: &Path, cap: usize) -> Result<ProjectFiles, String> {
    if !root.is_absolute() {
        return Err("the path is not absolute".into());
    }
    let real_root = fs::canonicalize(root).map_err(|e| unreadable(root, &e))?;
    let mut files = vec![];
    let mut todo = vec![(real_root.clone(), String::new())];
    while let Some((dir, prefix)) = todo.pop() {
        let mut entries: Vec<_> = match fs::read_dir(&dir) {
            Ok(entries) => entries.filter_map(Result::ok).collect(),
            Err(e) if dir == real_root => return Err(unreadable(root, &e)),
            Err(_) => continue, //NOTE: a folder that cannot be read is left out
        };
        entries.sort_by_key(|e| e.file_name());
        // Pushed in reverse so that the folders come off the stack in name order.
        for entry in entries.iter().rev() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let Some(name) = entry.file_name().to_str().map(String::from) else {
                continue; //NOTE: a name that is not UTF-8 cannot be sent as a string
            };
            if kind.is_dir() && !name.starts_with('.') && !SKIPPED.contains(&name.as_str()) {
                todo.push((entry.path(), format!("{prefix}{name}/")));
            }
        }
        for entry in &entries {
            let Some(name) = entry.file_name().to_str().map(String::from) else {
                continue;
            };
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let is_file = if kind.is_symlink() {
                fs::canonicalize(entry.path())
                    .is_ok_and(|real| real.starts_with(&real_root) && real.is_file())
            } else {
                kind.is_file()
            };
            if is_file && name.ends_with(".py") {
                if files.len() == cap {
                    files.sort();
                    return Ok(ProjectFiles {
                        files,
                        truncated: true,
                    });
                }
                files.push(format!("{prefix}{name}"));
            }
        }
    }
    files.sort();
    Ok(ProjectFiles {
        files,
        truncated: false,
    })
}
