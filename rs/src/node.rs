//! What the TypeScript asks of Node's API: `path.resolve` and `path.join`,
//! `os.hostname()`, `process.kill(pid, 0)`, whether a directory can be
//! written into (which the JavaScript finds out by trying), whether a file
//! can be executed (which bun asks when it looks a program up), and whether
//! bun would take a stream for a terminal.

pub use imp::*;

#[cfg(unix)]
mod imp {
    use std::ffi::{c_char, c_int, CString};
    use std::io::IsTerminal;

    use crate::HandBack;

    /// `path.resolve(cwd, path)` on POSIX: purely by the text, links are not
    /// followed.
    pub fn resolve(cwd: &str, path: &str) -> Result<String, HandBack> {
        let joined = if path.starts_with('/') { path.to_string() } else { format!("{cwd}/{path}") };
        let mut parts: Vec<&str> = Vec::new();
        for part in joined.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                part => parts.push(part),
            }
        }
        Ok(format!("/{}", parts.join("/")))
    }

    /// `path.join(dir, name)` for a `dir` that `resolve` gave.
    pub fn join(dir: &str, name: &str) -> String {
        if dir == "/" {
            format!("/{name}")
        } else {
            format!("{dir}/{name}")
        }
    }

    extern "C" {
        fn gethostname(name: *mut c_char, len: usize) -> c_int;
        fn kill(pid: i32, sig: c_int) -> c_int;
        fn access(path: *const c_char, mode: c_int) -> c_int;
    }

    const W_OK: c_int = 2;
    const X_OK: c_int = 1;

    /// `os.hostname()`, when it is UTF-8.
    pub fn hostname() -> Option<String> {
        let mut buffer = [0u8; 256];
        // SAFETY: the buffer is as long as said; the result is checked.
        let status = unsafe { gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
        if status != 0 {
            return None;
        }
        let end = buffer.iter().position(|&b| b == 0)?;
        String::from_utf8(buffer[..end].to_vec()).ok()
    }

    /// `process.kill(pid, 0)` does not throw: the process exists and this
    /// user may signal it.
    pub fn alive(pid: i32) -> bool {
        // SAFETY: signal 0 sends nothing; it only checks.
        unsafe { kill(pid, 0) == 0 }
    }

    /// Whether this user may execute the file at `path`.
    pub fn executable(path: &std::path::Path) -> bool {
        use std::os::unix::ffi::OsStrExt as _;
        let Ok(path) = CString::new(path.as_os_str().as_bytes()) else { return false };
        // SAFETY: a valid C string; `access` only reads it.
        unsafe { access(path.as_ptr(), X_OK) == 0 }
    }

    /// Whether new entries can be made in the directory `dir`.
    pub fn writable_dir(dir: &str) -> bool {
        let Ok(path) = CString::new(dir) else { return false };
        // SAFETY: a valid C string; `access` only reads it.
        unsafe { access(path.as_ptr(), W_OK | X_OK) == 0 }
    }

    /// Whether bun would take the stream for a terminal.
    pub fn terminal_like(stream: &impl IsTerminal) -> bool {
        stream.is_terminal()
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io::IsTerminal;
    use std::os::windows::io::AsRawHandle;

    pub use super::win32::{join, resolve};

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn GetExitCodeProcess(process: *mut c_void, code: *mut u32) -> i32;
        fn WaitForSingleObject(handle: *mut c_void, milliseconds: u32) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn GetFileType(file: *mut c_void) -> u32;
    }

    #[link(name = "ws2_32")]
    extern "system" {
        fn WSAStartup(version: u16, data: *mut u8) -> i32;
        fn GetHostNameW(name: *mut u16, length: i32) -> i32;
    }

    /// `os.hostname()`: GetHostNameW after Winsock is started, as bun does
    /// (129 units at most). Where that fails bun says `unknown`; that goes
    /// back here.
    pub fn hostname() -> Option<String> {
        let mut data = [0u64; 128];
        let mut name = [0u16; 130];
        // SAFETY: WSAStartup writes at most sizeof(WSADATA) (408 bytes on
        // 64-bit Windows) into `data`; GetHostNameW at most 129 units.
        unsafe {
            if WSAStartup(0x0202, data.as_mut_ptr().cast()) != 0 || GetHostNameW(name.as_mut_ptr(), 129) != 0 {
                return None;
            }
        }
        let end = name.iter().position(|&unit| unit == 0)?;
        String::from_utf16(&name[..end]).ok()
    }

    /// `process.kill(pid, 0)`: libuv's `uv_kill(pid, 0)`, which opens the
    /// process for PROCESS_TERMINATE | PROCESS_QUERY_INFORMATION |
    /// SYNCHRONIZE and finds it still running.
    pub fn alive(pid: i32) -> bool {
        const ACCESS: u32 = 0x0001 | 0x0400 | 0x0010_0000;
        const STILL_ACTIVE: u32 = 259;
        const WAIT_TIMEOUT: u32 = 0x102;
        let Ok(pid) = u32::try_from(pid) else { return false };
        // SAFETY: the handle is checked and closed; the out-parameter is ours.
        unsafe {
            let process = OpenProcess(ACCESS, 0, pid);
            if process.is_null() {
                return false;
            }
            let mut code = 0u32;
            let running = GetExitCodeProcess(process, &mut code) != 0 && code == STILL_ACTIVE && WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
            CloseHandle(process);
            running
        }
    }

    /// What may be written is found out by the first change (`finish` in
    /// main.rs hands back while nothing has been changed).
    pub fn writable_dir(_dir: &str) -> bool {
        true
    }

    /// Whether bun would take the stream for a terminal: a console, and any
    /// other character device (NUL), for which it was not measured.
    pub fn terminal_like(stream: &(impl IsTerminal + AsRawHandle)) -> bool {
        const FILE_TYPE_CHAR: u32 = 2;
        // SAFETY: a standard handle, only asked for its type.
        stream.is_terminal() || unsafe { GetFileType(stream.as_raw_handle()) } == FILE_TYPE_CHAR
    }
}

/// `path.win32.resolve` and `path.win32.join`, compiled everywhere so that
/// rs/src/compare.rs can compare them with bun's on Linux.
#[cfg_attr(not(windows), allow(dead_code))]
pub mod win32 {
    use crate::HandBack;

    fn separator(c: char) -> bool {
        c == '\\' || c == '/'
    }

    /// A path's drive (`C:`) and what follows its root. Drive-relative paths
    /// (`C:x`), UNC and device paths (`\\server`, `\\?\`) go back:
    /// path.resolve reads a drive's own directory from the environment
    /// (`=C:`) and roots the others otherwise.
    fn root(path: &str) -> Result<(Option<&str>, &str), HandBack> {
        let bytes = path.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return match bytes.get(2) {
                Some(b'\\' | b'/') => Ok((Some(&path[..2]), &path[3..])),
                _ => Err(HandBack),
            };
        }
        match (bytes.first(), bytes.get(1)) {
            (Some(b'\\' | b'/'), Some(b'\\' | b'/')) => Err(HandBack),
            (Some(b'\\' | b'/'), _) => Ok((None, &path[1..])),
            _ => Ok((None, path)),
        }
    }

    /// `path.win32.resolve(cwd, path)` for `cwd` as `process.cwd()` gives it
    /// (`C:\…`).
    pub fn resolve(cwd: &str, path: &str) -> Result<String, HandBack> {
        let (cwd_device, cwd_tail) = root(cwd)?;
        let cwd_device = cwd_device.ok_or(HandBack)?;
        let (device, tail) = match root(path)? {
            (Some(device), tail) => (device, tail.to_string()),
            (None, tail) if path.starts_with(separator) => (cwd_device, tail.to_string()),
            (None, tail) => (cwd_device, format!("{cwd_tail}\\{tail}")),
        };
        let mut parts: Vec<&str> = Vec::new();
        for part in tail.split(separator) {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                // Windows drops a name's last blanks and dots, or refuses
                // the name, where path.resolve keeps it as it is (and `a:b`
                // names a stream of `a`): not compared.
                part if part.ends_with([' ', '.']) || part.contains(|c: char| c < ' ' || "<>:\"|?*".contains(c)) => return Err(HandBack),
                part => parts.push(part),
            }
        }
        Ok(format!("{device}\\{}", parts.join("\\")))
    }

    /// `path.win32.join(dir, name)` for a `dir` that `resolve` gave and a
    /// plain `name`.
    pub fn join(dir: &str, name: &str) -> String {
        if dir.ends_with('\\') {
            format!("{dir}{name}")
        } else {
            format!("{dir}\\{name}")
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn resolves_like_node() {
            let r = |path: &str| resolve(r"C:\a\b", path).ok();
            assert_eq!(r(".").as_deref(), Some(r"C:\a\b"));
            assert_eq!(r("x/y\\z/").as_deref(), Some(r"C:\a\b\x\y\z"));
            assert_eq!(r("..\\..\\..").as_deref(), Some(r"C:\"));
            assert_eq!(r(r"\x").as_deref(), Some(r"C:\x"));
            assert_eq!(r("D:/x/../y").as_deref(), Some(r"D:\y"));
            assert_eq!(r("").as_deref(), Some(r"C:\a\b"));
            for back in ["C:x", "D:", r"\\server\share", r"\\?\C:\x", "//x", " ws ", "a.", "a:b", "ws\nx", "x/y /z"] {
                assert_eq!(r(back), None, "{back}");
            }
            assert_eq!(join(r"C:\", ".codehost"), r"C:\.codehost");
            assert_eq!(join(r"C:\a", ".codehost"), r"C:\a\.codehost");
        }
    }
}
