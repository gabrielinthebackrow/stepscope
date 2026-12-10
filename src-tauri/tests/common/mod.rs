//! Shared helpers: a runner that uses the real tracer and the bundled Python.
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

use stepscope_lib::packages::PipEvent;
use stepscope_lib::pyenv;
use stepscope_lib::runner::{Run, RunConfig, RunEvent, Runner};
use stepscope_lib::trace;
use tempfile::TempDir;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

const WAIT: Duration = Duration::from_secs(60);

pub fn resources() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources")
}

pub fn python() -> PathBuf {
    let python = pyenv::bundled_python(&resources());
    assert!(
        python.exists(),
        "run `node scripts/fetch-python.mjs` first: {}",
        python.display()
    );
    python
}

/// All the output chunks of a run, joined.
pub fn output_text(run: &Run) -> String {
    let n = run.readable();
    let page = trace::get_output(&run.db, n, n, 0, 10_000).unwrap();
    let page = serde_json::to_value(page).unwrap();
    page["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["text"].as_str().unwrap())
        .collect()
}

/// Makes the working directory of the test process a "launch folder" with a `pip.py` that writes
/// the marker `pip-ran` in its own working directory and fakes a successful pip. Restores the
/// working directory when dropped. The directory is global to the process, so the folder holds
/// `PROCESS_STATE` until it is dropped.
pub struct LaunchFolder {
    dir: TempDir,
    previous: PathBuf,
    _state: tokio::sync::MutexGuard<'static, ()>,
}

/// Taken by every test that changes the working directory or the environment of the test
/// process, so two of them never overlap. The other tests of a binary still run beside them:
/// a test that sets such state belongs in a test binary of its own.
pub static PROCESS_STATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

impl LaunchFolder {
    pub async fn new() -> Self {
        let state = PROCESS_STATE.lock().await;
        let dir = tempfile::tempdir().unwrap();
        let fake = "open('pip-ran', 'w').write('x')\nprint('[{\"name\": \"fake-pip\", \"version\": \"0\"}]')\n";
        std::fs::write(dir.path().join("pip.py"), fake).unwrap();
        let previous = std::env::current_dir().unwrap();
        std::env::set_current_dir(dir.path()).unwrap();
        LaunchFolder {
            dir,
            previous,
            _state: state,
        }
    }

    /// True when the `pip.py` of the folder was run.
    pub fn pip_ran(&self) -> bool {
        self.dir.path().join("pip-ran").exists()
    }
}

impl Drop for LaunchFolder {
    fn drop(&mut self) {
        let _ = std::env::set_current_dir(&self.previous);
    }
}

pub struct Harness {
    pub runner: Runner,
    pub dir: TempDir,
}

pub struct Events {
    rx: UnboundedReceiver<RunEvent>,
    pub seen: Vec<RunEvent>,
}

impl Events {
    /// Reads events up to and including the first one that matches.
    pub async fn until(&mut self, pred: impl Fn(&RunEvent) -> bool) -> RunEvent {
        loop {
            let event = tokio::time::timeout(WAIT, self.rx.recv())
                .await
                .unwrap_or_else(|_| panic!("timeout, events so far: {:?}", self.seen))
                .unwrap_or_else(|| panic!("event stream closed, events so far: {:?}", self.seen));
            self.seen.push(event.clone());
            if pred(&event) {
                return event;
            }
        }
    }

    pub async fn done(&mut self) -> RunEvent {
        self.until(|e| matches!(e, RunEvent::Done { .. })).await
    }

    /// Collects whatever arrives during `ms` milliseconds.
    pub async fn settle(&mut self, ms: u64) {
        let end = tokio::time::Instant::now() + Duration::from_millis(ms);
        while let Ok(Some(event)) = tokio::time::timeout_at(end, self.rx.recv()).await {
            self.seen.push(event);
        }
    }

    pub fn done_count(&self) -> usize {
        self.seen
            .iter()
            .filter(|e| matches!(e, RunEvent::Done { .. }))
            .count()
    }
}

pub fn status_of(event: &RunEvent) -> &str {
    match event {
        RunEvent::Done { status, .. } => status,
        other => panic!("not a done event: {other:?}"),
    }
}

pub fn steps_of(event: &RunEvent) -> u64 {
    match event {
        RunEvent::Done { steps, .. } => *steps,
        other => panic!("not a done event: {other:?}"),
    }
}

impl Harness {
    pub fn new() -> Self {
        Self::with_tracer(resources().join("tracer").join("run.py"))
    }

    pub fn with_tracer(tracer: PathBuf) -> Self {
        Self::build(tempfile::tempdir().unwrap(), tracer)
    }

    /// A harness whose tracer is a fake script (see `fake_tracer`), kept in its folder.
    pub fn fake(body: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let tracer = fake_tracer(dir.path(), body);
        Self::build(dir, tracer)
    }

    fn build(dir: TempDir, tracer: PathBuf) -> Self {
        // Before any test of the binary sets a `PIP_*` variable (they build their harness first).
        static CLEAN_PIP_ENV: Once = Once::new();
        CLEAN_PIP_ENV.call_once(clear_inherited_pip_settings);
        std::fs::create_dir(dir.path().join("proj")).unwrap();
        let runner = Runner::new(
            dir.path().join("runs"),
            tracer,
            pyenv::bundled_python(&resources()),
            dir.path().to_path_buf(),
        );
        Harness { runner, dir }
    }

    pub fn root(&self) -> PathBuf {
        self.dir.path().join("proj")
    }

    /// Writes `main.py` and returns a config that runs it with the bundled Python.
    pub fn config(&self, source: &str) -> RunConfig {
        let entry = self.root().join("main.py");
        std::fs::write(&entry, source).unwrap();
        RunConfig {
            interpreter: python().to_string_lossy().into_owned(),
            entry: entry.to_string_lossy().into_owned(),
            root: self.root().to_string_lossy().into_owned(),
            single_file: false,
            args: vec![],
            limit: 0,
            preview: 100,
            primitives: "inline".into(),
            show_stdlib: false,
            exclude: vec![],
            entry_sha256: None,
        }
    }

    pub async fn start(&self, cfg: RunConfig) -> (u64, Events) {
        let (tx, rx) = unbounded_channel();
        let id = self
            .runner
            .start(cfg, move |e| drop(tx.send(e)))
            .await
            .unwrap();
        (id, Events { rx, seen: vec![] })
    }

    pub async fn run_source(&self, source: &str) -> (u64, Events) {
        self.start(self.config(source)).await
    }

    /// Runs a program to its end and returns the run with the readable steps.
    pub async fn finished(&self, source: &str) -> (Arc<Run>, Events) {
        let (id, mut events) = self.run_source(source).await;
        events.done().await;
        (self.runner.get(id).unwrap(), events)
    }
}

/// Preamble of a fake tracer: `send(**msg)` writes a control message, `make_db(n)` creates a
/// trace of `n` committed steps (one transaction) and returns the open writer connection.
const FAKE_PREAMBLE: &str = r#"
import json, os, sqlite3, sys, time, zlib
sys.path.insert(0, TRACER_DIR)
from stepscope_tracer.store import SCHEMA
DB = sys.argv[sys.argv.index('--db') + 1]
def send(**m):
    print(json.dumps(m), flush=True)
def hello():
    send(t='hello', version=1, python='3')
def make_db(n):
    c = sqlite3.connect(DB)
    c.execute('PRAGMA journal_mode=WAL')
    c.executescript(SCHEMA)
    c.execute("INSERT INTO files VALUES (0, 'a.py', 'x = 1')")
    for i in range(n):
        data = b'{"frames": [], "heap": {}}' if i % 200 == 0 else b'{}'
        c.execute('INSERT INTO steps VALUES (?,1,0,1,1,1,?,?)',
                  (i, int(i % 200 == 0), zlib.compress(data)))
    c.commit()
    return c
def ready():
    open('ready', 'w').write('x')
"#;

/// Writes a fake tracer script: the preamble followed by `body`.
pub fn fake_tracer(dir: &std::path::Path, body: &str) -> PathBuf {
    let tracer_dir = resources().join("tracer");
    let script = format!(
        "TRACER_DIR = {:?}\n{FAKE_PREAMBLE}\n{body}",
        tracer_dir.to_string_lossy()
    );
    let path = dir.join("fake.py");
    std::fs::write(&path, script).unwrap();
    path
}

/// Removes every `PIP_*` setting that the test process inherited (`PIP_QUIET`, `PIP_FIND_LINKS`,
/// `PIP_USER`, ...): pip reads them in the processes that the app starts, which would change what
/// the tests see.
fn clear_inherited_pip_settings() {
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("PIP_") {
            std::env::remove_var(name);
        }
    }
}

const BUILD_WHEEL: &str = r#"
import sys, zipfile
files = {
    'stepscope_probe.py': 'VALUE = 42\n',
    'stepscope_probe-1.0.dist-info/METADATA': 'Metadata-Version: 2.1\nName: stepscope-probe\nVersion: 1.0\n',
    'stepscope_probe-1.0.dist-info/WHEEL': 'Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
}
record = ''.join(f'{name},,\n' for name in files) + 'stepscope_probe-1.0.dist-info/RECORD,,\n'
files['stepscope_probe-1.0.dist-info/RECORD'] = record
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    for name, text in files.items():
        z.writestr(name, text)
"#;

/// A folder with `stepscope_probe-1.0-py3-none-any.whl`, and the pip variables that make pip use only it.
pub fn offline_index(dir: &Path) -> Vec<(String, String)> {
    let links = dir.join("links");
    std::fs::create_dir(&links).unwrap();
    let built = Command::new(python())
        .args(["-c", BUILD_WHEEL])
        .arg(links.join("stepscope_probe-1.0-py3-none-any.whl"))
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .status()
        .unwrap();
    assert!(built.success());
    let var = |k: &str, v: &Path| (k.to_string(), v.to_string_lossy().into_owned());
    vec![
        ("PIP_NO_INDEX".into(), "1".into()),
        var("PIP_FIND_LINKS", &links),
        var("PIP_CACHE_DIR", &dir.join("pip-cache")),
    ]
}

pub fn lines_into(lines: &Arc<Mutex<Vec<String>>>) -> impl Fn(PipEvent) + Send + Sync + 'static {
    let lines = lines.clone();
    move |PipEvent::Line { text }| lines.lock().unwrap().push(text)
}

/// Writes an executable `#!/bin/sh` script. A child `sh` writes the file: if this process wrote
/// it, another test thread that forks meanwhile would hold the file open for writing until its
/// exec (a rename does not help: it is the same file), and running the script then fails with
/// "Text file busy".
#[cfg(unix)]
pub fn write_executable(path: &Path, body: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let made = Command::new("sh")
        .args([
            "-c",
            r#"printf '#!/bin/sh\n%s\n' "$1" > "$2" && chmod 755 "$2""#,
            "sh",
        ])
        .arg(body)
        .arg(path)
        .status()
        .unwrap();
    assert!(made.success());
}
