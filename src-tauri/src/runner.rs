//! Tracer process lifecycle (TDD 4.1, 4.6, 5.1, 5.3, docs/ipc.md). One run is active per app
//! process. The tracer talks JSON lines on stdout (control channel) and stdin, stderr is raw
//! output. The trace lives in `<runs_dir>/<app pid>/<run id>.sqlite`.
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout, Command};
use tokio::sync::watch;
use tokio::task::AbortHandle;

use crate::packages::{self, PipEvent, PipResult, PipStatus};
use crate::trace::{self, Res, SourceLine, TimelineCache};
use crate::tree::{process_alive, Tree, TAG_VAR};
use crate::{interpreters, pyenv};

/// How long a stop or a retirement waits for the killed process to be reaped.
const EXIT_WAIT: Duration = Duration::from_secs(5);
/// How long a retirement waits for reads in flight, and then for the files to be deletable.
const CLEANUP_WAIT: Duration = Duration::from_secs(5);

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
    /// SHA-256 (hex) of the entry file as the UI verified it; see `--entry-sha256` of run.py.
    #[serde(default)]
    pub entry_sha256: Option<String>,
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

struct State {
    /// Steps `idx < readable` can be read.
    readable: u64,
    /// The run ended with `done(exception)`: only then are the exception rows of the timeline uncaught
    /// (the tracer writes the final event before the exit handlers, which can still wait or be stopped).
    /// Set under the same lock as `readable`.
    exception_done: bool,
    /// Ids of the input requests not answered yet, oldest first (`None`: the tracer sent no id).
    inputs: VecDeque<Option<u64>>,
    /// Step count of a pause at the step limit.
    limit: Option<u64>,
    /// A stop or a retirement is under way: tracer messages are ignored, and only that path
    /// reports the end of the run.
    stopping: bool,
    done: bool,
    /// The tracer could not write the trace.
    storage_error: bool,
}

pub struct Run {
    pub db: PathBuf,
    /// `None` when the run never had a process.
    tree: Option<Tree>,
    stdin: tokio::sync::Mutex<Option<ChildStdin>>,
    state: Mutex<State>,
    emit: Box<dyn Fn(RunEvent) + Send + Sync>,
    /// Becomes true when the process was reaped (or never existed).
    exited: watch::Receiver<bool>,
    /// The pipe readers: a survivor can hold the pipes open forever, so a retired run aborts them.
    readers: Mutex<Vec<AbortHandle>>,
    /// Reads in flight hold it shared. Retiring waits for them, then deletes the trace.
    reads: Arc<tokio::sync::RwLock<()>>,
    retired: AtomicBool,
    timeline: Arc<Mutex<TimelineCache>>,
}

impl Run {
    fn new(
        db: PathBuf,
        emit: Box<dyn Fn(RunEvent) + Send + Sync>,
        process: Option<(Tree, ChildStdin, watch::Receiver<bool>)>,
    ) -> Arc<Run> {
        let (tree, stdin, exited) = match process {
            Some((tree, stdin, exited)) => (Some(tree), Some(stdin), exited),
            None => (None, None, watch::channel(true).1),
        };
        Arc::new(Run {
            db,
            tree,
            stdin: tokio::sync::Mutex::new(stdin),
            state: Mutex::new(State {
                readable: 0,
                exception_done: false,
                inputs: VecDeque::new(),
                limit: None,
                stopping: false,
                done: false,
                storage_error: false,
            }),
            emit,
            exited,
            readers: Mutex::new(vec![]),
            reads: Arc::new(tokio::sync::RwLock::new(())),
            retired: AtomicBool::new(false),
            timeline: Arc::new(Mutex::new(TimelineCache::default())),
        })
    }

    pub fn readable(&self) -> u64 {
        self.state.lock().unwrap().readable
    }

    /// Test seam: holds the read guard exclusively, like a retirement waiting to delete the
    /// trace. Reads (and the final count of `end`) wait until the returned guard is dropped.
    pub async fn hold_reads(&self) -> tokio::sync::OwnedRwLockWriteGuard<()> {
        self.reads.clone().write_owned().await
    }

    /// Runs a blocking trace query on the readable steps.
    pub async fn query<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Path, u64) -> Res<T> + Send + 'static,
    ) -> Res<T> {
        self.query_with(move |db, n, _| f(db, n)).await
    }

    /// Like `query`, with whether the run ended with `done(exception)`, read with the readable count.
    async fn query_with<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Path, u64, bool) -> Res<T> + Send + 'static,
    ) -> Res<T> {
        let reading = self.reads.clone().read_owned().await;
        if self.retired.load(Ordering::SeqCst) {
            return Err("unknown run".into());
        }
        let db = self.db.clone();
        let (n, exception_done) = {
            let st = self.state.lock().unwrap();
            (st.readable, st.exception_done)
        };
        // The guard lives as long as the SQLite work, not as long as the caller: a cancelled caller
        // must not let `retire` delete the trace under the closure.
        tokio::task::spawn_blocking(move || {
            let _reading = reading;
            f(&db, n, exception_done)
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// `breakpoints` adds the `breakpoint` flag to every bucket. The per-step summary is shared
    /// by all requests of the run, so a refresh reads only the steps that are new and
    /// concurrent refreshes wait for one scan instead of repeating it.
    pub async fn timeline(
        &self,
        buckets: u64,
        breakpoints: Option<Vec<SourceLine>>,
    ) -> Res<trace::Timeline> {
        let cache = self.timeline.clone();
        self.query_with(move |db, n, exception_done| {
            let mut cache = cache.lock().unwrap();
            trace::get_timeline(
                db,
                n,
                exception_done,
                buckets,
                breakpoints.as_deref(),
                &mut cache,
            )
        })
        .await
    }

    /// The process has not been reaped yet.
    fn is_live(&self) -> bool {
        !*self.exited.borrow()
    }

    /// The run sent its `done` (its process may still be exiting).
    fn is_done(&self) -> bool {
        self.state.lock().unwrap().done
    }

    /// Kills the process and everything it started. Safe after the process has exited.
    fn kill_tree(&self) {
        if let Some(tree) = &self.tree {
            tree.kill();
        }
    }

    /// Waits (bounded) until the process was reaped.
    async fn wait_exit(&self) {
        let mut exited = self.exited.clone();
        let _ = tokio::time::timeout(EXIT_WAIT, exited.wait_for(|e| *e)).await;
    }

    /// Reports the end of a run that never had a process.
    fn fail_now(&self, message: String) {
        let mut st = self.state.lock().unwrap();
        st.done = true;
        (self.emit)(RunEvent::Error { message });
        (self.emit)(RunEvent::done("error", 0));
    }

    /// Sends the one `done` event. Its `steps` is a fallback: the readable count is the number
    /// of steps committed in the database, which can exceed what was announced (a commit
    /// whose notice was lost) or fall short of what the tracer claims (a failed write).
    /// Does nothing if `done` was sent already, or a stop is under way and this is not it.
    async fn end(&self, mut done: RunEvent, by_stop: bool) {
        {
            let mut st = self.state.lock().unwrap();
            if st.done || (st.stopping && !by_stop) {
                return;
            }
            st.done = true;
            st.inputs.clear();
            st.limit = None;
        }
        // The guard lives as long as the read, like in `query_with`: `retire` must not delete the
        // files under it.
        let reading = self.reads.clone().read_owned().await;
        let db = self.db.clone();
        let committed = tokio::task::spawn_blocking(move || {
            let _reading = reading;
            trace::committed_steps(&db)
        })
        .await
        .ok()
        .and_then(Result::ok);
        let mut st = self.state.lock().unwrap();
        // Retirement is recorded under this lock: a run closed while the count was read ends silently.
        if self.retired.load(Ordering::SeqCst) {
            return;
        }
        if let RunEvent::Done { status, steps, .. } = &mut done {
            *steps = committed.unwrap_or(*steps);
            st.readable = *steps;
            st.exception_done = status == "exception";
            if st.storage_error && (status == "crashed" || status == "ok") {
                *status = "error".into();
            }
        }
        (self.emit)(done);
    }

    /// Kills the process tree (always, so it also ends a pause or a program that outlived its
    /// `done`), waits until it is gone and sends `stopped` unless `done` was sent.
    pub async fn stop(&self) {
        let finished = {
            let mut st = self.state.lock().unwrap();
            st.stopping |= !st.done;
            st.done
        };
        self.kill_tree();
        if !finished {
            self.wait_exit().await;
            self.end(RunEvent::done("stopped", self.readable()), true)
                .await;
        }
    }

    /// The run is replaced or closed: kills the tree, reaps the process, cancels the readers,
    /// waits for the reads in flight and deletes the trace. Sends no event.
    async fn retire(&self) {
        {
            let mut st = self.state.lock().unwrap();
            st.stopping = true;
            st.done = true;
            self.retired.store(true, Ordering::SeqCst);
        }
        self.kill_tree();
        for reader in self.readers.lock().unwrap().drain(..) {
            reader.abort();
        }
        self.wait_exit().await;
        // Reads are bounded by the busy timeout of their connection.
        let _ = tokio::time::timeout(CLEANUP_WAIT, self.reads.write()).await;
        for suffix in ["", "-wal", "-shm"] {
            let mut name = self.db.as_os_str().to_owned();
            name.push(suffix);
            delete_with_retry(Path::new(&name), |p: &Path| std::fs::remove_file(p)).await;
        }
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

    /// Answers the oldest unanswered input request. `None` is EOF.
    pub async fn send_input(&self, value: Option<String>) -> Res<()> {
        let id = self
            .state
            .lock()
            .unwrap()
            .inputs
            .pop_front()
            .ok_or("the run is not waiting for input")?;
        let mut msg = json!({"t": "input", "value": value});
        if let Some(id) = id {
            msg["id"] = id.into();
        }
        self.write(msg).await
    }

    /// `limit` is an absolute step count: 0 or greater than the count of the pause.
    pub async fn continue_run(&self, limit: u64) -> Res<()> {
        {
            let mut st = self.state.lock().unwrap();
            let paused = st.limit.ok_or("the run is not paused at the step limit")?;
            if limit != 0 && limit <= paused {
                return Err(format!("limit must be 0 or greater than {paused}"));
            }
            st.limit = None;
        }
        self.write(json!({"t": "continue", "limit": limit})).await
    }

    /// Applies one tracer message. The lock is held while emitting, so events keep their order.
    /// A message that ends the run returns its `done`, to be sent through `end`.
    fn apply(&self, msg: &Value) -> Option<RunEvent> {
        let mut st = self.state.lock().unwrap();
        if st.done || st.stopping {
            return None;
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
                return Some(RunEvent::done("error", 0));
            }
            (Some("progress"), Some(steps)) => {
                st.readable = steps;
                (self.emit)(RunEvent::Progress { steps });
            }
            (Some("storage_error"), Some(steps)) => {
                st.readable = steps;
                st.storage_error = true;
                (self.emit)(RunEvent::Error {
                    message: format!(
                        "the trace could not be written: {}",
                        msg["message"].as_str().unwrap_or("unknown error")
                    ),
                });
            }
            (Some("input_request"), _) => {
                st.inputs.push_back(msg["id"].as_u64());
                (self.emit)(RunEvent::InputRequest {
                    prompt: msg["prompt"].as_str().unwrap_or("").into(),
                });
            }
            (Some("limit_reached"), Some(steps)) => {
                st.limit = Some(steps);
                (self.emit)(RunEvent::LimitReached { steps });
            }
            (Some("done"), Some(steps)) => {
                let field = |k: &str| msg.get(k).cloned();
                let status: String = msg["status"].as_str().unwrap_or("error").into();
                // After an error the tracer's count can include steps that were not written.
                let steps = if status == "error" || st.storage_error {
                    st.readable
                } else {
                    steps
                };
                return Some(RunEvent::Done {
                    status,
                    steps,
                    line: field("line"),
                    col: field("col"),
                    message: field("message"),
                    exit_code: field("exit_code"),
                });
            }
            _ => {}
        }
        None
    }
}

async fn read_control(run: Arc<Run>, out: ChildStdout) {
    let mut lines = BufReader::new(out).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Ok(msg) = serde_json::from_str::<Value>(&line) {
            if let Some(done) = run.apply(&msg) {
                run.end(done, false).await;
            }
        }
    }
    // The channel closed: the process ended or crashed without `done`.
    run.end(RunEvent::done("crashed", run.readable()), false)
        .await;
}

/// Splits off the text of `pending`, each invalid sequence replaced once (as `from_utf8_lossy` does
/// on the whole stream), and keeps only a truncated trailing character, which the next read may complete.
fn take_text(pending: &mut Vec<u8>) -> String {
    let mut text = String::new();
    let mut from = 0;
    loop {
        match std::str::from_utf8(&pending[from..]) {
            Ok(valid) => {
                text.push_str(valid);
                from = pending.len();
                break;
            }
            Err(e) => {
                let end = from + e.valid_up_to();
                text.push_str(&String::from_utf8_lossy(&pending[from..end]));
                from = end;
                let Some(bad) = e.error_len() else { break };
                text.push(char::REPLACEMENT_CHARACTER);
                from += bad;
            }
        }
    }
    pending.drain(..from);
    text
}

/// Never awaited by anyone: a surviving child can keep the pipe open after the run is over.
async fn read_stderr(run: Arc<Run>, err: ChildStderr) {
    forward_text(err, |text| (run.emit)(RunEvent::RawOutput { text })).await;
}

/// Passes the text of `src` to `send` as it arrives, split at character boundaries.
async fn forward_text(mut src: impl AsyncRead + Unpin, send: impl Fn(String)) {
    let (mut buf, mut pending) = (vec![0u8; 8192], Vec::new());
    while let Ok(k) = src.read(&mut buf).await {
        if k == 0 {
            break;
        }
        pending.extend_from_slice(&buf[..k]);
        let text = take_text(&mut pending);
        if !text.is_empty() {
            send(text);
        }
    }
    // The stream ended inside a character: it is invalid, as in a lossy decoding of the whole stream.
    if !pending.is_empty() {
        send(String::from_utf8_lossy(&pending).into_owned());
    }
}

/// Deletes with `delete`, retrying until `CLEANUP_WAIT` passed. On Windows a file that is
/// still open fails to delete. What stays is removed by `cleanup_stale` at the next start.
async fn delete_with_retry(path: &Path, delete: impl Fn(&Path) -> std::io::Result<()>) {
    let deadline = tokio::time::Instant::now() + CLEANUP_WAIT;
    loop {
        match delete(path) {
            Ok(()) => return,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(e) if tokio::time::Instant::now() >= deadline => {
                eprintln!(
                    "cannot delete {}, left for the next start: {e}",
                    path.display()
                );
                return;
            }
            Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
}

/// A spawned pip: its process, its tree and its temporary folder.
type PipSpawn = (tokio::process::Child, Arc<Tree>, PathBuf);

/// What `Runner::busy` found going on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Busy {
    Run,
    Install,
    Update,
}

/// The shutdown flag and the current run change together, under one lock.
struct Lifecycle {
    shutdown: bool,
    current: Option<(u64, Arc<Run>)>,
    /// Number of the last `start` that arrived.
    issued: u64,
    /// `cancel_start` refuses the starts up to this number.
    cancelled: u64,
    /// `start` calls that have not returned: an install cannot begin while one is pending.
    starting: u32,
    /// A package installation is going on (or waits for the environment): no run with the app
    /// interpreter may start.
    installing: bool,
    /// An update is being installed (`begin_update`): nothing else may start.
    updating: bool,
    /// The process tree of the installation, for `pip_cancel` and the kill at shutdown.
    install: Option<Arc<Tree>>,
    /// `pip_cancel` came during this installation: it ends as `cancelled`, and no pip starts if
    /// it was still waiting for the environment.
    install_cancelled: bool,
}

impl Lifecycle {
    /// Whether the start with this number may still go on: not after shutdown, not after a
    /// `cancel_start` that came later, not once a newer start has arrived.
    fn admit(&self, ticket: u64) -> Res<()> {
        if self.shutdown {
            Err(Runner::closing_error())
        } else if ticket <= self.cancelled {
            Err("the start was cancelled".into())
        } else if ticket != self.issued {
            Err("a newer start replaced this one".into())
        } else {
            Ok(())
        }
    }
}

/// A `start` call in progress: an install cannot begin meanwhile.
struct Starting<'a>(&'a Mutex<Lifecycle>);

impl Drop for Starting<'_> {
    fn drop(&mut self) {
        self.0.lock().unwrap().starting -= 1;
    }
}

/// The update being installed: `busy` reports it until it is dropped.
pub struct Updating<'a>(&'a Mutex<Lifecycle>);

impl Drop for Updating<'_> {
    fn drop(&mut self) {
        self.0.lock().unwrap().updating = false;
    }
}

/// The install in progress: lets `start` and `shutdown` see it, until it is dropped.
struct Installing<'a>(&'a Mutex<Lifecycle>);

impl Drop for Installing<'_> {
    fn drop(&mut self) {
        let mut life = self.0.lock().unwrap();
        life.installing = false;
        life.install = None;
        life.install_cancelled = false;
    }
}

pub struct Runner {
    /// `<cache>/runs`.
    runs_dir: PathBuf,
    tracer: PathBuf,
    bundled_python: PathBuf,
    /// The app data folder: the app environment and the runtime copy of the bundled Python.
    data_dir: PathBuf,
    /// Python of the app environment (TDD 5.2), the default interpreter.
    app_python: PathBuf,
    /// Serializes the creation of the app environment (startup task and `start`).
    env_lock: tokio::sync::Mutex<()>,
    /// Set by `shutdown`: stops the preparation of the environment and the processes of it.
    closing: watch::Sender<bool>,
    next_id: AtomicU64,
    life: Mutex<Lifecycle>,
    /// Serializes `start`, so two calls cannot leave two live runs.
    start_lock: tokio::sync::Mutex<()>,
    /// Test seam: makes the containment of the next processes fail, as a Job Object error would.
    pub fail_containment: AtomicBool,
    /// Test seam: `start` passes through this lock right before it publishes the run, so a test can
    /// hold it and cancel or supersede the start in the window that the last check covers.
    pub launch_gate: tokio::sync::Mutex<()>,
    /// Test seam: environment variables added to every `pip install`, for example to point it at a folder.
    pub pip_env: Mutex<Vec<(String, String)>>,
}

impl Runner {
    pub fn new(
        runs_dir: PathBuf,
        tracer: PathBuf,
        bundled_python: PathBuf,
        data_dir: PathBuf,
    ) -> Self {
        Runner {
            runs_dir,
            tracer,
            bundled_python,
            app_python: pyenv::venv_python(&pyenv::env_dir(&data_dir)),
            data_dir,
            env_lock: tokio::sync::Mutex::new(()),
            closing: watch::channel(false).0,
            next_id: AtomicU64::new(1),
            life: Mutex::new(Lifecycle {
                shutdown: false,
                current: None,
                issued: 0,
                cancelled: 0,
                starting: 0,
                installing: false,
                updating: false,
                install: None,
                install_cancelled: false,
            }),
            start_lock: tokio::sync::Mutex::new(()),
            fail_containment: AtomicBool::new(false),
            launch_gate: tokio::sync::Mutex::new(()),
            pip_env: Mutex::new(vec![]),
        }
    }

    pub fn get(&self, id: u64) -> Res<Arc<Run>> {
        match &self.life.lock().unwrap().current {
            Some((current, run)) if *current == id => Ok(run.clone()),
            _ => Err("unknown run".into()),
        }
    }

    pub fn app_python(&self) -> &Path {
        &self.app_python
    }

    /// Python of the bundle, which the app environment is made from.
    pub fn bundled_python(&self) -> &Path {
        &self.bundled_python
    }

    /// Creates the app environment unless it exists. Run at startup, so the first `start`
    /// does not wait for it.
    pub async fn ensure_env(&self) -> Res<()> {
        let _guard = self.env_lock.lock().await;
        pyenv::ensure_until(
            &self.bundled_python,
            &self.data_dir,
            self.closing.subscribe(),
        )
        .await?;
        Ok(())
    }

    /// The packages of the app environment, which is created first if it is not there yet. The
    /// environment lock is not held while pip runs.
    pub async fn pip_list(&self) -> Res<Vec<packages::PipPackage>> {
        self.ensure_env().await?;
        packages::pip_list(&self.app_python, &self.data_dir).await
    }

    /// Installs the packages of `spec` into the app environment, streaming the output of pip to
    /// `emit`. One at a time, and never while a run is live or a `start` is pending or an update is being installed, so a run
    /// cannot import a half-written package. An invalid spec, or an install that is refused,
    /// rejects; pip failing is a `failed` result.
    pub async fn pip_install(
        &self,
        spec: &str,
        emit: impl Fn(PipEvent) + Send + Sync + 'static,
    ) -> Res<PipResult> {
        let items = packages::parse_spec(spec)?;
        // The UI shows `done` before the process is reaped (exit handlers, finalization): wait for
        // the exit of a finished run, bounded, before deciding whether a run is still active.
        let finished = {
            let life = self.life.lock().unwrap();
            life.current.as_ref().map(|(_, run)| run.clone())
        };
        if let Some(run) = finished.filter(|run| run.is_done()) {
            run.wait_exit().await;
        }
        // The use lock is released last, after the cleanup below.
        let (_installing, _using) = {
            let mut life = self.life.lock().unwrap();
            if life.shutdown {
                return Err(Self::closing_error());
            }
            if life.installing {
                return Err(pyenv::install_running());
            }
            if life.updating {
                return Err(pyenv::update_running());
            }
            if life.starting > 0 || life.current.as_ref().is_some_and(|(_, run)| run.is_live()) {
                return Err(pyenv::run_active());
            }
            // Refused at once when a run or an install of another app instance holds it.
            let using = pyenv::use_env(&self.data_dir, true)?;
            life.installing = true;
            (Installing(&self.life), using)
        };
        self.ensure_env().await?;
        let Some((child, tree, tmp)) = self.spawn_pip(&items)? else {
            return Ok(PipResult {
                status: PipStatus::Cancelled,
                code: None,
                message: None,
            });
        };
        let finished =
            packages::finish(child, &tree, Arc::new(emit), packages::INSTALL_LIMIT).await;
        delete_with_retry(&tmp, |p: &Path| std::fs::remove_dir_all(p)).await;
        let cancelled = {
            let life = self.life.lock().unwrap();
            life.shutdown || life.install_cancelled
        };
        Ok(if finished.success {
            PipResult {
                status: PipStatus::Ok,
                code: finished.code,
                message: None,
            }
        } else if cancelled {
            PipResult {
                status: PipStatus::Cancelled,
                code: finished.code,
                message: None,
            }
        } else {
            let message = if finished.timed_out {
                "the installation took more than 10 minutes and was stopped".to_string()
            } else {
                finished.last_error.unwrap_or_else(|| match finished.code {
                    Some(code) => format!("pip exited with code {code}"),
                    None => "pip was killed".to_string(),
                })
            };
            PipResult {
                status: PipStatus::Failed,
                code: finished.code,
                message: Some(message),
            }
        })
    }

    /// Kills the process tree of the running installation, whose `pip_install` then returns
    /// `cancelled`. During the wait for the environment it keeps pip from starting. With no
    /// installation it does nothing.
    pub fn pip_cancel(&self) {
        let mut life = self.life.lock().unwrap();
        if !life.installing {
            return;
        }
        life.install_cancelled = true;
        if let Some(install) = &life.install {
            install.kill();
        }
    }

    /// Spawns pip under the lock that `shutdown` and `pip_cancel` take, so it cannot start
    /// after they looked for it, and records its tree for their kill. Also makes the temporary
    /// folder of the install, which the caller removes. `None`: cancelled already.
    fn spawn_pip(&self, items: &[String]) -> Res<Option<PipSpawn>> {
        // Unique among processes of the app, like the trace path that tags a run.
        let n = self.next_id.fetch_add(1, Ordering::Relaxed);
        let tag = self
            .runs_dir
            .join(std::process::id().to_string())
            .join(format!("pip-{n}"));
        let tag = tag.to_string_lossy().into_owned();
        let extra = self.pip_env.lock().unwrap().clone();
        let mut life = self.life.lock().unwrap();
        if life.shutdown {
            return Err(Self::closing_error());
        }
        if life.install_cancelled {
            return Ok(None);
        }
        let tmp = self.pip_tmp_dir().join(n.to_string());
        std::fs::create_dir_all(&tmp)
            .map_err(|e| format!("cannot create {}: {e}", tmp.display()))?;
        let spawned =
            packages::install_command(&self.app_python, items, &extra, &tag, &self.data_dir, &tmp)
                .spawn()
                .map_err(|e| format!("cannot start pip: {e}"));
        let mut child = spawned.inspect_err(|_| drop(std::fs::remove_dir_all(&tmp)))?;
        match Tree::new(&child, &tag) {
            Ok(tree) => {
                let tree = Arc::new(tree);
                life.install = Some(tree.clone());
                Ok(Some((child, tree, tmp)))
            }
            // Not contained: it must not run, nor be left unreaped.
            Err(e) => {
                let _ = child.start_kill();
                let _ = std::fs::remove_dir_all(&tmp);
                Err(format!("cannot contain pip: {e}"))
            }
        }
    }

    /// Closing the tab (TDD 5.3): kills the run (even after its `done`) and deletes its trace.
    /// Takes the run only if it is still the current one.
    pub async fn close(&self, id: u64) -> Res<()> {
        let run = {
            let mut life = self.life.lock().unwrap();
            match life.current.take() {
                Some((current, run)) if current == id => run,
                other => {
                    life.current = other;
                    return Err("unknown run".into());
                }
            }
        };
        run.retire().await;
        Ok(())
    }

    /// App close: kill the run and delete the trace folder of this process. No start succeeds
    /// afterwards. A running preparation of the environment is stopped and its processes are
    /// gone when this returns, so `env.lock` is released only after them.
    pub async fn shutdown(&self) {
        let (run, install) = {
            let mut life = self.life.lock().unwrap();
            life.shutdown = true;
            (life.current.take(), life.install.clone())
        };
        self.closing.send_replace(true);
        // `ensure_env` holds this while it works; a new one finds `closing` set.
        drop(self.env_lock.lock().await);
        if let Some(install) = install {
            install.kill();
        }
        if let Some((_, run)) = run {
            run.retire().await;
        }
        let folder = self.runs_dir.join(std::process::id().to_string());
        delete_with_retry(&folder, |p: &Path| std::fs::remove_dir_all(p)).await;
        // The install task may not get to remove its own folder before the app exits.
        delete_with_retry(&self.pip_tmp_dir(), |p: &Path| std::fs::remove_dir_all(p)).await;
    }

    /// The folders of the installs of this process: `<data>/pip-tmp/<pid>/<install>`.
    fn pip_tmp_dir(&self) -> PathBuf {
        let pid = std::process::id().to_string();
        self.data_dir.join("pip-tmp").join(pid)
    }

    /// Stop or discard of a launch whose `start` has not spawned yet: every start that arrived
    /// before this call is refused, also at the last check before the spawn. A run that already
    /// started is not touched (`close` takes it by id).
    pub fn cancel_start(&self) {
        let mut life = self.life.lock().unwrap();
        life.cancelled = life.issued;
    }

    /// What keeps an update from being installed now: a pip installation, another update, or a
    /// run that is starting or live (one thing at a time).
    pub fn busy(&self) -> Option<Busy> {
        Self::busy_of(&self.life.lock().unwrap())
    }

    fn busy_of(life: &Lifecycle) -> Option<Busy> {
        if life.installing {
            Some(Busy::Install)
        } else if life.updating {
            Some(Busy::Update)
        } else if life.starting > 0 || life.current.as_ref().is_some_and(|(_, run)| run.is_live()) {
            Some(Busy::Run)
        } else {
            None
        }
    }

    /// Marks an update as being installed until the guard is dropped, unless `busy` finds
    /// something: the check and the mark are one step, so two calls cannot both begin, and a
    /// run or an install that comes later is refused.
    pub fn begin_update(&self) -> Result<Updating<'_>, Busy> {
        let mut life = self.life.lock().unwrap();
        match Self::busy_of(&life) {
            Some(busy) => Err(busy),
            None => {
                life.updating = true;
                Ok(Updating(&self.life))
            }
        }
    }

    fn closing_error() -> String {
        "the app is closing".into()
    }

    pub async fn start(
        &self,
        cfg: RunConfig,
        emit: impl Fn(RunEvent) + Send + Sync + 'static,
    ) -> Res<u64> {
        // Held until the process has exited (`launch` hands it to the task that reaps it).
        let mut using = None;
        let ticket = {
            let mut life = self.life.lock().unwrap();
            if life.updating {
                return Err(pyenv::update_running());
            }
            // An install writes into the app environment: a run with that interpreter could import a
            // half-written package. Refused before it counts as a newer start. The use lock does
            // the same across app instances.
            if Path::new(&cfg.interpreter) == self.app_python {
                if life.installing {
                    return Err(pyenv::install_running());
                }
                using = Some(pyenv::use_env(&self.data_dir, false)?);
            }
            life.issued += 1;
            life.starting += 1;
            life.issued
        };
        let _starting = Starting(&self.life);
        let _serial = self.start_lock.lock().await;
        self.life.lock().unwrap().admit(ticket)?;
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

        let env = if Path::new(&cfg.interpreter) == self.app_python {
            self.ensure_env().await
        } else {
            let probe =
                interpreters::require(Path::new(&cfg.interpreter), Path::new(&cfg.root)).await?;
            // The app venv found by another path (`env/bin/python3`) is the same environment:
            // it takes the same use lock as a run with `app_python`.
            if interpreters::is_app_env(&probe.prefix, &self.app_python) {
                using = Some(pyenv::use_env(&self.data_dir, false)?);
            }
            Ok(())
        };
        // The environment can take a while: shutdown, a cancel or a newer start may have come in the meantime.
        let previous = {
            let mut life = self.life.lock().unwrap();
            life.admit(ticket)?;
            life.current.take()
        };
        if let Some((_, previous)) = previous {
            previous.retire().await;
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        drop(self.launch_gate.lock().await);

        if let Some(mut child) = self.launch(ticket, id, &cfg, env, &mut using, emit)? {
            let _ = child.wait().await;
        }
        Ok(id)
    }

    /// Spawns the process and publishes the run, under the lock that shutdown takes, so a child
    /// cannot appear after shutdown looked for it. Returns a process that was killed because
    /// it could not be contained: the caller reaps it.
    fn launch(
        &self,
        ticket: u64,
        id: u64,
        cfg: &RunConfig,
        env: Res<()>,
        using: &mut Option<std::fs::File>,
        emit: impl Fn(RunEvent) + Send + Sync + 'static,
    ) -> Res<Option<tokio::process::Child>> {
        let db = self
            .runs_dir
            .join(std::process::id().to_string())
            .join(format!("{id}.sqlite"));
        // Unique among runs: the trace path holds the app pid, the run id and the cache folder.
        let tag = db.to_string_lossy().into_owned();
        let tag = tag.as_str();
        let mut life = self.life.lock().unwrap();
        life.admit(ticket)?;
        // Created under the lock that shutdown takes before it removes the folder, and only once admitted:
        // a start that is rejected leaves nothing behind.
        if let Some(dir) = db.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut reap = None;
        let run = match env.and_then(|()| self.spawn(cfg, &db, tag)) {
            Err(message) => failed_run(db, emit, message),
            Ok(mut child) => match if self.fail_containment.load(Ordering::SeqCst) {
                Err("injected failure".to_string())
            } else {
                Tree::new(&child, tag)
            } {
                // The process is not contained: it must not run, nor be left unreaped.
                Err(e) => {
                    let _ = child.start_kill();
                    reap = Some(child);
                    failed_run(db, emit, format!("cannot contain the tracer process: {e}"))
                }
                Ok(tree) => {
                    let (exit, exited) = watch::channel(false);
                    let stdin = child.stdin.take().expect("piped stdin");
                    let run = Run::new(db, Box::new(emit), Some((tree, stdin, exited)));
                    let control = tokio::spawn(read_control(
                        run.clone(),
                        child.stdout.take().expect("piped stdout"),
                    ));
                    let stderr = tokio::spawn(read_stderr(
                        run.clone(),
                        child.stderr.take().expect("piped stderr"),
                    ));
                    run.readers
                        .lock()
                        .unwrap()
                        .extend([control.abort_handle(), stderr.abort_handle()]);
                    // Reaps the process, releases the use lock and tells whoever waits for it.
                    let using = using.take();
                    tokio::spawn(async move {
                        let _ = child.wait().await;
                        drop(using);
                        let _ = exit.send(true);
                    });
                    run
                }
            },
        };
        life.current = Some((id, run));
        Ok(reap)
    }

    fn spawn(&self, cfg: &RunConfig, db: &Path, tag: &str) -> Res<tokio::process::Child> {
        let interpreter = Path::new(&cfg.interpreter);
        let mut cmd = Command::new(interpreter);
        if interpreter == self.app_python {
            pyenv::clean_python_env(&mut cmd);
        } else {
            pyenv::clean_user_python_env(&mut cmd);
        }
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
        if let Some(digest) = &cfg.entry_sha256 {
            cmd.args(["--entry-sha256", digest]);
        }
        for dir in &cfg.exclude {
            cmd.args(["--exclude", dir]);
        }
        cmd.arg("--").args(&cfg.args);
        // The tracer lives in the (possibly read-only) resource folder: no .pyc written there.
        cmd.env("PYTHONDONTWRITEBYTECODE", "1");
        // Lets the Unix kill find descendants that left the process group.
        cmd.env(TAG_VAR, tag);
        cmd.current_dir(&cfg.root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // A group of its own, so the kill reaches every subprocess of the program.
        #[cfg(unix)]
        cmd.process_group(0);
        // CREATE_NO_WINDOW | CREATE_SUSPENDED: `Tree::new` puts the process in its job before
        // it runs a single instruction.
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000 | 0x0000_0004);
        cmd.spawn()
            .map_err(|e| format!("cannot start {}: {e}", interpreter.display()))
    }
}

/// A run that failed before it had a process: `error`, then `done{error}`.
fn failed_run(
    db: PathBuf,
    emit: impl Fn(RunEvent) + Send + Sync + 'static,
    message: String,
) -> Arc<Run> {
    let run = Run::new(db, Box::new(emit), None);
    run.fail_now(message);
    run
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

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::io::{Error, ErrorKind};

    use super::*;

    fn denied() -> Error {
        Error::from(ErrorKind::PermissionDenied)
    }

    /// Writes `chunks` one at a time, each read on its own, and returns what `forward_text` sent.
    async fn forwarded(chunks: &[&[u8]]) -> String {
        let (mut tx, rx) = tokio::io::duplex(64);
        let out = Mutex::new(String::new());
        let writer = async {
            for chunk in chunks {
                tx.write_all(chunk).await.unwrap();
                tx.flush().await.unwrap();
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            drop(tx);
        };
        let reader = forward_text(rx, |text| out.lock().unwrap().push_str(&text));
        tokio::join!(writer, reader);
        out.into_inner().unwrap()
    }

    #[tokio::test]
    async fn stderr_text_matches_lossy_decoding_of_the_whole_stream() {
        let cases: [&[&[u8]]; 4] = [
            // A character cut by the end of the stream becomes one replacement character.
            &[b"ok ", &[0xE2, 0x82]],
            // An invalid byte, then a character split over two writes.
            &[&[0xFF, 0xE2], &[0x82, 0xAC]],
            // A valid character split over two writes stays whole.
            &[&[0xE2, 0x82], &[0xAC, b'x']],
            &[b"plain", b" text\n"],
        ];
        for chunks in cases {
            let whole: Vec<u8> = chunks.concat();
            assert_eq!(
                forwarded(chunks).await,
                String::from_utf8_lossy(&whole),
                "{chunks:?}"
            );
        }
    }

    #[tokio::test(start_paused = true)]
    async fn delete_is_retried_until_it_works() {
        let calls = Cell::new(0);
        delete_with_retry(Path::new("x"), |_| {
            calls.set(calls.get() + 1);
            if calls.get() < 3 {
                Err(denied())
            } else {
                Ok(())
            }
        })
        .await;
        assert_eq!(calls.get(), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn a_missing_file_is_done_at_once() {
        let calls = Cell::new(0);
        delete_with_retry(Path::new("x"), |_| {
            calls.set(calls.get() + 1);
            Err(Error::from(ErrorKind::NotFound))
        })
        .await;
        assert_eq!(calls.get(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn delete_gives_up_at_the_deadline() {
        let calls = Cell::new(0);
        let started = tokio::time::Instant::now();
        delete_with_retry(Path::new("x"), |_| {
            calls.set(calls.get() + 1);
            Err(denied())
        })
        .await;
        let waited = started.elapsed();
        assert!(waited >= CLEANUP_WAIT && waited < CLEANUP_WAIT + Duration::from_millis(200));
        // Retried every 50 ms all along, not just a few times.
        assert!(calls.get() > 50, "{} calls", calls.get());
    }
}
