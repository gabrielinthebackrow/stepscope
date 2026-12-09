//! The update check (F43): asks the manifest of the latest release whether a newer version exists.
use std::ffi::OsString;
use std::ops::Deref;
use std::path::{Path, PathBuf};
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

/// The coded rejection of an error of the updater plugin. The plugin's text drops the cause of a
/// stalled request ("error decoding response body"), so the source chain is walked: a timeout of
/// reqwest or of the I/O layer is `update_failed` with `reason: "timeout"`, which the dialog
/// translates; any other error keeps the plugin's text.
fn plugin_failed(error: tauri_plugin_updater::Error) -> String {
    let mut cause: Option<&(dyn std::error::Error + 'static)> = Some(&error);
    while let Some(err) = cause {
        let reqwest_timeout = matches!(
            err.downcast_ref::<tauri_plugin_updater::Error>(),
            Some(tauri_plugin_updater::Error::Reqwest(e)) if e.is_timeout()
        );
        let io_timeout = err
            .downcast_ref::<std::io::Error>()
            .is_some_and(|e| e.kind() == std::io::ErrorKind::TimedOut);
        if reqwest_timeout || io_timeout {
            return coded(
                "update_failed",
                serde_json::json!({"detail": "the connection timed out", "reason": "timeout"}),
                "the update failed: the connection timed out",
            );
        }
        cause = err.source();
    }
    update_failed(&error.to_string())
}

/// Installs the update `updater` finds, unless `bundle` (the bundle type of this install) is a
/// deb or rpm (`update_not_installable`: the plugin would ask for root), another update is being
/// installed, a pip installation is going on or a run is active (one thing at a time): that
/// rejects with `install_running` or `run_active` before anything is downloaded. Until it returns,
/// `Runner::busy` reports the update, so a run or an installation cannot begin.
/// `others` are the pids of the other windows of this app (`other_instances_now`; none unless on
/// Windows): with any, it rejects with `update_other_instances` before anything is downloaded, since
/// the installer would close them and lose their unsaved text.
/// The package is downloaded, checked against the public key and only then replaces the executable
/// path the updater was built with (on Linux, the AppImage); a failure rejects with `update_failed`.
/// Only the version the user confirmed (`status`, the check at start) is downloaded: when the
/// manifest has moved on to another one, nothing is downloaded, `status` takes the new offer and
/// the call returns it (`Some`) for a new confirmation. `None` is an installed update.
/// The manifest request ends after `deadlines.manifest`; the download is held to the connect and
/// idle deadlines `updater` was built with (`with_deadlines`). A stall rejects with `update_failed`.
/// After an installed update (`None`) it calls `finish_install` with `restart`, still holding the
/// update, so nothing starts between the install and the restart.
pub async fn install_update(
    runner: &Runner,
    updater: &Updater,
    bundle: Option<BundleType>,
    status: &Status,
    deadlines: Deadlines,
    others: &[u32],
    restart: impl FnOnce(),
) -> Res<Option<UpdateInfo>> {
    if !installable(bundle) {
        return Err(coded(
            "update_not_installable",
            serde_json::json!({}),
            "this install cannot update itself: download the new version from the release page",
        ));
    }
    if !others.is_empty() {
        return Err(coded(
            "update_other_instances",
            serde_json::json!({}),
            "close the other Stepscope windows first",
        ));
    }
    let updating = runner.begin_update().map_err(|busy| match busy {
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
        .map_err(plugin_failed)?
        .ok_or_else(|| update_failed("there is no update to install"))?;
    if update.version != confirmed.version {
        let new_offer = offer(update);
        status.set(Some(new_offer.clone()));
        return Ok(Some(new_offer));
    }
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(plugin_failed)?;
    // Still held: a run or an installation that begins now would be ended by the shutdown.
    finish_install(runner, restart).await;
    drop(updating);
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

/// The pids, other than `own_pid`, of the processes that run the same executable as `own_pid`.
/// `processes` is every process with the path of its executable. The NSIS installer of the
/// updater runs in passive mode and force-closes each process of the installed executable, so an
/// update is refused while another window is open (Q33).
//NOTE: paths differ in ASCII case only on Windows; a non-ASCII case difference would be missed.
pub fn other_instances(processes: &[(u32, PathBuf)], own_pid: u32) -> Vec<u32> {
    let Some((_, exe)) = processes.iter().find(|(pid, _)| *pid == own_pid) else {
        return vec![];
    };
    processes
        .iter()
        .filter(|(pid, path)| {
            *pid != own_pid && path.as_os_str().eq_ignore_ascii_case(exe.as_os_str())
        })
        .map(|(pid, _)| *pid)
        .collect()
}

/// The other windows of this app that are open now. Only Windows replaces the executable by an
/// installer that closes the others; on Linux and macOS the other process keeps its old copy.
//NOTE: a process of another user, or one that denies the query, is not listed.
pub fn other_instances_now() -> Vec<u32> {
    #[cfg(windows)]
    {
        other_instances(&windows::processes(), std::process::id())
    }
    #[cfg(not(windows))]
    {
        vec![]
    }
}

#[cfg(windows)]
pub mod windows {
    use std::ffi::OsString;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStringExt;
    use std::path::PathBuf;

    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::EnumProcesses;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    /// Every process whose executable path can be read, with its pid.
    pub fn processes() -> Vec<(u32, PathBuf)> {
        let mut pids = vec![0u32; 1024];
        loop {
            let size = (pids.len() * size_of::<u32>()) as u32;
            let mut bytes = 0u32;
            // SAFETY: the buffer holds `size` bytes and `bytes` is a valid out parameter.
            if unsafe { EnumProcesses(pids.as_mut_ptr(), size, &mut bytes) } == 0 {
                return vec![];
            }
            if bytes < size {
                pids.truncate(bytes as usize / size_of::<u32>());
                break;
            }
            // The list may have been cut: ask again with room for more.
            pids.resize(pids.len() * 2, 0);
        }
        pids.into_iter()
            .filter_map(|pid| image_path(pid).map(|path| (pid, path)))
            .collect()
    }

    fn image_path(pid: u32) -> Option<PathBuf> {
        // SAFETY: the handle is checked, used for one call and closed; the buffer length is passed in `len`.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let mut buffer = vec![0u16; 32768];
            let mut len = buffer.len() as u32;
            let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut len);
            CloseHandle(process);
            (ok != 0).then(|| PathBuf::from(OsString::from_wide(&buffer[..len as usize])))
        }
    }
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
