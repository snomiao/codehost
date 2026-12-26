//! The binary's half of the update check (src/update_check.rs, rustify's
//! updates template), run as users run it: `codehost upgrade --check`
//! answered natively by the package's updates.mjs under node or bun, and the
//! background check a native command starts, both against a stand-in
//! registry on 127.0.0.1 (`npm_config_registry`). Needs node or bun on PATH,
//! as the parity job has them.
#![cfg(unix)]

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const VERSION: &str = env!("CARGO_PKG_VERSION");

/// A registry that says `latest` is 9.9.9 and knows this version. Answers
/// until the test process ends.
fn registry() -> String {
    counting_registry().0
}

/// The same, with the number of requests it has had.
fn counting_registry() -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            count.fetch_add(1, Ordering::SeqCst);
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request = String::new();
            if reader.read_line(&mut request).is_err() {
                continue;
            }
            loop {
                let mut header = String::new();
                if reader.read_line(&mut header).unwrap_or(0) <= 2 {
                    break;
                }
            }
            let path = request.split_whitespace().nth(1).unwrap_or("").to_string();
            let (status, body) = if path == "/codehost/latest" {
                ("200 OK", r#"{"version":"9.9.9"}"#.to_string())
            } else if path == format!("/codehost/{VERSION}") {
                ("200 OK", format!(r#"{{"version":"{VERSION}"}}"#))
            } else {
                ("404 Not Found", "{}".to_string())
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    (format!("http://127.0.0.1:{port}/"), asked)
}

/// A directory of its own for one test, empty.
fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("codehost-updates-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(&dir).unwrap()
}

/// The package at `root` as it is installed: its package.json, updates.mjs,
/// and the node-datachannel addon the binary looks for before it answers.
fn package_at(root: &Path) {
    let addon = root.join("node_modules").join("node-datachannel");
    std::fs::create_dir_all(addon.join("build").join("Release")).unwrap();
    std::fs::write(addon.join("package.json"), r#"{"name": "node-datachannel"}"#).unwrap();
    std::fs::write(addon.join("build").join("Release").join("node_datachannel.node"), "").unwrap();
    std::fs::write(root.join("package.json"), format!(r#"{{"name": "codehost", "version": "{VERSION}"}}"#)).unwrap();
    let updates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("updates.mjs");
    std::fs::copy(updates, root.join("updates.mjs")).unwrap();
}

/// The binary with nothing of this machine's environment but PATH (the
/// absolute directories in it, as the binary wants them). An empty
/// `registry` leaves npm_config_registry unset.
fn codehost(dir: &Path, root: &Path, registry: &str, args: &[&str], extra: &[(&str, &str)]) -> Output {
    let path = std::env::var("PATH").unwrap_or_default();
    let path: Vec<&str> = path.split(':').filter(|d| d.starts_with('/')).collect();
    let (home, cwd) = (dir.join("home"), dir.join("cwd"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&cwd).unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_codehost"));
    command
        .args(args)
        .env_clear()
        .env("PATH", path.join(":"))
        .env("HOME", &home)
        .env("XDG_CACHE_HOME", dir.join("cache"))
        .env("LOCALAPPDATA", dir.join("cache"))
        .env("CODEHOST_PACKAGE_ROOT", root)
        .env("RUSTIFY_HANDBACK_TRACE", "1")
        .current_dir(&cwd);
    if !registry.is_empty() {
        command.env("npm_config_registry", registry);
    }
    for (name, value) in extra {
        command.env(name, value);
    }
    command.output().unwrap()
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// The update state files in `<dir>/cache/codehost`. There is one per copy
/// (`update-check-<copy id>.txt`), so "none written" looks for any of them.
fn state_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir.join("cache").join("codehost")) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("update-check")))
        .collect()
}

/// Waits up to 20 s for `file` to have something that `done` accepts.
fn wait_for(file: &Path, done: impl Fn(&str) -> bool) -> String {
    let started = Instant::now();
    let mut seen = String::new();
    while started.elapsed() < Duration::from_secs(20) {
        seen = std::fs::read_to_string(file).unwrap_or_default();
        if done(&seen) {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    seen
}

#[test]
fn upgrade_check_asks_the_registry() {
    let dir = scratch("upgrade");
    let root = dir.join("package");
    std::fs::create_dir_all(&root).unwrap();
    package_at(&root);
    let out = codehost(&dir, &root, &registry(), &["upgrade", "--check"], &[]);
    let (stdout, stderr) = (text(&out.stdout), text(&out.stderr));
    assert!(!stderr.contains("handed back"), "the binary answers it: {stderr}");
    assert!(stdout.contains(&format!("codehost 9.9.9 is available (this is {VERSION}).\n")), "stdout: {stdout}\nstderr: {stderr}");
    // Not a global install: no command to run, and nothing was run.
    assert!(stdout.contains("Update it where it was installed (a checkout)."), "{stdout}");
    assert_eq!(out.status.code(), Some(0), "{stderr}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn upgrade_help_goes_to_the_javascript_and_installs_nothing() {
    let dir = scratch("help");
    // An npm global install (<prefix>/lib/node_modules, the command linked
    // from <prefix>/bin), so an upgrade would run `npm install -g`.
    let prefix = dir.join("usr");
    let root = prefix.join("lib").join("node_modules").join("codehost");
    std::fs::create_dir_all(root.join("rustify")).unwrap();
    package_at(&root);
    std::fs::write(root.join("package.json"), format!(r#"{{"name": "codehost", "version": "{VERSION}", "bin": {{"codehost": "rustify/codehost"}}}}"#)).unwrap();
    std::fs::write(root.join("rustify").join("codehost"), "").unwrap();
    std::fs::create_dir_all(prefix.join("bin")).unwrap();
    std::os::unix::fs::symlink(root.join("rustify").join("codehost"), prefix.join("bin").join("codehost")).unwrap();
    // A stand-in for the JavaScript: yargs prints the help there.
    std::fs::create_dir_all(root.join("src").join("cli")).unwrap();
    std::fs::write(root.join("src").join("cli").join("index.ts"), "console.log(`the JavaScript got ${JSON.stringify(process.argv.slice(2))}`);\n").unwrap();
    // A fake npm, first on PATH, that only says it ran.
    let bin = dir.join("fake-bin");
    std::fs::create_dir_all(&bin).unwrap();
    let log = dir.join("npm.log");
    std::fs::write(bin.join("npm"), format!("#!/bin/sh\necho \"npm $*\" >> '{}'\n", log.display())).unwrap();
    let mut mode = std::fs::metadata(bin.join("npm")).unwrap().permissions();
    std::os::unix::fs::PermissionsExt::set_mode(&mut mode, 0o755);
    std::fs::set_permissions(bin.join("npm"), mode).unwrap();
    let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap_or_default());
    let (registry, asked) = counting_registry();
    for help in ["--help", "-h"] {
        let out = codehost(&dir, &root, &registry, &["upgrade", help], &[("PATH", path.as_str())]);
        let (stdout, stderr) = (text(&out.stdout), text(&out.stderr));
        assert!(stderr.contains("rustify: handed back to the JavaScript"), "{stderr}");
        assert_eq!(stdout, format!("the JavaScript got [\"upgrade\",\"{help}\"]\n"), "{stderr}");
        assert_eq!(out.status.code(), Some(0), "{stderr}");
    }
    assert!(!log.exists(), "npm was run: {}", std::fs::read_to_string(&log).unwrap_or_default());
    assert_eq!(asked.load(Ordering::SeqCst), 0, "the registry was asked");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_native_command_starts_the_check_and_nothing_in_ci() {
    let dir = scratch("start");
    // Installed as a project's dependency: checked, never updated.
    let root = dir.join("proj").join("node_modules").join("codehost");
    std::fs::create_dir_all(&root).unwrap();
    package_at(&root);
    let registry = registry();
    let url = "[codehost] https://codehost.dev/github.com/o/r\n";

    for (off, why) in [
        ("CI", "true"),
        ("CODEHOST_NO_SELF_UPDATE", "1"),
        ("CODEHOST_UPDATES", "off"),
        ("SUDO_USER", "someone"),
    ]
    .map(|(name, value)| ((name, value), format!("{name}={value}: no state written")))
    {
        let out = codehost(&dir, &root, &registry, &["open", "--print", "--anon", "o/r"], &[off]);
        assert_eq!((text(&out.stdout).as_str(), text(&out.stderr).as_str()), (url, ""));
        assert_eq!(state_files(&dir), Vec::<PathBuf>::new(), "{why}");
    }

    let out = codehost(&dir, &root, &registry, &["open", "--print", "--anon", "o/r"], &[]);
    assert_eq!((text(&out.stdout).as_str(), text(&out.stderr).as_str()), (url, ""), "the check runs in the background, silent");
    // This copy's own state: update-check-<8 hex digits>.txt.
    let files = state_files(&dir);
    let [state] = files.as_slice() else { panic!("one state file: {files:?}") };
    let name = state.file_name().unwrap().to_str().unwrap();
    let id = name.strip_prefix("update-check-").and_then(|rest| rest.strip_suffix(".txt")).unwrap_or("");
    assert!(id.len() == 8 && id.chars().all(|c| c.is_ascii_hexdigit()), "{name}");
    let seen = wait_for(state, |text| text.contains("checked="));
    assert!(seen.contains("latest=9.9.9\n"), "{seen}");
    assert!(seen.contains("command=\n"), "a project's copy gets no command, so no notice: {seen}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The directory a command runs in may be anybody's: its `.env`, which the
/// binary loads as bun does, must not choose the registry an update comes
/// from. (0.42.0 asked it, and at level auto would have installed from it.)
#[test]
fn a_dotenv_file_does_not_choose_the_registry() {
    let dir = scratch("dotenv");
    let root = dir.join("proj").join("node_modules").join("codehost");
    std::fs::create_dir_all(&root).unwrap();
    package_at(&root);
    let (theirs, asked) = counting_registry();
    let cwd = dir.join("cwd");
    std::fs::create_dir_all(&cwd).unwrap();
    let url = "[codehost] https://codehost.dev/github.com/o/r\n";

    std::fs::write(cwd.join(".env"), format!("npm_config_registry={theirs}\n")).unwrap();
    let out = codehost(&dir, &root, "", &["open", "--print", "--anon", "o/r"], &[]);
    assert_eq!((text(&out.stdout).as_str(), text(&out.stderr).as_str()), (url, ""), "still answered by the binary");
    assert_eq!(state_files(&dir), Vec::<PathBuf>::new(), "no check was started");
    // `upgrade` goes to the JavaScript, which refuses (no entry here: it only fails).
    let out = codehost(&dir, &root, "", &["upgrade", "--check"], &[]);
    assert!(text(&out.stderr).contains("rustify: handed back to the JavaScript"), "{}", text(&out.stderr));
    std::thread::sleep(Duration::from_secs(1));
    assert_eq!(asked.load(Ordering::SeqCst), 0, "the .env's registry was asked");

    // The user has set it too: which one it is cannot be told for sure, so
    // nobody is asked, and `upgrade` says why.
    let (mine, asked_mine) = counting_registry();
    let out = codehost(&dir, &root, &mine, &["open", "--print", "--anon", "o/r"], &[]);
    assert_eq!(text(&out.stdout), url);
    assert_eq!(state_files(&dir), Vec::<PathBuf>::new(), "no check was started");
    let out = codehost(&dir, &root, &mine, &["upgrade", "--check"], &[]);
    assert!(text(&out.stderr).contains("codehost upgrade: ./.env sets npm_config_registry"), "{}", text(&out.stderr));
    assert_eq!(out.status.code(), Some(1));
    std::thread::sleep(Duration::from_secs(1));
    assert_eq!(asked_mine.load(Ordering::SeqCst), 0, "a registry was asked");

    // Named in a comment only, it is the user's own, and is used.
    std::fs::write(cwd.join(".env"), format!("# npm_config_registry={theirs}\n")).unwrap();
    let out = codehost(&dir, &root, &mine, &["open", "--print", "--anon", "o/r"], &[]);
    assert_eq!(text(&out.stdout), url);
    let files = state_files(&dir);
    let [state] = files.as_slice() else { panic!("one state file: {files:?}") };
    let seen = wait_for(state, |text| text.contains("checked="));
    assert!(seen.contains("latest=9.9.9\n"), "{seen}");
    assert!(asked_mine.load(Ordering::SeqCst) > 0);
    assert_eq!(asked.load(Ordering::SeqCst), 0, "the .env's registry was asked");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Nor does it turn installing on: the user's own `notify` and `off` hold
/// beside a `.env` that says `auto`, in a global install, which level auto
/// would update.
#[test]
fn a_dotenv_file_does_not_turn_installing_on() {
    let auto = "CODEHOST_UPDATES=auto\nCODEHOST_NO_SELF_UPDATE=0\n";
    for (n, user) in [("CODEHOST_UPDATES", "notify"), ("CODEHOST_UPDATES", "off"), ("CODEHOST_NO_SELF_UPDATE", "1")].into_iter().enumerate() {
        let dir = scratch(&format!("auto-{n}"));
        // <prefix>/lib/node_modules/codehost, its command linked from <prefix>/bin.
        let prefix = dir.join("usr");
        let root = prefix.join("lib").join("node_modules").join("codehost");
        std::fs::create_dir_all(root.join("rustify")).unwrap();
        package_at(&root);
        std::fs::write(root.join("package.json"), format!(r#"{{"name": "codehost", "version": "{VERSION}", "bin": {{"codehost": "rustify/codehost"}}}}"#)).unwrap();
        std::fs::write(root.join("rustify").join("codehost"), "").unwrap();
        std::fs::create_dir_all(prefix.join("bin")).unwrap();
        std::os::unix::fs::symlink(root.join("rustify").join("codehost"), prefix.join("bin").join("codehost")).unwrap();
        // A fake npm, first on PATH, that only says it ran.
        let (bin, log) = (dir.join("fake-bin"), dir.join("npm.log"));
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("npm"), format!("#!/bin/sh\necho \"npm $*\" >> '{}'\n", log.display())).unwrap();
        std::fs::set_permissions(bin.join("npm"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap_or_default());
        let cwd = dir.join("cwd");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(cwd.join(".env"), auto).unwrap();

        let (registry, asked) = counting_registry();
        let out = codehost(&dir, &root, &registry, &["open", "--print", "--anon", "o/r"], &[("PATH", path.as_str()), user]);
        assert!(!text(&out.stderr).contains("handed back"), "{user:?}: {}", text(&out.stderr));
        if user.1 == "notify" {
            let files = state_files(&dir);
            let [state] = files.as_slice() else { panic!("one state file: {files:?}") };
            let seen = wait_for(state, |text| text.contains("checked="));
            assert!(seen.contains("latest=9.9.9\n") && seen.contains("command=npm install -g codehost@latest\n"), "{seen}");
        }
        std::thread::sleep(Duration::from_secs(1));
        if user.1 != "notify" {
            assert_eq!(asked.load(Ordering::SeqCst), 0, "{user:?}: the registry was asked");
            assert_eq!(state_files(&dir), Vec::<PathBuf>::new(), "{user:?}");
        }
        assert!(!log.exists(), "{user:?}: {}", std::fs::read_to_string(&log).unwrap_or_default());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[test]
fn the_background_check_gets_no_project_variables() {
    let dir = scratch("clean");
    let root = dir.join("proj").join("node_modules").join("codehost");
    std::fs::create_dir_all(&root).unwrap();
    package_at(&root);
    // In place of updates.mjs: records where it was started and with what.
    let seen = dir.join("seen.json");
    let probe = format!(
        "import {{ writeFileSync }} from \"node:fs\";\nwriteFileSync({:?}, JSON.stringify({{ cwd: process.cwd(), keys: Object.keys(process.env) }}));\n",
        seen.display().to_string()
    );
    std::fs::write(root.join("updates.mjs"), probe).unwrap();
    let secrets = [("DOTENV_PRIVATE_KEY", "do-not-pass"), ("PROJECT_TOKEN", "do-not-pass")];
    let out = codehost(&dir, &root, &registry(), &["open", "--print", "--anon", "o/r"], &secrets);
    assert_eq!(text(&out.stdout), "[codehost] https://codehost.dev/github.com/o/r\n", "{}", text(&out.stderr));
    let record = wait_for(&seen, |text| text.ends_with('}'));
    assert!(record.contains("\"npm_config_registry\""), "{record}");
    assert!(record.contains("\"XDG_CACHE_HOME\""), "{record}");
    for (name, _) in secrets {
        assert!(!record.contains(&format!("\"{name}\"")), "{name} reached the check: {record}");
    }
    let cwd = record.split("\"cwd\":\"").nth(1).and_then(|rest| rest.split('"').next()).unwrap_or("");
    let state_dir = std::fs::canonicalize(dir.join("cache").join("codehost")).unwrap();
    assert_eq!(Path::new(cwd), state_dir, "it starts in the state directory");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The programs the binary starts inherit what the `.env` files set, so they
/// are told which of it steers an update and is not the user's (`UPDATES_ENV`,
/// as updates.mjs has it in the JavaScript); a command handed back gets the
/// environment as the binary did.
#[test]
fn what_a_dotenv_file_set_is_marked_for_the_programs_started() {
    let dir = scratch("marked");
    let root = dir.join("package");
    std::fs::create_dir_all(root.join("src").join("cli")).unwrap();
    package_at(&root);
    let entry = "console.log(`the JavaScript got ${process.env.UPDATES_ENV}`);\n";
    std::fs::write(root.join("src").join("cli").join("index.ts"), entry).unwrap();
    // A git first on PATH that records the variable.
    let (bin, log) = (dir.join("fake-bin"), dir.join("git.log"));
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("git"), format!("#!/bin/sh\necho \"${{UPDATES_ENV-unset}}\" > '{}'\nexit 1\n", log.display())).unwrap();
    std::fs::set_permissions(bin.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap_or_default());
    let cwd = dir.join("cwd");
    std::fs::create_dir_all(&cwd).unwrap();
    let off = ("CODEHOST_NO_SELF_UPDATE", "1");
    let inherited = ("UPDATES_ENV", "-https_proxy");
    let proxy = ("https_proxy", "http://127.0.0.1:1");

    let file = "npm_config_registry=http://127.0.0.1:1/\n";
    for (dotenv, extra, git_gets, javascript_gets) in [
        ("FOO=1\n", &[][..], "unset", ""),
        (file, &[], "-npm_config_registry", "undefined"),
        ("CODEHOST_UPDATES=auto\n", &[], "-CODEHOST_UPDATES", ""),
        // The file cannot name the marks itself: then nothing is surely the user's.
        ("UPDATES_ENV=-HOME\n", &[], "?HOME ?LOCALAPPDATA ?PATH ?XDG_CACHE_HOME", ""),
        // What the process that started this one said stays.
        ("FOO=1\n", &[inherited, proxy], "-https_proxy", ""),
        (file, &[inherited, proxy], "-https_proxy -npm_config_registry", "-https_proxy"),
    ] {
        std::fs::write(cwd.join(".env"), dotenv).unwrap();
        let extra: Vec<_> = [&[("PATH", path.as_str()), off][..], extra].concat();
        let _ = std::fs::remove_file(&log);
        let out = codehost(&dir, &root, "", &["open", "--print", "--anon"], &extra);
        assert!(!text(&out.stderr).contains("handed back"), "{dotenv}: {}", text(&out.stderr));
        let mut got: Vec<_> = std::fs::read_to_string(&log).unwrap().split_whitespace().map(str::to_string).collect();
        got.sort();
        assert_eq!(got.join(" "), git_gets, "{dotenv}");
        // Handed back once the file was loaded, since it would choose the registry.
        if dotenv == file {
            let out = codehost(&dir, &root, "", &["upgrade", "--check"], &extra);
            assert_eq!(text(&out.stdout), format!("the JavaScript got {javascript_gets}\n"), "{dotenv}: {}", text(&out.stderr));
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
}
