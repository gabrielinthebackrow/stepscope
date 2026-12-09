//! The update check (F43): asks the manifest of the latest release whether a newer version exists.
use std::ops::Deref;
use std::sync::Mutex;

use serde::Serialize;
use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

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

/// False for a deb or rpm install, which the app does not replace itself.
fn installable(bundle: Option<BundleType>) -> bool {
    !matches!(bundle, Some(BundleType::Deb | BundleType::Rpm))
}

/// The update `updater` finds in its manifest: `None` when the manifest has nothing newer than the
/// running version or the server answers 204.
pub async fn find_update(updater: &Updater) -> Res<Option<UpdateInfo>> {
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(offer))
}

fn offer(update: Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version,
        notes: update.body,
        date: update.raw_json["pub_date"].as_str().map(str::to_owned),
        installable: installable(bundle_type()),
    }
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

/// Installs the update `updater` finds, unless `bundle` (the bundle type of this install) is a
/// deb or rpm (`update_not_installable`: the plugin would ask for root), another update is being
/// installed, a pip installation is going on or a run is active (one thing at a time): that
/// rejects with `install_running` or `run_active` before anything is downloaded. While it runs,
/// `Runner::busy` reports the update, so a run or an installation cannot begin.
/// The package is downloaded, checked against the public key and only then replaces the executable
/// path the updater was built with (on Linux, the AppImage); a failure rejects with `update_failed`.
/// Only the version the user confirmed (`status`, the check at start) is downloaded: when the
/// manifest has moved on to another one, nothing is downloaded, `status` takes the new offer and
/// the call returns it (`Some`) for a new confirmation. `None` is an installed update.
pub async fn install_update(
    runner: &Runner,
    updater: &Updater,
    bundle: Option<BundleType>,
    status: &Status,
) -> Res<Option<UpdateInfo>> {
    if !installable(bundle) {
        return Err(coded(
            "update_not_installable",
            serde_json::json!({}),
            "this install cannot update itself: download the new version from the release page",
        ));
    }
    let _updating = runner.begin_update().map_err(|busy| match busy {
        Busy::Run => coded(
            "run_active",
            serde_json::json!({}),
            "a run is active: stop it before installing the update",
        ),
        Busy::Install | Busy::Update => coded(
            "install_running",
            serde_json::json!({}),
            "an installation is running: wait for it before installing the update",
        ),
    })?;
    let confirmed = status
        .get()
        .ok_or_else(|| update_failed("there is no update to install"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| update_failed(&e.to_string()))?
        .ok_or_else(|| update_failed("there is no update to install"))?;
    if update.version != confirmed.version {
        let new_offer = offer(update);
        status.set(Some(new_offer.clone()));
        return Ok(Some(new_offer));
    }
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| update_failed(&e.to_string()))?;
    Ok(None)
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
