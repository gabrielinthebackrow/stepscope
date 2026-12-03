//! Tracer process lifecycle (TDD 4.1, 4.6, 5.1, 5.3, docs/ipc.md). One run is active per app
//! process. The tracer talks JSON lines on stdout (control channel) and stdin, stderr is raw
//! output. The trace lives in `<runs_dir>/<app pid>/<run id>.sqlite`.
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout, Command};

use crate::pyenv;
use crate::trace::Res;
use crate::tree::{process_alive, Tree};

/// Version the tracer reports in `hello` (tracer/stepscope_tracer/__init__.py).
const PROTOCOL_VERSION: u64 = 1;

#[derive(Deserialize, Debug)]
pub struct RunConfig {
    /// Absolute path of a Python executable, for example `Runner::app_python`.
    pub interpreter: String,
    pub entry: String,
    pub root: String,
    pub single_file: bool,
    pub args: Vec<String>,
    pub limit: u64,
    pub preview: u64,
    /// `inline` or `heap`.
    pub primitives: String,
    pub show_stdlib: bool,
    pub exclude: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum RunEvent {
    Progress {
        steps: u64,
    },
    InputRequest {
        prompt: String,
    },
    LimitReached {
        steps: u64,
    },
    Done {
        status: String,
        steps: u64,
        // `line`, `col` can be an explicit null, so they stay JSON values.
        #[serde(skip_serializing_if = "Option::is_none")]
        line: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        col: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        exit_code: Option<Value>,
    },
    RawOutput {
        text: String,
    },
    Error {
        message: String,
    },
}

impl RunEvent {
    fn done(status: &str, steps: u64) -> Self {
        RunEvent::Done {
            status: status.into(),
            steps,
            line: None,
            col: None,
            message: None,
            exit_code: None,
        }
    }
}

#[derive(PartialEq, Clone, Copy)]
enum Waiting {
    Nothing,
    Input,
    /// Paused at the step count.
    Limit(u64),
}

struct State {
    /// Steps `idx < readable` can be read.
    readable: u64,
    waiting: Waiting,
    done: bool,
}

pub struct Run {
    pub db: PathBuf,
    /// `None` when the spawn failed.
    tree: Option<Tree>,
    stdin: tokio::sync::Mutex<Option<ChildStdin>>,
    state: Mutex<State>,
    emit: Box<dyn Fn(RunEvent) + Send + Sync>,
}

impl Run {
    pub fn readable(&self) -> u64 {
        self.state.lock().unwrap().readable
    }

    /// Runs a blocking trace query on the readable steps.
    pub async fn query<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Path, u64) -> Res<T> + Send + 'static,
    ) -> Res<T> {
        let (db, n) = (self.db.clone(), self.readable());
        tokio::task::spawn_blocking(move || f(&db, n))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Kills the process and everything it started. Safe after the process has exited.
    fn kill_tree(&self) {
        if let Some(tree) = &self.tree {
            tree.kill();
        }
    }

    /// Sends `done` unless it was already sent.
    fn finish(&self, status: &str) {
        let mut st = self.state.lock().unwrap();
        if !st.done {
            st.done = true;
            st.waiting = Waiting::Nothing;
            (self.emit)(RunEvent::done(status, st.readable));
        }
    }

    /// Always kills, so it also ends a pause or a program that outlived its `done`.
    pub fn stop(&self) {
        self.kill_tree();
        self.finish("stopped");
    }

    async fn write(&self, msg: Value) -> Res<()> {
        let mut guard = self.stdin.lock().await;
        let stdin = guard.as_mut().ok_or("the tracer is not running")?;
        let line = format!("{msg}\n");
        async {
            stdin.write_all(line.as_bytes()).await?;
            stdin.flush().await
        }
        .await
        .map_err(|e| e.to_string())
    }

    /// `None` is EOF.
    pub async fn send_input(&self, value: Option<String>) -> Res<()> {
        {
            let mut st = self.state.lock().unwrap();
            if st.waiting != Waiting::Input {
                return Err("the run is not waiting for input".into());
            }
            st.waiting = Waiting::Nothing;
        }
        self.write(json!({"t": "input", "value": value})).await
    }

    /// `limit` is an absolute step count: 0 or greater than the count of the pause.
    pub async fn continue_run(&self, limit: u64) -> Res<()> {
        {
            let mut st = self.state.lock().unwrap();
            let Waiting::Limit(paused) = st.waiting else {
                return Err("the run is not paused at the step limit".into());
            };
            if limit != 0 && limit <= paused {
                return Err(format!("limit must be 0 or greater than {paused}"));
            }
            st.waiting = Waiting::Nothing;
        }
        self.write(json!({"t": "continue", "limit": limit})).await
    }

    /// Applies one tracer message. The lock is held while emitting, so events keep their order.
    fn handle(&self, msg: &Value) {
        let mut st = self.state.lock().unwrap();
        if st.done {
            return;
        }
        let steps = msg["steps"].as_u64();
        match (msg["t"].as_str(), steps) {
            (Some("hello"), _) if msg["version"].as_u64() != Some(PROTOCOL_VERSION) => {
                self.kill_tree();
                (self.emit)(RunEvent::Error {
                    message: format!(
                        "tracer protocol version {} is not supported, expected {PROTOCOL_VERSION}",
                        msg["version"]
                    ),
                });
                st.done = true;
                (self.emit)(RunEvent::done("error", 0));
            }
            (Some("progress"), Some(steps)) => {
                st.readable = steps;
                (self.emit)(RunEvent::Progress { steps });
            }
            (Some("input_request"), _) => {
                st.waiting = Waiting::Input;
                (self.emit)(RunEvent::InputRequest {
                    prompt: msg["prompt"].as_str().unwrap_or("").into(),
                });
            }
            (Some("limit_reached"), Some(steps)) => {
                st.waiting = Waiting::Limit(steps);
                (self.emit)(RunEvent::LimitReached { steps });
            }
            (Some("done"), Some(steps)) => {
                st.done = true;
                st.waiting = Waiting::Nothing;
                st.readable = steps;
                let field = |k: &str| msg.get(k).cloned();
                (self.emit)(RunEvent::Done {
                    status: msg["status"].as_str().unwrap_or("error").into(),
                    steps,
                    line: field("line"),
                    col: field("col"),
                    message: field("message"),
                    exit_code: field("exit_code"),
                });
            }
            _ => {}
        }
    }
}

async fn read_control(run: Arc<Run>, out: ChildStdout) {
    let mut lines = BufReader::new(out).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Ok(msg) = serde_json::from_str::<Value>(&line) {
            run.handle(&msg);
        }
    }
    // The channel closed: the process ended or crashed without `done`.
    run.finish("crashed");
}

/// Splits off the longest valid UTF-8 prefix, keeping a truncated trailing character.
fn take_text(pending: &mut Vec<u8>) -> String {
    let keep_from = match std::str::from_utf8(pending) {
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        _ => pending.len(),
    };
    let text = String::from_utf8_lossy(&pending[..keep_from]).into_owned();
    pending.drain(..keep_from);
    text
}

/// Never awaited by anyone: a surviving child can keep the pipe open after the run is over.
async fn read_stderr(run: Arc<Run>, mut err: ChildStderr) {
    let (mut buf, mut pending) = (vec![0u8; 8192], Vec::new());
    while let Ok(k) = err.read(&mut buf).await {
        if k == 0 {
            break;
        }
        pending.extend_from_slice(&buf[..k]);
        let text = take_text(&mut pending);
        if !text.is_empty() {
            (run.emit)(RunEvent::RawOutput { text });
        }
    }
}

fn remove_trace(db: &Path) {
    for suffix in ["", "-wal", "-shm"] {
        let mut name = db.as_os_str().to_owned();
        name.push(suffix);
        let _ = std::fs::remove_file(name);
    }
}

pub struct Runner {
    /// `<cache>/runs`.
    runs_dir: PathBuf,
    tracer: PathBuf,
    bundled_python: PathBuf,
    env_dir: PathBuf,
    /// Python of the app environment (TDD 5.2), the default interpreter.
    app_python: PathBuf,
    /// Serializes the creation of the app environment (startup task and `start`).
    env_lock: tokio::sync::Mutex<()>,
    next_id: AtomicU64,
    current: Mutex<Option<(u64, Arc<Run>)>>,
    /// Serializes `start`, so two calls cannot leave two live runs.
    start_lock: tokio::sync::Mutex<()>,
}

impl Runner {
    pub fn new(
        runs_dir: PathBuf,
        tracer: PathBuf,
        bundled_python: PathBuf,
        env_dir: PathBuf,
    ) -> Self {
        Runner {
            runs_dir,
            tracer,
            bundled_python,
            app_python: pyenv::venv_python(&env_dir),
            env_dir,
            env_lock: tokio::sync::Mutex::new(()),
            next_id: AtomicU64::new(1),
            current: Mutex::new(None),
            start_lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn get(&self, id: u64) -> Res<Arc<Run>> {
        match &*self.current.lock().unwrap() {
            Some((current, run)) if *current == id => Ok(run.clone()),
            _ => Err("unknown run".into()),
        }
    }

    pub fn app_python(&self) -> &Path {
        &self.app_python
    }

    /// Creates the app environment unless it exists. Run at startup, so the first `start`
    /// does not wait for it.
    pub async fn ensure_env(&self) -> Res<()> {
        let _guard = self.env_lock.lock().await;
        pyenv::ensure(&self.bundled_python, &self.env_dir).await?;
        Ok(())
    }

    /// Closing the tab (TDD 5.3): kills the run (even after its `done`) and deletes its trace.
    pub fn close(&self, id: u64) -> Res<()> {
        self.get(id)?;
        self.discard_current();
        Ok(())
    }

    /// Kills the current run (even after its `done`) and deletes its trace.
    fn discard_current(&self) {
        if let Some((_, run)) = self.current.lock().unwrap().take() {
            run.kill_tree();
            remove_trace(&run.db);
        }
    }

    /// App close: kill the run and delete the trace folder of this process.
    pub fn shutdown(&self) {
        self.discard_current();
        let _ = std::fs::remove_dir_all(self.runs_dir.join(std::process::id().to_string()));
    }

    pub async fn start(
        &self,
        cfg: RunConfig,
        emit: impl Fn(RunEvent) + Send + Sync + 'static,
    ) -> Res<u64> {
        let _serial = self.start_lock.lock().await;
        for (name, path) in [("entry", &cfg.entry), ("root", &cfg.root)] {
            if !Path::new(path).is_absolute() {
                return Err(format!("{name} must be an absolute path"));
            }
        }
        if !Path::new(&cfg.entry).is_file() {
            return Err(format!("entry file not found: {}", cfg.entry));
        }
        if cfg.primitives != "inline" && cfg.primitives != "heap" {
            return Err("primitives must be \"inline\" or \"heap\"".into());
        }
        if !Path::new(&cfg.interpreter).is_absolute() {
            return Err("interpreter must be an absolute path".into());
        }

        self.discard_current();
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let dir = self.runs_dir.join(std::process::id().to_string());
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let db = dir.join(format!("{id}.sqlite"));

        let mut child = match self.spawn(&cfg, &db).await {
            Ok(child) => child,
            Err(message) => {
                let run = Arc::new(Run {
                    db,
                    tree: None,
                    stdin: tokio::sync::Mutex::new(None),
                    state: Mutex::new(State {
                        readable: 0,
                        waiting: Waiting::Nothing,
                        done: false,
                    }),
                    emit: Box::new(emit),
                });
                (run.emit)(RunEvent::Error { message });
                run.finish("error");
                *self.current.lock().unwrap() = Some((id, run));
                return Ok(id);
            }
        };
        let run = Arc::new(Run {
            db,
            tree: Tree::new(&child),
            stdin: tokio::sync::Mutex::new(child.stdin.take()),
            state: Mutex::new(State {
                readable: 0,
                waiting: Waiting::Nothing,
                done: false,
            }),
            emit: Box::new(emit),
        });
        tokio::spawn(read_control(
            run.clone(),
            child.stdout.take().expect("piped stdout"),
        ));
        tokio::spawn(read_stderr(
            run.clone(),
            child.stderr.take().expect("piped stderr"),
        ));
        // Reaps the process; nothing waits for it.
        tokio::spawn(async move { child.wait().await });
        *self.current.lock().unwrap() = Some((id, run));
        Ok(id)
    }

    async fn spawn(&self, cfg: &RunConfig, db: &Path) -> Res<tokio::process::Child> {
        let interpreter = Path::new(&cfg.interpreter);
        if interpreter == self.app_python {
            self.ensure_env().await?;
        }
        let mut cmd = Command::new(interpreter);
        pyenv::clean_python_env(&mut cmd);
        cmd.args(["-X", "utf8", "-u"])
            .arg(&self.tracer)
            .arg("--db")
            .arg(db)
            .args(["--root", &cfg.root, "--entry", &cfg.entry])
            .args([
                "--limit",
                &cfg.limit.to_string(),
                "--preview",
                &cfg.preview.to_string(),
            ])
            .args(["--primitives", &cfg.primitives]);
        if cfg.show_stdlib {
            cmd.arg("--show-stdlib");
        }
        if cfg.single_file {
            cmd.arg("--single-file");
        }
        for dir in &cfg.exclude {
            cmd.args(["--exclude", dir]);
        }
        cmd.arg("--").args(&cfg.args);
        // The tracer lives in the (possibly read-only) resource folder: no .pyc written there.
        cmd.env("PYTHONDONTWRITEBYTECODE", "1");
        cmd.current_dir(&cfg.root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // A group of its own, so the kill reaches every subprocess of the program.
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        cmd.spawn()
            .map_err(|e| format!("cannot start {}: {e}", interpreter.display()))
    }
}

/// Startup cleanup (TDD 5.3): deletes `runs/<pid>` folders of processes that are gone.
/// NOTE: a dead app whose pid was reused by another process keeps its folder until that one ends.
pub fn cleanup_stale(runs_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(runs_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|s| s.parse::<u32>().ok())
        else {
            continue;
        };
        if pid != std::process::id() && !process_alive(pid) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}
