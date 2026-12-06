//! The update check against a local manifest server, signed with the test-only key of
//! `tests/fixtures/updater` (never the release key).
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread::JoinHandle;

use serde_json::json;
use stepscope_lib::update::find_update;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::Url;
use tauri_plugin_updater::UpdaterExt;

const PUBKEY: &str = include_str!("fixtures/updater/test-only.key.pub");
const SIGNATURE: &str = include_str!("fixtures/updater/payload.bin.sig");
/// The version `tauri::test` gives the mock app.
const CURRENT: &str = "0.1.0";

/// Answers one request to `/latest.json` with `status` and `body`, then ends.
fn serve(status: &str, body: String) -> (Url, JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/latest.json", listener.local_addr().unwrap());
    let status = status.to_string();
    let thread = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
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

/// A mock app with the updater plugin, whose updater reads `endpoint`.
async fn check(endpoint: Url) -> Result<Option<stepscope_lib::update::UpdateInfo>, String> {
    let mut context = mock_context(noop_assets());
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey": PUBKEY.trim(), "dangerousInsecureTransportProtocol": true}),
    );
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let updater = app
        .handle()
        .updater_builder()
        .target("linux-x86_64")
        .endpoints(vec![endpoint])
        .unwrap()
        .pubkey(PUBKEY.trim())
        .build()
        .unwrap();
    find_update(&updater).await
}

#[tokio::test]
async fn finds_a_newer_version_in_the_manifest() {
    let (url, server) = serve("200 OK", manifest("1.0.1"));
    let info = check(url).await.unwrap().expect("an update");
    let request = server.join().unwrap();
    assert!(request.starts_with("GET /latest.json"), "{request}");
    assert_eq!(info.version, "1.0.1");
    assert_eq!(info.notes.as_deref(), Some("Faster timeline"));
    assert_eq!(info.date.as_deref(), Some("2026-12-01T10:00:00Z"));
}

#[tokio::test]
async fn a_204_reply_means_no_update() {
    let (url, server) = serve("204 No Content", String::new());
    assert!(check(url).await.unwrap().is_none());
    server.join().unwrap();
}

#[tokio::test]
async fn the_current_version_is_not_an_update() {
    let (url, server) = serve("200 OK", manifest(CURRENT));
    assert!(check(url).await.unwrap().is_none());
    server.join().unwrap();
}

#[tokio::test]
async fn an_unreachable_server_is_an_error() {
    let url = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}/latest.json", listener.local_addr().unwrap())
    };
    assert!(check(url.parse().unwrap()).await.is_err());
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
