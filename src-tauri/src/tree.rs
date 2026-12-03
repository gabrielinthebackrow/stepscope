//! Platform process helpers: killing a process tree and checking that a pid is alive.

/// A started process and everything it starts. Unix: the process group (the child is spawned
/// as its leader). Windows: a Job Object that kills its processes when closed.
pub struct Tree(imp::Handle);

impl Tree {
    /// Call right after spawning, before the program had time to start subprocesses.
    pub fn new(child: &tokio::process::Child) -> Option<Tree> {
        imp::new(child).map(Tree)
    }

    /// Kills every process of the tree, including orphans of a process that already exited.
    pub fn kill(&self) {
        imp::kill(&self.0);
    }
}

pub use imp::process_alive;

#[cfg(unix)]
mod imp {
    pub type Handle = i32;

    pub fn new(child: &tokio::process::Child) -> Option<Handle> {
        child.id().map(|pid| pid as i32)
    }

    pub fn kill(pgid: &Handle) {
        // NOTE: once the whole group is gone its id could be reused by an unrelated group,
        // which needs a full pid wrap-around during one session.
        unsafe {
            libc::killpg(*pgid, libc::SIGKILL);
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

    pub fn new(child: &tokio::process::Child) -> Option<Handle> {
        let process = child.raw_handle()?;
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return None;
            }
            let job = Handle(job);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let set = SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            // NOTE: a subprocess started before this assignment is not in the job.
            if set == 0 || AssignProcessToJobObject(job.0, process as HANDLE) == 0 {
                return None;
            }
            Some(job)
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
