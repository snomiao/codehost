//! codehost — Rust entry point.
//!
//! Installed from npm, this binary is the command users run (`codehost` and
//! `ch`). A command runs here once it has been ported and the parity cases
//! (rs/parity.json) show it behaves like the TypeScript; everything else is
//! handed back to the JavaScript the package still ships, src/cli/index.ts,
//! so nothing changes for users.
//!
//! Native, on Linux, macOS and Windows: `open --print`, `init`, the token
//! check of `serve`, `dev` and `expose`, and `dev` registering with a live
//! host daemon; on Linux and macOS also `open` starting the browser. Each of
//! them works out its whole answer first (what it prints, what it writes),
//! and declines (`HandBack`) before any of it shows. They answer where bun
//! would load `.env` files too: the binary loads them as bun does
//! (rs/src/dotenv.rs).
//!
//! Updates (rustify docs/updates.md, level U4, as src/cli/self-update.ts):
//! `update_check` starts the package's updates.mjs in the background when a
//! check is due and prints its notice after a native answer; `upgrade` is
//! answered by running updates.mjs, which the JavaScript's `upgrade` calls
//! too. A command handed back gets the same from src/cli/index.ts.

mod js_fallback;

mod args;
mod commands;
mod dotenv;
mod git;
mod js;
mod json;
mod node;
mod repo;
mod runtime;
mod token;
// rustify's updates template, as it is. Its `poll` (U2) is not used here:
// the daemons are the JavaScript's, and watch with src/cli/self-update.ts.
#[allow(dead_code)]
mod update_check;

#[cfg(all(unix, test))]
mod compare;

/// The package's JavaScript entry, relative to the package root: what `bin`
/// in package.json names for both commands, run by bun (`#!/usr/bin/env
/// bun`). Users' service managers store this path; it must not move.
const JS_ENTRY: &str = "src/cli/index.ts";

/// `CODEHOST_NO_NATIVE=1` hands every command back to the JavaScript: the way
/// out for a user if a ported command misbehaves.
fn native() -> bool {
    std::env::var_os("CODEHOST_NO_NATIVE").is_none()
}

/// "Not mine": the invocation has to go to the JavaScript. Only ever
/// returned before the first output and the first change.
pub use js_fallback::HandBack;

/// A change a command makes before it prints.
pub enum Change {
    Mkdir(String),
    Write { path: String, content: String, executable: bool },
    /// `spawn(name, [arg], { stdio: "ignore", detached: true }).unref()`:
    /// started in a session of its own, not waited for.
    #[cfg_attr(not(unix), allow(dead_code))]
    Start { program: std::path::PathBuf, name: &'static str, arg: String },
}

/// Everything a ported command does, worked out before any of it is done.
#[derive(Default)]
pub struct Answer {
    pub changes: Vec<Change>,
    pub stderr: String,
    pub stdout: String,
    pub code: i32,
}

impl Answer {
    pub fn out(stdout: String) -> Answer {
        Answer { stdout, ..Answer::default() }
    }
}

/// The update check: level U4 (`auto`), as src/cli/self-update.ts has it.
/// `CODEHOST_UPDATES=off|notify|auto` picks another.
fn update_config() -> update_check::Config<'static> {
    update_check::Config {
        tool: "codehost",
        package: "codehost",
        current: env!("CARGO_PKG_VERSION"),
        root: js_fallback::package_root(),
        level: update_check::Level::Auto,
        interval: update_check::DAY,
    }
}

/// `CODEHOST_NO_SELF_UPDATE=1`, the switch of earlier releases, is
/// `CODEHOST_UPDATES=off`.
fn updates_off() -> bool {
    std::env::var_os("CODEHOST_NO_SELF_UPDATE").is_some_and(|value| value == "1")
}

fn main() {
    // Before a `.env` file is loaded (`runtime::startup`): what decides where
    // an update comes from is the user's own.
    update_check::remember_environment();
    // Arguments that are not valid UTF-8 are for the JavaScript to deal with.
    let args: Option<Vec<String>> = std::env::args_os().skip(1).map(|arg| arg.into_string().ok()).collect();
    if let (Some(args), true) = (&args, native()) {
        let config = update_config();
        // `upgrade`, spelt as yargs takes it, may be answered here; anything
        // else after the program goes on below.
        if args.first().is_some_and(|first| first == "upgrade") {
            upgrade(&config, &args[1..]);
        }
        answer(&config, args);
    }
    drop(args);
    js_fallback::run(JS_ENTRY)
}

/// Answers a ported command and ends the process, or returns for the
/// invocation to be handed back. A panic before anything has been done is a
/// hand-back too (`js_fallback::attempt`): a bug in a ported command must
/// not cost the user their command.
///
/// The update check starts once the environment is the JavaScript's (the
/// `.env` files applied, `runtime::startup`), so that it is switched on and
/// off by what switches the JavaScript's. Not for `upgrade` (as the
/// JavaScript reads it, `update_check::is_upgrade`): it checks for itself,
/// and a background check at level auto would install beside it. An
/// invocation handed back before that gets its check from src/cli/index.ts,
/// as in the TypeScript.
///
/// Nor where a `.env` file has given it a variable that decides where an
/// update comes from or goes (`dotenv_steers`): the directory a command runs
/// in may be anybody's, and level auto installs. src/cli/self-update.ts
/// (`steeredByDotenv`) has the same rule.
fn answer(config: &update_check::Config, args: &[String]) {
    let Some((command, machine)) = js_fallback::attempt(|| Ok((commands::recognise(args).ok_or(HandBack)?, runtime::startup()?))) else {
        return;
    };
    let upgrading = update_check::is_upgrade(args);
    let updates = (!upgrading && !updates_off() && !dotenv_steers(&machine)).then(|| update_check::start(config));
    if let Some(answer) = js_fallback::attempt(|| command.run(&machine)) {
        // Returns when the first change could not be made.
        finish(answer, updates);
    }
    machine.undo();
}

/// Whether a `.env` file added a variable that the update check or the
/// package manager would be given (`update_check::passes`) and that means
/// more to them than whether to check at all: a registry, a proxy, a
/// certificate, a home or cache directory, where installs go.
fn dotenv_steers(machine: &runtime::Machine) -> bool {
    machine.added().iter().any(|name| steers(name))
}

fn steers(name: &str) -> bool {
    const NOT: [&str; 12] = [
        "CI", "CONTINUOUS_INTEGRATION", "GITHUB_ACTIONS", "GITLAB_CI", "BUILDKITE", "TF_BUILD", "JENKINS_URL", "NODE_ENV", "NO_UPDATE_NOTIFIER", "LANG",
        "USER", "LOGNAME",
    ];
    let upper = name.to_ascii_uppercase();
    update_check::passes(name)
        && !NOT.contains(&upper.as_str())
        && !upper.starts_with("LC_")
        && !upper.ends_with("_UPDATES")
        && !upper.ends_with("_NO_UPDATE_NOTIFIER")
}

/// `upgrade [--check] [--to <version>]`, answered by running the package's
/// updates.mjs with node or bun (`update_check::upgrade`), as the
/// JavaScript's `upgrade` command does, with the environment the
/// JavaScript's has (the `.env` files applied), and the process ends with
/// its exit code. Returns, for the invocation to be handed back, for
/// anything else after `upgrade` (`--help`, what yargs rejects), and on a
/// machine where the JavaScript would not see what the binary sees
/// (`runtime::startup`: a bunfig.toml, a `.env` that sets BUN_OPTIONS, …),
/// or where a `.env` would choose the registry (`dotenv_steers`), which the
/// JavaScript refuses.
fn upgrade(config: &update_check::Config, args: &[String]) {
    let mine = js_fallback::attempt(|| {
        if !plain_upgrade(args) {
            return Err(HandBack);
        }
        let machine = runtime::startup()?;
        if dotenv_steers(&machine) {
            machine.undo();
            return Err(HandBack);
        }
        Ok(())
    });
    if mine.is_some() {
        std::process::exit(update_check::upgrade(config, args));
    }
}

/// `--check`, `--to <version>` and `--to=<version>`, each at most once:
/// what updates.mjs reads, in spellings that yargs reads the same way.
fn plain_upgrade(args: &[String]) -> bool {
    let (mut check, mut to) = (false, false);
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if arg == "--check" && !check {
            check = true;
        } else if arg == "--to" && !to {
            // yargs takes a word that starts with `-` for an option of its own.
            match rest.next() {
                Some(value) if !value.starts_with('-') => to = true,
                _ => return false,
            }
        } else if arg.starts_with("--to=") && !to {
            to = true;
        } else {
            return false;
        }
    }
    true
}

/// Makes the changes, then prints, then exits. If the first change cannot
/// be made nothing has happened yet, and the invocation still goes back;
/// after that there is no way back. The update notice, if there is one,
/// comes last: on stderr, at a terminal, after the command's own output.
fn finish(answer: Answer, updates: Option<update_check::Updates>) {
    use std::io::Write as _;

    let mut changed = false;
    for change in &answer.changes {
        if let Err(err) = make(change, &mut changed) {
            if !changed {
                return;
            }
            // Never the opener's argument: the URL may hold the token.
            let path = match change {
                Change::Mkdir(path) | Change::Write { path, .. } => path.clone(),
                Change::Start { program, .. } => program.display().to_string(),
            };
            eprintln!(
                "[codehost] could not write {path}: {err}. Nothing more was done; run the command again with CODEHOST_NO_NATIVE=1 for the JavaScript's own report."
            );
            std::process::exit(1);
        }
    }
    // In the order the TypeScript writes them; a reader that has gone away
    // is not an error, as it is not for bun.
    let _ = std::io::stderr().write_all(answer.stderr.as_bytes());
    let mut stdout = std::io::stdout().lock();
    let _ = stdout.write_all(answer.stdout.as_bytes()).and_then(|()| stdout.flush());
    drop(stdout);
    if let Some(updates) = updates {
        updates.finish();
    }
    std::process::exit(answer.code)
}

fn make(change: &Change, changed: &mut bool) -> std::io::Result<()> {
    use std::io::Write as _;

    match change {
        // mkdirSync: mode 0777 less the umask.
        Change::Mkdir(path) => {
            std::fs::create_dir(path)?;
            *changed = true;
        }
        // writeFileSync: mode 0666 less the umask for a new file; then
        // chmodSync(path, 0o755) for the hook, its failure ignored.
        Change::Write { path, content, executable } => {
            let mut file = std::fs::OpenOptions::new().write(true).create(true).truncate(true).open(path)?;
            *changed = true;
            file.write_all(content.as_bytes())?;
            drop(file);
            // On Windows chmodSync can only clear the read-only flag, which a
            // new file does not have.
            #[cfg(unix)]
            if *executable {
                use std::os::unix::fs::PermissionsExt as _;
                let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755));
            }
            #[cfg(not(unix))]
            let _ = executable;
        }
        Change::Start { program, name, arg } => {
            start(program, name, arg)?;
            *changed = true;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn start(program: &std::path::Path, name: &str, arg: &str) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt as _;
    use std::process::{Command, Stdio};

    extern "C" {
        fn setsid() -> i32;
    }
    let mut command = Command::new(program);
    runtime::without_package_root(&mut command);
    command.arg0(name).arg(arg).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // SAFETY: setsid is async-signal-safe, and nothing else runs between
    // fork and exec.
    unsafe {
        command.pre_exec(|| {
            setsid();
            Ok(())
        });
    }
    command.spawn().map(drop)
}

#[cfg(not(unix))]
fn start(_program: &std::path::Path, _name: &str, _arg: &str) -> std::io::Result<()> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(test)]
mod tests {
    use super::{plain_upgrade, steers};

    #[test]
    fn what_a_dotenv_file_may_not_choose_for_an_update() {
        for name in ["npm_config_registry", "NPM_CONFIG_PREFIX", "BUN_INSTALL", "COREPACK_NPM_REGISTRY", "https_proxy", "NODE_EXTRA_CA_CERTS", "HOME", "XDG_CACHE_HOME", "PNPM_HOME"] {
            assert!(steers(name), "{name}");
        }
        for name in ["CI", "NODE_ENV", "CODEHOST_UPDATES", "NO_UPDATE_NOTIFIER", "CODEHOST_NO_UPDATE_NOTIFIER", "LANG", "LC_ALL", "DATABASE_URL", "GIT_DIR"] {
            assert!(!steers(name), "{name}");
        }
    }

    fn plain(args: &[&str]) -> bool {
        plain_upgrade(&args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn upgrade_answers_what_updates_mjs_reads_and_hands_back_the_rest() {
        for args in [&[][..], &["--check"], &["--to", "1.2.3"], &["--to=next"], &["--check", "--to", "a b"], &["--to=", "--check"]] {
            assert!(plain(args), "{args:?}");
        }
        for args in [
            &["--help"][..],
            &["-h"],
            &["--chek"],
            &["--check", "--check"],
            &["--to"],
            &["--to", "-x"],
            &["--to", "1", "--to", "2"],
            &["--to=1", "--to", "2"],
            &["--check=false"],
            &["--no-check"],
            &["now"],
            &["--", "--check"],
        ] {
            assert!(!plain(args), "{args:?}");
        }
    }
}
