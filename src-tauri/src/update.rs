//! The update check (F43): asks the manifest of the latest release whether a newer version exists.
use std::ops::Deref;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Updater, UpdaterExt};

use crate::runner::{Busy, Runner};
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

/// A rejection as coded text, `{"code":..,"params":{..},"message":..}`.
//NOTE: written inline here until the shared helper of EC1 lands; the format is the same.
fn coded(code: &str, params: serde_json::Value, message: &str) -> String {
    serde_json::json!({"code": code, "params": params, "message": message}).to_string()
}

/// The coded rejection of an update that failed to download, verify or install.
pub fn update_failed(detail: &str) -> String {
    coded(
        "update_failed",
        serde_json::json!({"detail": detail}),
        &format!("the update failed: {detail}"),
    )
}

/// Installs the update `updater` finds, unless a run or a pip installation is going on (one thing
/// at a time): that rejects with `run_active` or `install_running` before anything is downloaded.
/// The package is downloaded, checked against the public key and only then replaces the executable
/// path the updater was built with (on Linux, the AppImage); a failure rejects with `update_failed`.
//NOTE: a run started after the check and during the download is not prevented here;
// `finish_install` ends any run before the restart.
pub async fn install_update(runner: &Runner, updater: &Updater) -> Res<()> {
    match runner.busy() {
        Some(Busy::Run) => {
            return Err(coded(
                "run_active",
                serde_json::json!({}),
                "a run is active: stop it before installing the update",
            ))
        }
        Some(Busy::Install) => {
            return Err(coded(
                "install_running",
                serde_json::json!({}),
                "a package installation is running: wait for it before installing the update",
            ))
        }
        None => {}
    }
    let update = updater
        .check()
        .await
        .map_err(|e| update_failed(&e.to_string()))?
        .ok_or_else(|| update_failed("there is no update to install"))?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| update_failed(&e.to_string()))
}

/// After a successful install: ends the run and the app's other work (`Runner::shutdown`), then
/// calls `restart`. Production passes `app.request_restart()`, which emits the exit events.
pub async fn finish_install(runner: &Runner, restart: impl FnOnce()) {
    runner.shutdown().await;
    restart();
}

/// The updater's `on_before_exit` hook: on Windows the plugin exits the process after starting the
/// installer, so this ends the run first, then calls `cleanup` (`app.cleanup_before_exit()`). A
/// custom hook replaces the plugin's default one, which calls only `cleanup`.
pub fn before_exit_hook<'a, T>(
    runner: T,
    cleanup: impl Fn() + Send + Sync + 'a,
) -> impl Fn() + Send + Sync + 'a
where
    T: Deref<Target = Runner> + Send + Sync + 'a,
{
    move || {
        // On a thread of its own: the hook runs inside the installing task, and blocking on the
        // runtime from one of its threads panics.
        std::thread::scope(|scope| {
            scope.spawn(|| tauri::async_runtime::block_on(runner.shutdown()));
        });
        cleanup();
    }
}
