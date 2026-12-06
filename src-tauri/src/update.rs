//! The update check (F43): asks the manifest of the latest release whether a newer version exists.
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Updater, UpdaterExt};

use crate::trace::Res;

/// A newer version found in the manifest. `installable` is false for deb and rpm installs, which
/// the app does not replace itself (the dialog shows the release page instead).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
    /// The manifest's `pub_date`, RFC 3339.
    pub date: Option<String>,
    pub installable: bool,
}

/// The update the check at start found, kept for `get_update_status`.
#[derive(Default)]
pub struct Status(Mutex<Option<UpdateInfo>>);

impl Status {
    pub fn get(&self) -> Option<UpdateInfo> {
        self.0.lock().unwrap().clone()
    }

    pub fn set(&self, info: Option<UpdateInfo>) {
        *self.0.lock().unwrap() = info;
    }
}

/// Only an installed (release) build connects: dev runs and the E2E build never do (N3).
pub fn should_check_at_start(debug_build: bool) -> bool {
    !debug_build
}

/// The check at start (Q11): the result goes to `Status`; a failure is only logged, never shown.
pub async fn check_at_start<R: Runtime>(app: &AppHandle<R>, status: &Status) {
    let found = match app.updater() {
        Ok(updater) => find_update(&updater).await,
        Err(e) => Err(e.to_string()),
    };
    match found {
        Ok(info) => status.set(info),
        Err(e) => eprintln!("update check failed: {e}"),
    }
}

fn installable() -> bool {
    use tauri::utils::config::BundleType;
    use tauri::utils::platform::bundle_type;
    !matches!(bundle_type(), Some(BundleType::Deb | BundleType::Rpm))
}

/// The update `updater` finds in its manifest: `None` when the manifest has nothing newer than the
/// running version or the server answers 204.
pub async fn find_update(updater: &Updater) -> Res<Option<UpdateInfo>> {
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|update| UpdateInfo {
        version: update.version,
        notes: update.body,
        date: update.raw_json["pub_date"].as_str().map(str::to_owned),
        installable: installable(),
    }))
}

/// Downloads the update `updater` finds, checks its signature against the public key and only then
/// replaces the executable path the updater was built with (on Linux, the AppImage).
pub async fn install_update(updater: &Updater) -> Res<()> {
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("there is no update to install")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())
}
