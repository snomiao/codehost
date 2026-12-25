//! Whether this machine is one on which the JavaScript would do exactly what
//! the ported commands do, decided once, before anything is printed or
//! changed (`startup`).
//!
//! "The JavaScript" is `bun src/cli/index.ts`, and before its first line:
//!
//! - bun takes options and switches from variables named for it, Node and the
//!   libraries inside it (BUN_*, NODE_*, MIMALLOC_*, ICU_*), and the dynamic
//!   loader that starts bun (a glibc or musl program, where this binary is
//!   static on Linux) reads LD_* (LD_PRELOAD, LD_LIBRARY_PATH, LD_DEBUG, …):
//!   any of them hands back, except BUN_INSTALL, which bun's installer puts
//!   in every profile, and NODE_ENV, which only chooses the `.env` files (see
//!   below) and the package conditions `production` and `development`, which
//!   nothing the CLI loads has;
//! - bun reads `bunfig.toml` in the current directory (not in the
//!   directories above it): hands back. bun 1.4.0 ignores ~/.bunfig.toml and
//!   $XDG_CONFIG_HOME/.bunfig.toml when it runs a file, but those hand back
//!   too, which costs nothing;
//! - bun loads the `.env` files of the current directory into
//!   `process.env`, and every program the JavaScript starts inherits them:
//!   git reads not only GIT_* but LD_*, SUDO_UID, HOME, XDG_*, LANG and more,
//!   and the update check reads CI, NODE_ENV and CODEHOST_UPDATES.
//!   `dotenv::additions` works out exactly what bun adds, and `startup` puts
//!   it into this process's own environment, so that the binary reads what
//!   the JavaScript reads and its programs inherit what the JavaScript's
//!   inherit; `Machine::undo` takes it out again before a hand-back, so that
//!   bun loads the files itself, as before. What bun's runtime itself reads
//!   once the files are loaded (BUN_*, NODE_* but NODE_ENV, MIMALLOC_*,
//!   ICU_*), and the variable that tells this binary where its package is,
//!   hand back when a file would add them. Colours are not among them: bun
//!   decides those before it loads the files;
//! - bun reads package.json, tsconfig.json and jsconfig.json in the current
//!   directory and every directory above it, and writes to standard error
//!   what it does not like in them: a syntax error, a key given twice, a
//!   `type` other than "module" or "commonjs", an `exports` or `imports` map
//!   of the wrong shape, a `browser` mapping that is not a string or a
//!   boolean; in `compilerOptions`, a `paths` entry that is not an array, a
//!   `paths` pattern or target with more than one `*`, a target that is not
//!   relative when there is no `baseUrl`, a `jsxFactory` or
//!   `jsxFragmentFactory` that is not a member expression, an unknown
//!   `importsNotUsedAsValues`. A file is accepted only when it is in a shape
//!   that was compared and none of these (see `plain_project_file`, and the
//!   comparison with bun in rs/src/compare.rs); an `extends` (which makes bun
//!   read another file) hands back. (A token rejection would not need this:
//!   `process.exit` drops bun's warnings. It goes back all the same.);
//! - every command imports src/cli/rtc-daemon.ts, which loads the native
//!   node-datachannel addon and, when that fails, prints a line and
//!   downloads it before the command runs. The addon has to be where
//!   `require` finds it, or the invocation goes back. (A file that is there
//!   but cannot be loaded, such as a glibc build on a musl system, is not
//!   detected: there the TypeScript fails at every command.)
//! - on Windows, src/cli/tempenv.ts expands a TEMP or TMP that still holds a
//!   `%VAR%`, or replaces it and creates a directory: a TEMP or TMP with a
//!   `%` (after the `.env` files) hands back.
//!
//! bun keeps the environment as text: a variable whose name or value is not
//! UTF-8 (on Windows, not UTF-16 text) reaches the git it starts changed or
//! not at all, so any such variable hands back; so does a name given twice.
//!
//! The program's own files are `path.join(os.homedir(), ".codehost", …)`:
//! HOME on Linux and macOS, USERPROFILE on Windows, as it is, with `..`
//! resolved by the text. One that is unset or empty (`os.homedir()` then
//! asks the system) or has a `..` component (the system would resolve it
//! through the directories) hands back, and on Windows one that does not
//! start with a drive (`C:\`).
//!
//! And while it runs, bun prints `console.error` in red when standard output
//! or standard error is a terminal, or FORCE_COLOR is set. A command that
//! would write to standard error then hands back (`Machine::plain_stderr`).
//! On Windows a character device that is not a console (NUL) counts as a
//! terminal here, since whether bun takes it for one was not measured.
//!
//! Linux, macOS and Windows are the systems the parity cases run on with the
//! binary answering; on any other the binary hands everything back.

use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use crate::json::{self, Json};
use crate::{dotenv, node, HandBack};

pub struct Machine {
    /// `os.homedir()`: HOME, or USERPROFILE on Windows.
    pub home: String,
    /// `process.cwd()`
    pub cwd: String,
    /// Whether `console.error` would be coloured.
    coloured_stderr: bool,
    /// What bun would have added from the `.env` files, now in this
    /// process's environment.
    added: Vec<String>,
    /// `UPDATES_MARK` as this process was given it.
    mark: Option<OsString>,
    /// Descriptors this process inherited, now closed for the programs it
    /// starts (`keep_descriptors`).
    #[cfg_attr(not(unix), allow(dead_code))]
    kept: Vec<i32>,
}

impl Machine {
    /// `Ok` when what the command writes to standard error comes out as
    /// plain text in the JavaScript too.
    pub fn plain_stderr(&self) -> Result<(), HandBack> {
        if self.coloured_stderr {
            Err(HandBack)
        } else {
            Ok(())
        }
    }

    /// `join(homedir(), ".codehost", name)`
    pub fn state_file(&self, name: &str) -> PathBuf {
        Path::new(&self.home).join(".codehost").join(name)
    }

    /// The names of the variables the `.env` files added.
    pub fn added(&self) -> &[String] {
        &self.added
    }

    /// The environment and the descriptors as this process was given them
    /// again, for a hand-back: the JavaScript's bun then loads the `.env`
    /// files itself.
    pub fn undo(&self) {
        #[cfg(unix)]
        for &fd in &self.kept {
            // SAFETY: only the flags of a descriptor are changed.
            unsafe { fcntl(fd, F_SETFD, 0) };
        }
        for name in &self.added {
            std::env::remove_var(name);
        }
        set_or_remove(UPDATES_MARK, self.mark.as_deref());
    }
}

/// The variable `update_check::mark` sets, as updates.mjs does in the
/// JavaScript: which of the variables handed on are not the user's own.
const UPDATES_MARK: &str = "UPDATES_ENV";

fn set_or_remove(name: &str, value: Option<&OsStr>) {
    match value {
        Some(value) => std::env::set_var(name, value),
        None => std::env::remove_var(name),
    }
}

#[cfg(unix)]
extern "C" {
    fn fcntl(fd: i32, command: i32, ...) -> i32;
}
// The same on Linux and macOS.
#[cfg(unix)]
const F_GETFD: i32 = 1;
#[cfg(unix)]
const F_SETFD: i32 = 2;
#[cfg(unix)]
const FD_CLOEXEC: i32 = 1;

/// bun gives a program it starts its three standard streams and no other
/// descriptor this process inherited (a CI runner's, a shell's `exec 7<`): a
/// browser would hold them for days. Marks them to be closed in what is
/// started from here on, and returns them for `Machine::undo`.
#[cfg(unix)]
fn keep_descriptors() -> Vec<i32> {
    let Ok(entries) = fs::read_dir("/dev/fd") else { return Vec::new() };
    let open: Vec<i32> = entries.filter_map(|entry| entry.ok()?.file_name().to_str()?.parse().ok()).collect();
    open.into_iter()
        .filter(|&fd| {
            // SAFETY: only the flags of a descriptor are read and changed.
            // The listing's own is closed by now, and fails.
            fd > 2 && unsafe { fcntl(fd, F_GETFD) } == 0 && unsafe { fcntl(fd, F_SETFD, FD_CLOEXEC) } == 0
        })
        .collect()
}

#[cfg(not(unix))]
fn keep_descriptors() -> Vec<i32> {
    Vec::new()
}

/// Takes the variable that tells this binary where its package is out of
/// what `command` is started with, where the npm launcher or a command shim
/// set it: no program the JavaScript starts sees it (js_fallback.rs takes it
/// out for the JavaScript in the same way). A value of the user's own stays.
pub fn without_package_root(command: &mut std::process::Command) {
    if crate::js_fallback::package_root().is_some_and(|root| crate::js_fallback::names_root(&root)) {
        command.env_remove(crate::js_fallback::ROOT_ENV);
    }
}

/// Variables bun, Node's compatibility layer, the allocator, ICU or the
/// dynamic loader that starts bun read for themselves.
fn for_the_runtime(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    name != "BUN_INSTALL" && name != "NODE_ENV" && ["BUN_", "NODE_", "MIMALLOC_", "ICU_", "LD_"].iter().any(|start| name.starts_with(start))
}

/// What a `.env` file may not add: what bun's runtime reads for itself once
/// the files are loaded, and the variable that tells this binary where its
/// package is.
fn not_from_dotenv(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    (upper != "NODE_ENV" && ["BUN_", "NODE_", "MIMALLOC_", "ICU_"].iter().any(|start| upper.starts_with(start)))
        || upper == crate::js_fallback::ROOT_ENV
}

/// Names as the environment compares them.
fn folded(name: &str) -> String {
    if cfg!(windows) {
        name.to_ascii_uppercase()
    } else {
        name.to_string()
    }
}

fn absent(path: &Path) -> Result<(), HandBack> {
    match fs::symlink_metadata(path) {
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        _ => Err(HandBack),
    }
}

/// The contents of a regular file, `None` when there is nothing at `path`,
/// `HandBack` for anything else there.
fn read_if_there(path: &Path) -> Result<Option<Vec<u8>>, HandBack> {
    match fs::metadata(path) {
        Err(err) if err.kind() == ErrorKind::NotFound => {
            // A dangling link is something.
            absent(path)?;
            Ok(None)
        }
        Ok(meta) if meta.is_file() => fs::read(path).map(Some).map_err(|_| HandBack),
        _ => Err(HandBack),
    }
}

/// `C:\…` or `C:/…`: a path that names its drive and starts at its root.
fn drive_absolute(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && matches!(bytes[2], b'\\' | b'/')
}

/// Whether a directory of PATH is one both runtimes look a program up in
/// alike: an absolute one. On Windows any: git is looked up there with
/// bun's own rules (git.rs), each `;`-separated piece taken as it is.
fn plain_path_entry(dir: &str) -> bool {
    cfg!(windows) || dir.starts_with('/')
}

/// A relative directory of PATH on Windows that holds a node.exe or a
/// bun.exe: the update check would start it (update_check.rs takes the first
/// one on PATH), whoever put it in the current directory. The JavaScript
/// starts the bun it runs on.
fn planted_runtime(path: &str) -> bool {
    path.split(';')
        .map(|dir| dir.trim_matches('"'))
        .filter(|dir| !dir.is_empty() && !drive_absolute(dir) && !dir.starts_with(r"\\"))
        .any(|dir| ["node.exe", "bun.exe"].iter().any(|name| fs::symlink_metadata(Path::new(dir).join(name)).is_ok()))
}

/// The package's directory with links resolved, as bun loads the entry from
/// it; on Windows without the `\\?\` that canonicalize puts in front.
fn real_path(path: &Path) -> Result<PathBuf, HandBack> {
    let real = fs::canonicalize(path).map_err(|_| HandBack)?;
    if cfg!(windows) {
        let text = real.to_str().ok_or(HandBack)?;
        let plain = text.strip_prefix(r"\\?\").filter(|rest| drive_absolute(rest)).ok_or(HandBack)?;
        return Ok(PathBuf::from(plain));
    }
    Ok(real)
}

pub fn startup() -> Result<Machine, HandBack> {
    if cfg!(not(any(target_os = "linux", target_os = "macos", windows))) {
        return Err(HandBack);
    }
    // The environment, as text, each name once; Windows' `=C:` entries,
    // which bun leaves out, left out.
    let mut env: Vec<(String, String)> = Vec::new();
    let mut seen = HashSet::new();
    for (name, value) in std::env::vars_os() {
        let (Ok(name), Ok(value)) = (name.into_string(), value.into_string()) else { return Err(HandBack) };
        if name.starts_with('=') && cfg!(windows) {
            continue;
        }
        if for_the_runtime(&name) || !seen.insert(folded(&name)) {
            return Err(HandBack);
        }
        env.push((name, value));
    }
    let var = |name: &str| env.iter().find(|(key, _)| folded(key) == folded(name)).map(|(_, value)| value.clone());

    let package_root = crate::js_fallback::package_root().ok_or(HandBack)?;
    let real_root = real_path(&package_root)?;
    if !loadable(&package_root) || !loadable(&real_root) || !datachannel_addon(&real_root) {
        return Err(HandBack);
    }
    // Without it, `os.homedir()` asks the system.
    let home = var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).filter(|home| !home.is_empty()).ok_or(HandBack)?;
    if !home_names_the_same_files(&home) || (cfg!(windows) && !drive_absolute(&home)) {
        return Err(HandBack);
    }
    // `git` is looked up in PATH; a relative entry is looked up from the
    // current directory, which the two runtimes need not do alike.
    let path = var("PATH").ok_or(HandBack)?;
    if path.split(':').any(|dir| !plain_path_entry(dir)) {
        return Err(HandBack);
    }
    if cfg!(windows) && planted_runtime(&path) {
        return Err(HandBack);
    }
    let cwd = std::env::current_dir().map_err(|_| HandBack)?;
    let cwd_text = cwd.to_str().ok_or(HandBack)?.to_string();
    if cfg!(windows) && !drive_absolute(&cwd_text) {
        return Err(HandBack);
    }

    absent(&cwd.join("bunfig.toml"))?;
    absent(&Path::new(&home).join(".bunfig.toml"))?;
    if let Some(config) = var("XDG_CONFIG_HOME") {
        absent(&Path::new(&config).join(".bunfig.toml"))?;
    }
    for dir in cwd.ancestors() {
        for name in ["package.json", "tsconfig.json", "jsconfig.json"] {
            if let Some(content) = read_if_there(&dir.join(name))? {
                if !plain_project_file(name, &content) {
                    return Err(HandBack);
                }
            }
        }
    }

    let added = dotenv::additions(&cwd, &env, cfg!(windows))?;
    if added.iter().any(|(name, _)| not_from_dotenv(name)) {
        return Err(HandBack);
    }
    if cfg!(windows) {
        for name in ["TEMP", "TMP"] {
            let value = var(name).or_else(|| added.iter().find(|(key, _)| folded(key) == name).map(|(_, value)| value.clone()));
            if value.is_some_and(|value| value.contains('%')) {
                return Err(HandBack);
            }
        }
    }

    let coloured_stderr = node::terminal_like(&std::io::stdout()) || node::terminal_like(&std::io::stderr()) || var("FORCE_COLOR").is_some();
    // Nothing has looked at the environment from another thread yet: the
    // update check starts after this.
    for (name, value) in &added {
        std::env::set_var(name, value);
    }
    let mark = std::env::var_os(UPDATES_MARK).filter(|_| !added.iter().any(|(name, _)| folded(name) == UPDATES_MARK));
    set_or_remove(UPDATES_MARK, crate::update_check::mark().map(|(_, value)| OsString::from(value)).as_deref());
    Ok(Machine { home, cwd: cwd_text, coloured_stderr, added: added.into_iter().map(|(name, _)| name).collect(), mark, kept: keep_descriptors() })
}

/// `exports`/`imports` targets: a path, or conditions (no key starting with
/// `.`) whose values are targets.
fn plain_target(value: &Json) -> bool {
    match value {
        Json::Str(_) => true,
        Json::Obj(members) => members.iter().all(|(key, value)| !key.starts_with('.') && plain_target(value)),
        _ => false,
    }
}

/// A `jsxFactory` bun reads without a word: ASCII identifiers joined by
/// single dots (`h`, `React.createElement`). bun takes a few more (`.a`,
/// `a..b`, an empty string, non-ASCII letters); those go back.
fn member_expression(text: &str) -> bool {
    text.split('.').all(|part| {
        let mut chars = part.chars();
        matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_' || c == '$')
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
    })
}

/// A package.json, tsconfig.json or jsconfig.json about which bun says
/// nothing (see the module's comment). Shapes outside these were not
/// compared and go back.
pub fn plain_project_file(name: &str, content: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(content) else { return false };
    let Some(Json::Obj(members)) = json::parse(text, true) else { return false };
    let root = Json::Obj(members);
    if name == "package.json" {
        let type_ok = match root.get("type") {
            None => true,
            Some(Json::Str(kind)) => kind == "module" || kind == "commonjs",
            Some(_) => false,
        };
        let exports_ok = match root.get("exports") {
            None | Some(Json::Str(_)) => true,
            Some(Json::Obj(members)) => {
                let subpaths = members.iter().filter(|(key, _)| key.starts_with('.')).count();
                (subpaths == 0 || subpaths == members.len()) && members.iter().all(|(_, value)| plain_target(value))
            }
            Some(_) => false,
        };
        let imports_ok = match root.get("imports") {
            None => true,
            Some(Json::Obj(members)) => members.iter().all(|(_, value)| plain_target(value)),
            Some(_) => false,
        };
        let browser_ok = match root.get("browser") {
            None | Some(Json::Str(_)) => true,
            Some(Json::Obj(members)) => members.iter().all(|(_, value)| matches!(value, Json::Str(_) | Json::Bool(_))),
            Some(_) => false,
        };
        type_ok && exports_ok && imports_ok && browser_ok
    } else {
        if root.get("extends").is_some() {
            return false;
        }
        match root.get("compilerOptions") {
            None => true,
            Some(options @ Json::Obj(_)) => {
                // bun warns about a pattern or a target with more than one
                // `*`, and, without a baseUrl, about a target that does not
                // start with `./` or `../` (it lets some others pass, such
                // as `*`; those go back all the same).
                let base_url = matches!(options.get("baseUrl"), Some(Json::Str(base)) if !base.is_empty());
                let pattern = |text: &str| text.matches('*').count() <= 1;
                let target = |item: &Json| {
                    matches!(item, Json::Str(text) if pattern(text) && (base_url || text.starts_with("./") || text.starts_with("../")))
                };
                let paths_ok = match options.get("paths") {
                    None => true,
                    Some(Json::Obj(members)) => {
                        members.iter().all(|(key, value)| pattern(key) && matches!(value, Json::Arr(items) if items.iter().all(target)))
                    }
                    Some(_) => false,
                };
                let jsx_ok = ["jsxFactory", "jsxFragmentFactory"].iter().all(|name| match options.get(name) {
                    None => true,
                    Some(Json::Str(text)) => member_expression(text),
                    Some(_) => false,
                });
                paths_ok && jsx_ok && options.get("importsNotUsedAsValues").is_none()
            }
            Some(_) => false,
        }
    }
}

/// Where `require("node-datachannel")` from src/cli/ finds the package (the
/// nearest node_modules above it), and whether its addon is there.
fn datachannel_addon(package_root: &Path) -> bool {
    let start = package_root.join("src").join("cli");
    for dir in start.ancestors() {
        if dir.file_name() == Some(OsStr::new("node_modules")) {
            continue;
        }
        let package = dir.join("node_modules").join("node-datachannel");
        if fs::symlink_metadata(&package).is_ok() {
            return package.join("package.json").is_file() && package.join("build").join("Release").join("node_datachannel.node").is_file();
        }
    }
    false
}

/// The TypeScript names its files `join(homedir(), ".codehost", name)`, and
/// path.join resolves a `..` by the text: `/nope/../h` becomes `/h`. The
/// system resolves it by the directories it passes through, so there the
/// same text is a missing directory, or, through a link, another one. The
/// binary uses HOME as it is, which names the same files only when it has
/// no `..` component (`.`, `//` and a trailing `/` the system takes as
/// path.join does).
fn home_names_the_same_files(home: &str) -> bool {
    !home.split('/').any(|part| part == "..")
}

/// bun cannot load a program from a path with `?` or, on Linux and macOS,
/// `\` in it (it takes the one for a query and the other for a `/`).
fn loadable(path: &Path) -> bool {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        !text.contains('?')
    } else {
        !text.contains(['?', '\\'])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plain(name: &str, text: &str) -> bool {
        plain_project_file(name, text.as_bytes())
    }

    // What bun 1.4.0 said about each of these, written beside it.
    #[test]
    fn project_files_bun_says_nothing_about() {
        for text in [
            r#"{"name": "x", "type": "module", "exports": {"./a": {"import": "./a.js", "default": "./b.js"}, "./package.json": "./package.json"}}"#,
            r#"{"exports": {"import": "./a.js", "require": "./b.cjs"}}"#,
            r##"{"exports": "x", "imports": {"#a": {"node": "./x.js"}}, "browser": {"./a": false, "b": "./c"}}"##,
            r#"{"main": 5, "module": {}, "sideEffects": [5], "workspaces": 5, "dependencies": {"a": 5}, "name": {}}"#,
            "// c\n{\"a\": 1,}",
        ] {
            assert!(plain("package.json", text), "{text}");
        }
        for text in [
            "// comment\n{\"compilerOptions\": {\"strict\": true, \"lib\": [\"es2020\",],},/* x */}",
            r#"{"compilerOptions": {"paths": {"@/*": ["./src/*"]}, "baseUrl": ".", "jsx": "weird"}}"#,
            r#"{"compilerOptions": {"paths": {"@/*": ["src/*", "../x/*"], "*": ["*"]}, "baseUrl": "."}}"#,
            r#"{"compilerOptions": {"paths": {}, "jsxFactory": "React.createElement", "jsxFragmentFactory": "h"}}"#,
            r#"{"compilerOptions": {"jsxFactory": "$._a1.b"}}"#,
        ] {
            assert!(plain("tsconfig.json", text), "{text}");
        }
    }

    #[test]
    fn project_files_bun_warns_about_or_not_compared() {
        for text in [
            "{bad", r#"{"a":1,"a":2}"#, r#"{"x": {"a":1,"a":2}}"#, r#"{"type": "weird"}"#, r#"{"type": 5}"#, r#"{"exports": 5}"#,
            r#"{"exports": {".": "./a.js", "x": "./b.js"}}"#, r#"{"exports": {"./a": 5}}"#, r#"{"exports": {"./a": ["./x", 5]}}"#,
            r#"{"imports": 5}"#, r#"{"browser": {"a": 5}}"#, "[]", "", "{'a': 1}",
        ] {
            assert!(!plain("package.json", text), "{text}");
        }
        for text in [r#"{"compilerOptions": {"paths": {"a": 5}}}"#, r#"{"compilerOptions": {"importsNotUsedAsValues": "weird"}}"#, r#"{"extends": "./x.json"}"#, r#"{"a":1,"a":2}"#] {
            assert!(!plain("tsconfig.json", text), "{text}");
        }
        // bun 1.4.0 warns about these: `Invalid pattern "a*b*", must have at
        // most one "*" character`, `Non-relative path "src/*" is not allowed
        // when "baseUrl" is not set`, `Invalid JSX member expression: "a-b"`.
        for text in [
            r#"{"compilerOptions": {"paths": {"a*b*": ["./x"]}}}"#,
            r#"{"compilerOptions": {"paths": {"@/*": ["./src/*/*"]}}}"#,
            r#"{"compilerOptions": {"paths": {"x/*": ["*/*"]}, "baseUrl": "."}}"#,
            r#"{"compilerOptions": {"paths": {"@/*": ["src/*"]}}}"#,
            r#"{"compilerOptions": {"paths": {"@/*": ["src/*"]}, "baseUrl": ""}}"#,
            r#"{"compilerOptions": {"paths": {"@/*": ["src/*"]}, "baseUrl": 5}}"#,
            r#"{"compilerOptions": {"jsxFactory": "a-b"}}"#,
            r#"{"compilerOptions": {"jsxFragmentFactory": "a b"}}"#,
            r#"{"compilerOptions": {"jsxFactory": "a."}}"#,
            r#"{"compilerOptions": {"jsxFactory": "1x"}}"#,
        ] {
            assert!(!plain("tsconfig.json", text), "{text}");
            assert!(!plain("jsconfig.json", text), "{text}");
        }
        // bun says nothing about these, but they were not needed: back.
        for text in [r#"{"compilerOptions": {"paths": {"@/*": ["*"]}}}"#, r#"{"compilerOptions": {"jsxFactory": ""}}"#, r#"{"compilerOptions": {"jsxFactory": 5}}"#] {
            assert!(!plain("tsconfig.json", text), "{text}");
        }
    }

    #[test]
    fn homes_that_name_the_same_files_as_path_join() {
        for home in ["/root", "/tmp/", "//x", "/./h/", "h", "./h", "/a..b/c.", "/...", " "] {
            assert!(home_names_the_same_files(home), "{home}");
        }
        for home in ["/nope/../h", "..", "../h", "/a/..", "/a/../", "h/..//x"] {
            assert!(!home_names_the_same_files(home), "{home}");
        }
    }

    #[test]
    fn variables_for_the_runtime() {
        for name in ["BUN_OPTIONS", "BUN_ENV", "node_options", "NODE_DEBUG", "MIMALLOC_VERBOSE", "ICU_DATA", "BUN_INSTALL_CACHE_DIR", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_DEBUG"] {
            assert!(for_the_runtime(name), "{name}");
        }
        for name in ["BUN_INSTALL", "NODE_ENV", "HOME", "NODENV_ROOT", "BUNDLE_PATH", "CODEHOST_NO_NATIVE", "OLDPWD"] {
            assert!(!for_the_runtime(name), "{name}");
        }
        for name in ["BUN_INSTALL", "BUN_ENV", "NODE_OPTIONS", "node_tls_reject_unauthorized", "MIMALLOC_SHOW_STATS", "ICU_DATA", "CODEHOST_PACKAGE_ROOT"] {
            assert!(not_from_dotenv(name), "{name}");
        }
        for name in ["NODE_ENV", "LD_PRELOAD", "GIT_DIR", "XDG_CONFIG_HOME", "CODEHOST_UPDATES", "CODEHOST_NO_NATIVE", "CI", "FORCE_COLOR", "HOME"] {
            assert!(!not_from_dotenv(name), "{name}");
        }
    }
}
