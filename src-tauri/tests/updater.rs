//! The update check against a local manifest server, signed with the test-only key of
//! `tests/fixtures/updater` (never the release key).
use std::ffi::OsStr;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::json;
use stepscope_lib::tree::process_alive;
use stepscope_lib::update::{
    before_exit_hook, check, extracted_relaunch, find_update, finish_install, install_update,
    other_instances, should_check_at_start, with_deadlines, Deadlines, Status, UpdateInfo,
};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::utils::config::BundleType;
use tauri::Url;
use tauri_plugin_updater::{Updater, UpdaterBuilder, UpdaterExt};

mod common;
use common::Harness;

const PUBKEY: &str = include_str!("fixtures/updater/test-only.key.pub");
#[cfg(target_os = "linux")]
const PACKAGE: &[u8] = include_bytes!("fixtures/updater/Stepscope-test.AppImage");
const SIGNATURE: &str = include_str!("fixtures/updater/Stepscope-test.AppImage.sig");
/// The version `tauri::test` gives the mock app.
const CURRENT: &str = "0.1.0";

/// How long a test server waits for the client and the updater waits for the server: a call that
/// is never answered fails the test instead of hanging it.
const LIMIT: Duration = Duration::from_secs(5);

/// The next connection to `listener`; panics (so `join` of the server thread fails the test)
/// when none comes within `LIMIT`.
fn accept(listener: &TcpListener) -> TcpStream {
    listener.set_nonblocking(true).unwrap();
    let end = Instant::now() + LIMIT;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(LIMIT)).unwrap();
                return stream;
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < end => {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => panic!("no connection within {LIMIT:?}: {e}"),
        }
    }
}

/// Answers one request to `/latest.json` with `status` and `body`, then ends.
fn serve(status: &str, body: String) -> (Url, JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/latest.json", listener.local_addr().unwrap());
    let status = status.to_string();
    let thread = std::thread::spawn(move || {
        let mut stream = accept(&listener);
        let mut request = [0u8; 4096];
        let n = stream.read(&mut request).unwrap();
        let reply = format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(reply.as_bytes()).unwrap();
        String::from_utf8_lossy(&request[..n]).into_owned()
    });
    (url.parse().unwrap(), thread)
}

fn manifest(version: &str) -> String {
    let platform =
        json!({"url": "http://127.0.0.1:1/Stepscope.AppImage", "signature": SIGNATURE.trim()});
    json!({
        "version": version,
        "notes": "Faster timeline",
        "pub_date": "2026-12-01T10:00:00Z",
        "platforms": {"linux-x86_64": platform, "linux-x86_64-appimage": platform},
    })
    .to_string()
}

/// An updater reading `endpoint` and installing over `executable`, in a mock app with the plugin;
/// `tune` sets what a test needs on the builder.
fn build_updater(
    endpoint: Url,
    executable: &Path,
    tune: impl FnOnce(UpdaterBuilder) -> UpdaterBuilder,
) -> Updater {
    let mut context = mock_context(noop_assets());
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey": PUBKEY.trim(), "dangerousInsecureTransportProtocol": true}),
    );
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let builder = app
        .handle()
        .updater_builder()
        .target("linux-x86_64")
        .endpoints(vec![endpoint])
        .unwrap()
        .pubkey(PUBKEY.trim())
        .executable_path(executable);
    tune(builder).build().unwrap()
}

/// As the app builds it, but with a total limit so a request nobody answers fails the test.
fn updater(endpoint: Url, executable: &Path) -> Updater {
    build_updater(endpoint, executable, |builder| builder.timeout(LIMIT))
}

/// As the app builds it: no total limit, only the deadlines `deadlines` (short, injected).
fn updater_with(endpoint: Url, executable: &Path, deadlines: Deadlines) -> Updater {
    build_updater(endpoint, executable, |builder| {
        with_deadlines(builder, deadlines)
    })
}

async fn find(endpoint: Url) -> Result<Option<UpdateInfo>, String> {
    find_update(&updater(endpoint, Path::new("unused"))).await
}

#[tokio::test]
async fn finds_a_newer_version_in_the_manifest() {
    let (url, server) = serve("200 OK", manifest("1.0.1"));
    let info = find(url).await.unwrap().expect("an update");
    let request = server.join().unwrap();
    assert!(request.starts_with("GET /latest.json"), "{request}");
    assert_eq!(info.version, "1.0.1");
    assert_eq!(info.notes.as_deref(), Some("Faster timeline"));
    assert_eq!(info.date.as_deref(), Some("2026-12-01T10:00:00Z"));
}

#[tokio::test]
async fn a_204_reply_means_no_update() {
    let (url, server) = serve("204 No Content", String::new());
    assert!(find(url).await.unwrap().is_none());
    server.join().unwrap();
}

#[tokio::test]
async fn the_current_version_is_not_an_update() {
    let (url, server) = serve("200 OK", manifest(CURRENT));
    assert!(find(url).await.unwrap().is_none());
    server.join().unwrap();
}

#[tokio::test]
async fn an_unreachable_server_is_an_error() {
    // A port that is bound but not listening refuses connections, and no other process can take
    // it while the socket is held.
    let socket = tokio::net::TcpSocket::new_v4().unwrap();
    socket.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let url = format!("http://{}/latest.json", socket.local_addr().unwrap());
    assert!(find(url.parse().unwrap()).await.is_err());
    drop(socket);
}

/// The `plugins.updater` section of tauri.conf.json is required: without it the plugin gets a null
/// config and the app does not start.
#[test]
fn the_shipped_config_initializes_the_plugin() {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), conf["plugins"]["updater"].clone());
    mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
}

/// Serves `/latest.json` (version 1.0.1, the package signed with the test-only key) and
/// `/Stepscope.AppImage` (the bytes `served`), then ends.
#[cfg(target_os = "linux")]
fn serve_package(served: Vec<u8>) -> (Url, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let thread = std::thread::spawn(move || {
        for _ in 0..2 {
            let mut stream = accept(&listener);
            let mut request = [0u8; 4096];
            let n = stream.read(&mut request).unwrap();
            let body = if request[..n].starts_with(b"GET /latest.json") {
                let platform = json!({
                    "url": format!("http://{address}/Stepscope.AppImage"),
                    "signature": SIGNATURE.trim(),
                });
                json!({
                    "version": "1.0.1",
                    "platforms": {"linux-x86_64": platform, "linux-x86_64-appimage": platform},
                })
                .to_string()
                .into_bytes()
            } else {
                served.clone()
            };
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(&body).unwrap();
        }
    });
    (
        format!("http://{address}/latest.json").parse().unwrap(),
        thread,
    )
}

/// Deadlines that never fire in a test that is not about them (`LIMIT` bounds those tests).
const SLOW: Deadlines = Deadlines {
    connect: LIMIT,
    idle: LIMIT,
    manifest: LIMIT,
};

/// The status after a check at start that found version 1.0.1 (what the test servers offer).
fn offered() -> Status {
    let status = Status::default();
    status.set(Some(UpdateInfo {
        version: "1.0.1".into(),
        notes: None,
        date: None,
        installable: true,
    }));
    status
}

/// Serves `/latest.json` twice: version 1.0.1 (the check at start), then 1.0.2 (the feed moved).
/// Gives back the request lines and the listener, so a test sees whether a package was requested.
fn serve_moving_feed() -> (Url, JoinHandle<(Vec<String>, TcpListener)>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let thread = std::thread::spawn(move || {
        let mut requests = vec![];
        for version in ["1.0.1", "1.0.2"] {
            let mut stream = accept(&listener);
            let mut request = [0u8; 4096];
            let n = stream.read(&mut request).unwrap();
            requests.push(String::from_utf8_lossy(&request[..n]).into_owned());
            let platform = json!({
                "url": format!("http://{address}/{version}.AppImage"),
                "signature": SIGNATURE.trim(),
            });
            let body = json!({
                "version": version,
                "notes": format!("Notes of {version}"),
                "platforms": {"linux-x86_64": platform, "linux-x86_64-appimage": platform},
            })
            .to_string();
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(body.as_bytes()).unwrap();
        }
        (requests, listener)
    });
    (
        format!("http://{address}/latest.json").parse().unwrap(),
        thread,
    )
}

/// The `code` and `params` of a coded rejection (`{"code":..,"params":{..},"message":..}`).
fn coded(error: &str) -> (String, serde_json::Value) {
    let error: serde_json::Value = serde_json::from_str(error).expect(error);
    assert!(error["message"].is_string(), "{error}");
    (
        error["code"].as_str().unwrap().into(),
        error["params"].clone(),
    )
}

/// The environment the AppImage runtime gives the app: `APPIMAGE` is the AppImage file, `APPDIR`
/// its mount point (`<tmp>/.mount_<name>XXXXXX`) or, run with `--appimage-extract-and-run` or
/// `APPIMAGE_EXTRACT_AND_RUN`, the extraction folder (`<tmp>/appimage_extracted_<md5>`), as in
/// the type-2 runtime source.
fn relaunch(appimage: Option<&str>, appdir: Option<&str>) -> Option<std::process::Command> {
    let args = ["--flag", "file.py"].map(std::ffi::OsString::from);
    extracted_relaunch(appimage.map(Into::into), appdir.map(Into::into), args)
}

#[test]
fn an_extracted_appimage_is_relaunched_in_extraction_mode_with_the_same_arguments() {
    let command = relaunch(
        Some("/home/u/Stepscope.AppImage"),
        Some("/tmp/appimage_extracted_0123456789abcdef0123456789abcdef"),
    )
    .expect("a relaunch command");
    assert_eq!(command.get_program(), "/home/u/Stepscope.AppImage");
    assert!(command.get_args().eq(["--flag", "file.py"]));
    let switch = command
        .get_envs()
        .find(|(name, _)| *name == "APPIMAGE_EXTRACT_AND_RUN");
    assert_eq!(
        switch,
        Some((
            OsStr::new("APPIMAGE_EXTRACT_AND_RUN"),
            Some(OsStr::new("1"))
        ))
    );
}

#[test]
fn a_mounted_appimage_and_a_plain_run_get_no_extraction_relaunch() {
    // Mounted: the plain restart of the app is right (it must not ask for extraction).
    let mounted = relaunch(
        Some("/home/u/Stepscope.AppImage"),
        Some("/tmp/.mount_StepscXYZ123"),
    );
    assert!(mounted.is_none());
    // Not an AppImage at all (a dev run, or an install from a package).
    assert!(relaunch(None, None).is_none());
    assert!(relaunch(None, Some("/tmp/appimage_extracted_0123")).is_none());
    // A folder that only has the name inside its path is not an extraction folder.
    assert!(relaunch(
        Some("/a.AppImage"),
        Some("/tmp/appimage_extracted_x/.mount_Y")
    )
    .is_none());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn installs_a_signed_appimage_over_the_executable_path() {
    let h = Harness::new();
    let executable = h.dir.path().join("Stepscope.AppImage");
    std::fs::write(&executable, "old").unwrap();
    let (url, server) = serve_package(PACKAGE.to_vec());
    // Only its own process runs the executable: nothing to close first.
    let own = std::process::id();
    let others = other_instances(&[(own, executable.clone())], own);
    install_update(
        &h.runner,
        &updater(url, &executable),
        None,
        &offered(),
        SLOW,
        &others,
        || {},
    )
    .await
    .unwrap();
    server.join().unwrap();
    assert_eq!(std::fs::read(&executable).unwrap(), PACKAGE);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn refuses_a_tampered_package() {
    let h = Harness::new();
    let executable = h.dir.path().join("Stepscope.AppImage");
    std::fs::write(&executable, "old").unwrap();
    let mut tampered = PACKAGE.to_vec();
    *tampered.last_mut().unwrap() ^= 1;
    let (url, server) = serve_package(tampered);
    let error = install_update(
        &h.runner,
        &updater(url, &executable),
        None,
        &offered(),
        SLOW,
        &[],
        || {},
    )
    .await
    .unwrap_err();
    server.join().unwrap();
    let (code, params) = coded(&error);
    assert_eq!(code, "update_failed");
    assert!(
        params["detail"].as_str().unwrap().contains("signature"),
        "{params}"
    );
    assert_eq!(std::fs::read(&executable).unwrap(), b"old");
}

/// A local server that records whether anything connected.
fn silent_server() -> (Url, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}/latest.json", listener.local_addr().unwrap());
    (url.parse().unwrap(), listener)
}

#[tokio::test]
async fn install_is_refused_while_a_run_is_active_and_asks_no_server() {
    let h = Harness::new();
    let (_id, _events) = h
        .run_source("import time\nwhile True:\n    time.sleep(0.05)\n")
        .await;
    let (url, listener) = silent_server();
    let error = install_update(
        &h.runner,
        &updater(url, Path::new("unused")),
        None,
        &offered(),
        SLOW,
        &[],
        || {},
    )
    .await
    .unwrap_err();
    assert_eq!(coded(&error).0, "run_active");
    assert!(listener.accept().is_err(), "the server was asked");
    h.runner.shutdown().await;
}

#[tokio::test]
async fn install_is_refused_while_a_package_install_runs_and_asks_no_server() {
    let h = Harness::new();
    let (url, listener) = silent_server();
    let updater = updater(url, Path::new("unused"));
    let install = h.runner.pip_install("slow-one", |_| {});
    let refused = async {
        let error = install_update(&h.runner, &updater, None, &offered(), SLOW, &[], || {})
            .await
            .unwrap_err();
        h.runner.pip_cancel();
        error
    };
    let (_, error) = tokio::join!(install, refused);
    assert_eq!(coded(&error).0, "install_running");
    assert!(listener.accept().is_err(), "the server was asked");
}

/// A server that takes the connection of a check and leaves it unanswered, so an `install_update`
/// stays in flight until `release`.
async fn in_flight(listener: &TcpListener) -> TcpStream {
    let end = Instant::now() + LIMIT;
    loop {
        match listener.accept() {
            Ok((stream, _)) => return stream,
            Err(_) if Instant::now() < end => tokio::time::sleep(Duration::from_millis(10)).await,
            Err(e) => panic!("the update did not ask the server within {LIMIT:?}: {e}"),
        }
    }
}

/// Ends the check of an in-flight update with "no update".
fn release(mut stream: TcpStream) {
    stream
        .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
        .unwrap();
}

#[tokio::test]
async fn a_feed_that_moved_after_the_check_downloads_nothing_and_returns_the_new_offer() {
    let h = Harness::new();
    let executable = h.dir.path().join("Stepscope.AppImage");
    std::fs::write(&executable, "old").unwrap();
    let (url, server) = serve_moving_feed();
    let updater = updater(url, &executable);
    // The check at start saw 1.0.1: that is what the user confirmed.
    let status = Status::default();
    status.set(find_update(&updater).await.unwrap());
    assert_eq!(status.get().unwrap().version, "1.0.1");
    // A download of the 1.0.2 package would wait for ever: the server never answers it.
    let new_offer = tokio::time::timeout(
        LIMIT,
        install_update(&h.runner, &updater, None, &status, SLOW, &[], || {}),
    )
    .await
    .expect("install_update waited for a package of the version nobody confirmed")
    .unwrap()
    .expect("the new offer");
    assert_eq!(new_offer.version, "1.0.2");
    assert_eq!(new_offer.notes.as_deref(), Some("Notes of 1.0.2"));
    let (requests, listener) = server.join().unwrap();
    assert!(requests.iter().all(|r| r.starts_with("GET /latest.json")));
    assert!(listener.accept().is_err(), "a package was requested");
    // The next confirmation is for 1.0.2, and nothing was installed or left running.
    assert_eq!(status.get(), Some(new_offer));
    assert_eq!(std::fs::read(&executable).unwrap(), b"old");
    assert!(h.runner.busy().is_none());
}

/// Answers the held check of `stream` with `status` and, for a 200, the manifest of 1.0.1.
fn answer(mut stream: TcpStream, status: &str) {
    // Read the request first: closing a socket with unread data resets the connection on Windows,
    // and the client then never sees the reply.
    stream.set_nonblocking(false).unwrap();
    stream.set_read_timeout(Some(LIMIT)).unwrap();
    let mut request = [0u8; 4096];
    let _ = stream.read(&mut request).unwrap();
    let body = if status.starts_with("200") {
        manifest("1.0.1")
    } else {
        String::new()
    };
    let reply = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(reply.as_bytes()).unwrap();
}

/// Runs the check at start against a server that holds the manifest, asks `get_update_status`'s
/// wait (`Status::wait`) before `release` lets the check go, and returns what the wait gives. The
/// server must have seen one manifest request only, also after a second wait.
async fn held_check(deadline: Duration, release: impl FnOnce(TcpStream)) -> Option<UpdateInfo> {
    let (url, listener) = silent_server();
    let updater = updater_with(url, Path::new("unused"), SLOW);
    let status = Status::new(true);
    let checking = check(&updater, deadline, &status);
    let asking = async {
        let stream = in_flight(&listener).await;
        let mut wait = Box::pin(status.wait());
        let early = tokio::time::timeout(Duration::from_millis(100), &mut wait).await;
        assert!(
            early.is_err(),
            "the status was given before the check ended"
        );
        release(stream);
        tokio::time::timeout(LIMIT, wait)
            .await
            .expect("the wait never ended")
    };
    let ((), found) = tokio::join!(checking, asking);
    assert_eq!(status.wait().await, found);
    assert!(listener.accept().is_err(), "a second manifest request");
    found
}

#[tokio::test]
async fn the_status_asked_while_the_check_runs_is_the_update_it_finds() {
    let found = held_check(LIMIT, |stream| answer(stream, "200 OK")).await;
    assert_eq!(found.expect("an update").version, "1.0.1");
}

#[tokio::test]
async fn the_status_asked_while_the_check_runs_is_null_when_the_check_fails() {
    assert_eq!(
        held_check(LIMIT, |stream| answer(stream, "500 Internal Server Error")).await,
        None
    );
}

#[tokio::test]
async fn the_status_asked_while_the_check_runs_is_null_when_the_manifest_deadline_passes() {
    // The server never answers (the stream is kept open): only the deadline ends the check.
    let held = std::sync::Mutex::new(None);
    let found = held_check(Duration::from_millis(500), |stream| {
        *held.lock().unwrap() = Some(stream)
    })
    .await;
    assert_eq!(found, None);
}

#[tokio::test]
async fn without_a_check_the_status_is_null_at_once() {
    let status = Status::default();
    let wait = tokio::time::timeout(Duration::from_millis(100), status.wait());
    assert_eq!(wait.await.expect("the wait never ended"), None);
}

/// Serves `/latest.json` (version 1.0.1), then answers the request of the package with its headers
/// and one byte of the 1000 it announces, and holds the connection until the client closes it.
fn serve_stalled_package() -> (Url, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let thread = std::thread::spawn(move || {
        let mut stream = accept(&listener);
        let mut request = [0u8; 4096];
        let _ = stream.read(&mut request).unwrap();
        let platform = json!({
            "url": format!("http://{address}/Stepscope.AppImage"),
            "signature": SIGNATURE.trim(),
        });
        let body = json!({
            "version": "1.0.1",
            "platforms": {"linux-x86_64": platform, "linux-x86_64-appimage": platform},
        })
        .to_string();
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        let mut stream = accept(&listener);
        let _ = stream.read(&mut request).unwrap();
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nx")
            .unwrap();
        // Held: the read ends when the client gives up and closes the connection.
        let _ = stream.read(&mut request);
    });
    (
        format!("http://{address}/latest.json").parse().unwrap(),
        thread,
    )
}

#[tokio::test]
async fn a_download_that_stalls_fails_within_the_idle_deadline_and_keeps_the_executable() {
    let h = Harness::new();
    let executable = h.dir.path().join("Stepscope.AppImage");
    std::fs::write(&executable, "old").unwrap();
    let (url, server) = serve_stalled_package();
    let deadlines = Deadlines {
        connect: LIMIT,
        idle: Duration::from_millis(300),
        manifest: LIMIT,
    };
    let updater = updater_with(url, &executable, deadlines);
    let started = Instant::now();
    let error = tokio::time::timeout(
        LIMIT,
        install_update(&h.runner, &updater, None, &offered(), deadlines, &[], || {}),
    )
    .await
    .expect("install_update hung on a download that stalled")
    .unwrap_err();
    let waited = started.elapsed();
    // The idle deadline ended it: not before it, and not by the 5 s limit of the test server.
    assert!(
        waited >= deadlines.idle,
        "ended before the idle deadline: {waited:?}"
    );
    assert!(
        waited < deadlines.idle * 10,
        "ended long after the idle deadline: {waited:?}"
    );
    let (code, params) = coded(&error);
    assert_eq!(code, "update_failed", "{error}");
    assert_eq!(params["reason"], "timeout", "{error}");
    // The server's last read ends when the client closes the connection. Joined off the runtime:
    // a blocked current-thread runtime cannot run the task that closes the socket, and the read
    // would wait out the server's 5 s limit.
    drop(updater);
    let joining = Instant::now();
    tokio::task::spawn_blocking(move || server.join().unwrap())
        .await
        .unwrap();
    assert!(
        joining.elapsed() < LIMIT / 2,
        "the server's read outlived the client"
    );
    assert_eq!(std::fs::read(&executable).unwrap(), b"old");
    // The window is free again: another update or a run may begin.
    assert!(h.runner.busy().is_none());
}

#[tokio::test]
async fn a_manifest_that_is_never_answered_fails_within_its_own_bound() {
    let h = Harness::new();
    let (url, listener) = silent_server();
    // Short manifest bound; the idle deadline is long, so only the bound can end the wait.
    let deadlines = Deadlines {
        connect: LIMIT,
        idle: Duration::from_secs(60),
        manifest: Duration::from_millis(300),
    };
    let updater = updater_with(url, Path::new("unused"), deadlines);
    let error = tokio::time::timeout(
        LIMIT,
        install_update(&h.runner, &updater, None, &offered(), deadlines, &[], || {}),
    )
    .await
    .expect("install_update hung on a manifest nobody answers")
    .unwrap_err();
    assert_eq!(coded(&error).0, "update_failed", "{error}");
    assert!(listener.accept().is_ok(), "the server was not asked");
    assert!(h.runner.busy().is_none());
}

#[tokio::test]
async fn install_is_refused_on_a_deb_or_rpm_install_and_asks_no_server() {
    for bundle in [BundleType::Deb, BundleType::Rpm] {
        let h = Harness::new();
        let (url, listener) = silent_server();
        let error = install_update(
            &h.runner,
            &updater(url, Path::new("unused")),
            Some(bundle.clone()),
            &offered(),
            SLOW,
            &[],
            || {},
        )
        .await
        .unwrap_err();
        assert_eq!(coded(&error).0, "update_not_installable", "{bundle:?}");
        assert!(listener.accept().is_err(), "the server was asked");
    }
}

#[test]
fn only_other_processes_of_the_same_executable_are_other_instances() {
    let stepscope = |pid| {
        (
            pid,
            PathBuf::from(r"C:\Users\u\AppData\Local\Stepscope\stepscope.exe"),
        )
    };
    let other = (4, PathBuf::from(r"C:\Windows\notepad.exe"));
    let list = [stepscope(10), other.clone(), stepscope(20), stepscope(30)];
    assert_eq!(other_instances(&list, 10), [20, 30]);
    // Only its own process runs it: nothing else to close.
    assert!(other_instances(&[stepscope(10), other.clone()], 10).is_empty());
    // The own process cannot be found in the list: nothing is claimed.
    assert!(other_instances(&[stepscope(20)], 10).is_empty());
}

/// Two processes of one executable (a copy of `ping.exe`) are found as each other's other
/// instance; the real process listing of Windows, not an injected one.
#[cfg(windows)]
#[test]
fn a_second_process_of_the_same_executable_is_found_on_windows() {
    use std::process::{Command, Stdio};
    let dir = tempfile::tempdir().unwrap();
    let helper = dir.path().join("helper.exe");
    let system = std::env::var_os("SystemRoot").expect("SystemRoot");
    std::fs::copy(
        Path::new(&system).join("System32").join("PING.EXE"),
        &helper,
    )
    .unwrap();
    let start = || {
        Command::new(&helper)
            .args(["-n", "60", "127.0.0.1"])
            .stdout(Stdio::null())
            .spawn()
            .unwrap()
    };
    let (mut first, mut second) = (start(), start());
    let (first_pid, second_pid) = (first.id(), second.id());
    let found = other_instances(&stepscope_lib::update::windows::processes(), first_pid);
    for child in [&mut first, &mut second] {
        child.kill().unwrap();
        child.wait().unwrap();
    }
    assert_eq!(found, [second_pid]);
}

#[tokio::test]
async fn install_is_refused_while_another_window_runs_and_asks_no_server() {
    let h = Harness::new();
    let (url, listener) = silent_server();
    let error = install_update(
        &h.runner,
        &updater(url, Path::new("unused")),
        None,
        &offered(),
        SLOW,
        &[1234],
        || {},
    )
    .await
    .unwrap_err();
    assert_eq!(coded(&error).0, "update_other_instances");
    assert!(listener.accept().is_err(), "the server was asked");
    // Nothing is left marked: the window can try again once the others are closed.
    assert!(h.runner.busy().is_none());
}

#[tokio::test]
async fn a_second_install_is_refused_while_one_is_running() {
    let h = Harness::new();
    let (url, listener) = silent_server();
    let updater = updater(url, Path::new("unused"));
    let status = offered();
    let first = install_update(&h.runner, &updater, None, &status, SLOW, &[], || {});
    let second = async {
        let stream = in_flight(&listener).await;
        let error = install_update(&h.runner, &updater, None, &offered(), SLOW, &[], || {})
            .await
            .unwrap_err();
        release(stream);
        error
    };
    let (first, error) = tokio::join!(first, second);
    assert_eq!(coded(&error).0, "install_running");
    // The refused call asked no server, and the first one ended with its own error.
    assert_eq!(coded(&first.unwrap_err()).0, "update_failed");
    assert!(
        listener.accept().is_err(),
        "the second call asked the server"
    );
    // Once the update is over another one may begin.
    assert!(h.runner.busy().is_none());
}

#[tokio::test]
async fn packages_and_runs_are_refused_while_an_update_runs() {
    let h = Harness::new();
    let (url, listener) = silent_server();
    let updater = updater(url, Path::new("unused"));
    let status = offered();
    let update = install_update(&h.runner, &updater, None, &status, SLOW, &[], || {});
    let others = async {
        let stream = in_flight(&listener).await;
        let pip = h.runner.pip_install("some-package", |_| {}).await;
        let run = h.runner.start(h.config("print(1)\n"), |_| {}).await;
        release(stream);
        (pip, run)
    };
    let (_, (pip, run)) = tokio::join!(update, others);
    assert_eq!(coded(&pip.unwrap_err()).0, "update_running");
    assert_eq!(coded(&run.unwrap_err()).0, "update_running");
    // No run began, and both work again after the update.
    assert!(h.runner.busy().is_none());
    h.run_source("print(1)\n").await.1.done().await;
}

/// Starts a program that writes its own pid (the tracer's) to `pid` and runs until stopped.
async fn live_run(h: &Harness) -> u32 {
    let pid_file = h.dir.path().join("pid");
    let source = format!(
        "import os, time\nopen({:?}, 'w').write(str(os.getpid()))\nwhile True:\n    time.sleep(0.05)\n",
        pid_file.to_string_lossy()
    );
    let (_id, _events) = h.run_source(&source).await;
    for _ in 0..600 {
        if let Ok(text) = std::fs::read_to_string(&pid_file) {
            if !text.is_empty() {
                return text.parse().unwrap();
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the program did not start");
}

/// True when the run is over: its tracer process is gone and the folder of this app process under
/// `runs` is removed.
fn run_ended(h: &Harness, pid: u32) -> bool {
    !process_alive(pid)
        && !h
            .dir
            .path()
            .join("runs")
            .join(std::process::id().to_string())
            .exists()
}

#[tokio::test]
async fn finishing_an_install_ends_the_run_before_the_restart() {
    let h = Harness::new();
    let pid = live_run(&h).await;
    assert!(process_alive(pid));
    let restarts = AtomicUsize::new(0);
    finish_install(&h.runner, || {
        assert!(run_ended(&h, pid), "the restart came before the run ended");
        restarts.fetch_add(1, Ordering::SeqCst);
    })
    .await;
    assert_eq!(restarts.load(Ordering::SeqCst), 1);
}

/// An update is installed until the app restarts: `busy` reports it up to `restart`, and a run or
/// a package installation that the user starts then is refused with `update_running` (it would be
/// killed by the shutdown that precedes the restart).
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread")]
async fn nothing_starts_between_the_end_of_the_install_and_the_restart() {
    let h = Harness::new();
    let executable = h.dir.path().join("Stepscope.AppImage");
    std::fs::write(&executable, "old").unwrap();
    let (url, server) = serve_package(PACKAGE.to_vec());
    let restarts = AtomicUsize::new(0);
    install_update(
        &h.runner,
        &updater(url, &executable),
        None,
        &offered(),
        SLOW,
        &[],
        || {
            restarts.fetch_add(1, Ordering::SeqCst);
            assert!(matches!(
                h.runner.busy(),
                Some(stepscope_lib::runner::Busy::Update)
            ));
            let (run, pip) = tokio::task::block_in_place(|| {
                tokio::runtime::Handle::current().block_on(async {
                    (
                        h.runner.start(h.config("print(1)\n"), |_| {}).await,
                        h.runner.pip_install("some-package", |_| {}).await,
                    )
                })
            });
            assert_eq!(coded(&run.unwrap_err()).0, "update_running");
            assert_eq!(coded(&pip.unwrap_err()).0, "update_running");
        },
    )
    .await
    .unwrap();
    server.join().unwrap();
    assert_eq!(restarts.load(Ordering::SeqCst), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_before_exit_hook_ends_the_run_then_cleans_up_once() {
    let h = Harness::new();
    let pid = live_run(&h).await;
    let cleanups = Arc::new(AtomicUsize::new(0));
    let counted = cleanups.clone();
    let hook = before_exit_hook(&h.runner, || {
        // The run is over by the time the cleanup starts, not only after the hook returns.
        assert!(run_ended(&h, pid), "the cleanup came before the run ended");
        counted.fetch_add(1, Ordering::SeqCst);
    });
    hook();
    assert!(run_ended(&h, pid), "the hook did not end the run");
    assert_eq!(cleanups.load(Ordering::SeqCst), 1);
}

#[test]
fn debug_builds_never_check_at_start() {
    assert!(!should_check_at_start(true));
    assert!(should_check_at_start(false));
}
