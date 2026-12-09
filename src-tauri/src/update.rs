//! The update check (F43): asks the manifest of the latest release whether a newer version exists.
use std::ffi::OsString;
use std::ops::Deref;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Update, Updater, UpdaterBuilder, UpdaterExt};
use tokio::sync::watch;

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

#[derive(Clone, Copy, PartialEq)]
enum Check {
    Running,
    Done,
}

/// The update the check at start found, kept for `get_update_status`.
pub struct Status {
    info: Mutex<Option<UpdateInfo>>,
    check: watch::Sender<Check>,
}

impl Default for Status {
    /// No check runs (debug builds).
    fn default() -> Self {
        Self::new(false)
    }
}

impl Status {
    /// `check_runs`: the check of this launch is about to run, so `wait` holds until `finish`.
    pub fn new(check_runs: bool) -> Self {
        let check = if check_runs {
            Check::Running
        } else {
            Check::Done
        };
        Self {
            info: Mutex::new(None),
            check: watch::Sender::new(check),
        }
    }

    pub fn get(&self) -> Option<UpdateInfo> {
        self.info.lock().unwrap().clone()
    }

    pub fn set(&self, info: Option<UpdateInfo>) {
        *self.info.lock().unwrap() = info;
    }

    /// The check ended with `info` (`None` for no update, a failure or a timeout).
    pub fn finish(&self, info: Option<UpdateInfo>) {
        self.set(info);
        self.check.send_replace(Check::Done);
    }

    /// The update of this launch: waits for the check when it is still running (the manifest
    /// deadline bounds it), so a window that asks early does not take "not yet" for "none".
    pub async fn wait(&self) -> Option<UpdateInfo> {
        let mut check = self.check.subscribe();
        // The sender is `self.check`: the channel cannot close while we wait.
        let _ = check.wait_for(|check| *check == Check::Done).await;
        self.get()
    }
}

/// Only an installed (release) build connects: dev runs and the E2E build never do (N3).
pub fn should_check_at_start(debug_build: bool) -> bool {
    !debug_build
}

/// The check at start (Q11): the result goes to `Status`; a failure is only logged, never shown.
pub async fn check_at_start<R: Runtime>(app: &AppHandle<R>, status: &Status) {
    match with_deadlines(app.updater_builder(), DEADLINES).build() {
        Ok(updater) => check(&updater, DEADLINES.manifest, status).await,
        Err(e) => {
            eprintln!("update check failed: {e}");
            status.finish(None);
        }
    }
}

/// Asks the manifest of `updater` for at most `manifest`, and ends the check of `status` with the
/// update found, or with none when the manifest fails or does not answer in time.
pub async fn check(updater: &Updater, manifest: Duration, status: &Status) {
    let found = tokio::time::timeout(manifest, find_update(updater))
        .await
        .unwrap_or_else(|_| Err("the update server did not answer in time".into()));
    match found {
        Ok(info) => status.finish(info),
        Err(e) => {
            eprintln!("update check failed: {e}");
            status.finish(None);
        }
    }
}

/// How long the update requests may wait. No total limit on the download: a slow download that
/// keeps receiving bytes must finish.
#[derive(Debug, Clone, Copy)]
pub struct Deadlines {
    /// Opening the connection.
    pub connect: Duration,
    /// No byte received (while waiting for the answer or for the next part of the package).
    pub idle: Duration,
    /// The whole manifest request of `install_update`.
    pub manifest: Duration,
}

/// What the app uses.
pub const DEADLINES: Deadlines = Deadlines {
    connect: Duration::from_secs(15),
    idle: Duration::from_secs(30),
    manifest: Duration::from_secs(30),
};

/// Gives the requests of the updater the connect and idle deadlines of `deadlines`. Not the
/// builder's `timeout`: the updater applies it to the whole download too.
pub fn with_deadlines(builder: UpdaterBuilder, deadlines: Deadlines) -> UpdaterBuilder {
    builder.configure_client(move |client| {
        client
            .connect_timeout(deadlines.connect)
            .read_timeout(deadlines.idle)
    })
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
/// The manifest request ends after `deadlines.manifest`; the download is held to the connect and
/// idle deadlines `updater` was built with (`with_deadlines`). A stall rejects with `update_failed`.
pub async fn install_update(
    runner: &Runner,
    updater: &Updater,
    bundle: Option<BundleType>,
    status: &Status,
    deadlines: Deadlines,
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
    let update = tokio::time::timeout(deadlines.manifest, updater.check())
        .await
        .map_err(|_| update_failed("the update server did not answer in time"))?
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

/// The command that starts the new AppImage after an update when the app runs extracted, `None`
/// when the plain restart of the app is right. The runtime strips `--appimage-extract-and-run`
/// before it starts the app, so the restart of Tauri (the AppImage with the app's arguments) would
/// make the new copy mount through FUSE, which that machine lacks. `appimage` and `appdir` are the
/// `APPIMAGE` and `APPDIR` the runtime sets; `APPDIR` is `<tmp>/appimage_extracted_<md5>` when
/// extracted and `<tmp>/.mount_<name>XXXXXX` when mounted. `APPIMAGE_EXTRACT_AND_RUN` is read by
/// the type-2 runtime and by the older AppImageKit one.
pub fn extracted_relaunch(
    appimage: Option<OsString>,
    appdir: Option<OsString>,
    args: impl IntoIterator<Item = OsString>,
) -> Option<Command> {
    let extracted = Path::new(&appdir?)
        .file_name()?
        .as_encoded_bytes()
        .starts_with(b"appimage_extracted_");
    if !extracted {
        return None;
    }
    let mut command = Command::new(appimage?);
    command.args(args).env("APPIMAGE_EXTRACT_AND_RUN", "1");
    Some(command)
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
