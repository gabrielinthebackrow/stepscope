//! Platform process helpers: killing a process tree and checking that a pid is alive.

/// Name of the environment variable that marks the processes of one run (Unix, Linux scan).
pub const TAG_VAR: &str = "STEPSCOPE_RUN";

/// A started process and everything it starts. Unix: the process group (the child is spawned
/// as its leader), plus on Linux every process that carries the run's tag or descends from
/// one, so `start_new_session` children are reached too. Windows: a Job Object that kills its
/// processes when closed.
///
/// Limit: on Unix other than Linux a descendant that left the process group is not stopped.
/// On Linux one that left the group, scrubbed its environment and lost its parent is not
/// stopped either.
pub struct Tree(imp::Handle);

impl Tree {
    /// Call right after spawning. `tag` is the value of `TAG_VAR` in the child's environment.
    /// On Windows the child must have been created suspended (CREATE_SUSPENDED): this
    /// puts it in the job first and only then lets it run, so no descendant can start outside.
    /// An error means the process is not contained: the caller must kill and reap it.
    pub fn new(child: &tokio::process::Child, tag: &str) -> Result<Tree, String> {
        imp::new(child, tag).map(Tree)
    }

    /// Kills every process of the tree, including orphans of a process that already exited.
    pub fn kill(&self) {
        imp::kill(&self.0);
    }
}

pub use imp::process_alive;

#[cfg(unix)]
mod imp {
    pub struct Handle {
        pgid: i32,
        #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
        tag: String,
    }

    pub fn new(child: &tokio::process::Child, tag: &str) -> Result<Handle, String> {
        let pid = child.id().ok_or("the process already exited")?;
        Ok(Handle {
            pgid: pid as i32,
            tag: tag.into(),
        })
    }

    pub fn kill(h: &Handle) {
        #[cfg(target_os = "linux")]
        kill_marked(h);
        // NOTE: once the whole group is gone its id could be reused by an unrelated group,
        // which needs a full pid wrap-around during one session.
        unsafe {
            libc::killpg(h.pgid, libc::SIGKILL);
        }
    }

    /// Processes of the run: those with the tag in their environment and their descendants.
    /// Only a verified process seeds the walk, so a reused pid cannot lead to strangers.
    #[cfg(target_os = "linux")]
    fn members(tag: &str) -> std::collections::HashSet<i32> {
        use std::collections::{HashMap, HashSet};
        let needle = format!("{}={tag}", super::TAG_VAR).into_bytes();
        let mut children: HashMap<i32, Vec<i32>> = HashMap::new();
        let mut found = HashSet::new();
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return found;
        };
        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|s| s.parse::<i32>().ok())
            else {
                continue;
            };
            // "pid (comm) state ppid ...": comm can hold spaces and parentheses.
            if let Ok(stat) = std::fs::read_to_string(entry.path().join("stat")) {
                let ppid = stat
                    .rsplit_once(')')
                    .and_then(|(_, rest)| rest.split_whitespace().nth(1))
                    .and_then(|s| s.parse::<i32>().ok());
                if let Some(ppid) = ppid {
                    children.entry(ppid).or_default().push(pid);
                }
            }
            let environ = std::fs::read(entry.path().join("environ")).unwrap_or_default();
            if environ.split(|b| *b == 0).any(|entry| entry == needle) {
                found.insert(pid);
            }
        }
        let mut todo: Vec<i32> = found.iter().copied().collect();
        while let Some(pid) = todo.pop() {
            for &child in children.get(&pid).into_iter().flatten() {
                if found.insert(child) {
                    todo.push(child);
                }
            }
        }
        found
    }

    /// Stops the members until no new one shows up (a stopped process cannot fork), then kills
    /// them. Bounded: a fork bomb cannot keep it scanning forever.
    #[cfg(target_os = "linux")]
    fn kill_marked(h: &Handle) {
        let mut stopped = std::collections::HashSet::new();
        for _ in 0..8 {
            let fresh: Vec<i32> = members(&h.tag).difference(&stopped).copied().collect();
            if fresh.is_empty() {
                break;
            }
            for pid in fresh {
                unsafe { libc::kill(pid, libc::SIGSTOP) };
                stopped.insert(pid);
            }
        }
        for pid in stopped {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    }

    pub fn process_alive(pid: u32) -> bool {
        // EPERM: the process exists and belongs to someone else.
        unsafe {
            libc::kill(pid as i32, 0) == 0
                || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io::Error;
    use std::mem::{size_of, zeroed};
    use std::ptr::null;

    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    const STILL_ACTIVE: u32 = 259;

    #[link(name = "ntdll")]
    extern "system" {
        /// Resumes every thread of a process created with CREATE_SUSPENDED. NTSTATUS result.
        fn NtResumeProcess(process: HANDLE) -> i32;
    }

    pub struct Handle(HANDLE);

    // SAFETY: a job handle can be used and closed from any thread.
    unsafe impl Send for Handle {}
    unsafe impl Sync for Handle {}

    impl Drop for Handle {
        fn drop(&mut self) {
            // Closing the job kills what is left in it (KILL_ON_JOB_CLOSE).
            unsafe { CloseHandle(self.0) };
        }
    }

    fn os_error(what: &str) -> String {
        format!("{what}: {}", Error::last_os_error())
    }

    pub fn new(child: &tokio::process::Child, _tag: &str) -> Result<Handle, String> {
        let process = child.raw_handle().ok_or("the process already exited")?;
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return Err(os_error("CreateJobObjectW"));
            }
            let job = Handle(job);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) == 0
            {
                return Err(os_error("SetInformationJobObject"));
            }
            if AssignProcessToJobObject(job.0, process as HANDLE) == 0 {
                return Err(os_error("AssignProcessToJobObject"));
            }
            // The process is in the job: now it may run.
            if NtResumeProcess(process as HANDLE) < 0 {
                return Err("NtResumeProcess failed".into());
            }
            Ok(job)
        }
    }

    pub fn kill(job: &Handle) {
        unsafe { TerminateJobObject(job.0, 1) };
    }

    pub fn process_alive(pid: u32) -> bool {
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                // Access denied: the process exists and belongs to someone else.
                return GetLastError() == ERROR_ACCESS_DENIED;
            }
            let mut code = 0;
            let alive = GetExitCodeProcess(process, &mut code) == 0 || code == STILL_ACTIVE;
            CloseHandle(process);
            alive
        }
    }
}
