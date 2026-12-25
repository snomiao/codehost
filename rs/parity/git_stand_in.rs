//! The git stand-in for Windows, where bun and the binary start only a
//! git.exe: what the shell script in rs/parity/run.sh does elsewhere. Built
//! by proof.sh with rustc; run.sh copies it to <TMPDIR>/shims/git.exe, with
//! git.exe.conf beside it: the real git, the directory of the logs, and
//! whether to write the environment (PARITY_GIT_ENV).
//!
//! Adds `git <arguments>` to git.log, and to git.env with the environment it
//! was given, sorted, less what the shell sets; then runs the real git and
//! ends with its exit code.

use std::io::Write;

fn append(path: String, text: &str) {
    let mut file = std::fs::OpenOptions::new().append(true).create(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn main() {
    let conf = std::env::current_exe().unwrap().with_extension("exe.conf");
    let conf = std::fs::read_to_string(conf).unwrap();
    let [git, logs, with_env] = conf.lines().collect::<Vec<_>>()[..] else { panic!("git.exe.conf: {conf}") };
    let args: Vec<String> = std::env::args_os().skip(1).map(|arg| arg.to_string_lossy().into_owned()).collect();
    let line = format!("git {}\n", args.join(" "));
    append(format!("{logs}/git.log"), &line);
    if with_env == "1" {
        let mut env: Vec<String> = std::env::vars_os()
            .map(|(name, value)| (name.to_string_lossy().into_owned(), value.to_string_lossy().into_owned()))
            .filter(|(name, _)| !name.starts_with('=') && !["PWD", "OLDPWD", "SHLVL", "_"].contains(&name.as_str()))
            .map(|(name, value)| format!("{name}={value}\n"))
            .collect();
        env.sort();
        append(format!("{logs}/git.env"), &(line + &env.concat()));
    }
    let status = std::process::Command::new(git).args(std::env::args_os().skip(1)).status().unwrap();
    std::process::exit(status.code().unwrap_or(1));
}
