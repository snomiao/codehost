import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DAY,
  canUpdate,
  check,
  compareVersions,
  findGlobalInstall,
  installCommand,
  level,
  packageRoot,
  passes,
  stateFile,
  updateEnv,
  upgrade,
  versionAt,
  watch,
} from "../../updates.mjs";

// How codehost keeps itself current: update level U4 with U2 for running
// daemons (https://github.com/snomiao/rustify/blob/main/docs/updates.md).
// The checks, the notice, `upgrade` and the background install are
// updates.mjs at the package root, a copy of rustify's updates template; this
// file is codehost's use of it:
//
//   - src/cli/index.ts calls onStart first: a background check at most once a
//     day, which installs a newer release (level "auto"), and the notice on
//     stderr when the command exits;
//   - `codehost upgrade` is upgradeCodehost;
//   - selfUpdate runs right before a daemon is (re)spawned, so the fresh
//     daemon runs the new code;
//   - watchUpdates keeps a daemon that runs for days told, in its log.
//
// None of it touches a checkout, an npx/bunx run or a project's copy: only a
// global install the user can write to is ever updated.

type Env = Record<string, string | undefined>;

export const PKG = "codehost";
export const TOOL = "codehost";
/** U4: install a newer release in the background. CODEHOST_UPDATES=off|notify|auto picks another. */
export const LEVEL = "auto";

/** Variables that only say whether to check, or in which language: a .env file may set them.
 *  Of CODEHOST_UPDATES updates.mjs takes only `off` and `notify` from one, never `auto`. */
const NOT_STEERING =
  /^(CI|CONTINUOUS_INTEGRATION|GITHUB_ACTIONS|GITLAB_CI|BUILDKITE|TF_BUILD|JENKINS_URL|NODE_ENV|NO_UPDATE_NOTIFIER|LANG|USER|LOGNAME|LC_.*|.*_UPDATES|.*_NO_UPDATE_NOTIFIER)$/;

/** Whether `name` decides where an update comes from or goes: a registry, a
 *  proxy, a certificate, a home or cache directory, a package manager's own. */
function steers(name: string): boolean {
  const upper = name.toUpperCase();
  return upper === "NODE_TLS_REJECT_UNAUTHORIZED" || (passes(upper) && !NOT_STEERING.test(upper));
}

/**
 * Why updates must not run from here, or null. bun puts the .env files of the
 * current directory into process.env before the program starts, and that
 * directory may be anybody's: a cloned repository's `npm_config_registry`
 * would choose where codehost is installed from. process.env does not say
 * which variables came from a file, so any that steers an update, is set, and
 * is named in a file bun may have loaded counts, also when the user had set it
 * before. The binary knows exactly which ones the files added
 * (rs/src/main.rs, `dotenv_steers`). updates.mjs (v8) has a rule of its own
 * for this, which also covers a process started from such a directory; both
 * have to allow an update.
 */
export function steeredByDotenv(env: Env = process.env, cwd: string = process.cwd()): string | null {
  let files: string[];
  try {
    files = readdirSync(cwd).filter((name) => /^\.env(\.(development|production|test))?(\.local)?$/i.test(name));
  } catch {
    return null; // bun could not list it either
  }
  const fold = (name: string) => (process.platform === "win32" ? name.toUpperCase() : name);
  const set = new Set(Object.keys(env).filter((name) => env[name] !== undefined && steers(name)).map(fold));
  for (const file of files) {
    let text: string;
    try {
      const stat = statSync(join(cwd, file));
      if (stat.isDirectory()) continue;
      // A pipe gives its text once, and bun has had it.
      if (!stat.isFile()) return `./${file} is not a regular file`;
      text = readFileSync(join(cwd, file), "latin1");
    } catch {
      continue;
    }
    // Every word that could be a key to bun's parser: more than it takes.
    for (const [, name] of text.matchAll(/(?<![\w.-])([\w.-]+)\s*[=:]/g)) {
      if (set.has(fold(name))) return `./${file} sets ${name}`;
    }
  }
  return null;
}

/** The environment the update checks read their level from: off with
 *  CODEHOST_NO_SELF_UPDATE=1, the switch of earlier releases, and where a
 *  .env file would steer them (steeredByDotenv). */
export function updatesEnv(env: Env = process.env, cwd: string = process.cwd()): Env {
  return env.CODEHOST_NO_SELF_UPDATE === "1" || steeredByDotenv(env, cwd) ? { ...env, CODEHOST_UPDATES: "off" } : env;
}

/** The variables that switch updates, as this process has them. oxmgr starts a
 *  daemon with its own environment, not the launcher's, so these are handed
 *  over explicitly: a user who turned updates off keeps them off in the daemon.
 *  An `auto` that a .env file here sets is not the user's (updateEnv): written
 *  into the daemon's definition it would look like it, so it is left out. */
export function updateSwitches(env: Env = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  const names = ["CODEHOST_UPDATES", "CODEHOST_NO_SELF_UPDATE", "CODEHOST_NO_UPDATE_NOTIFIER", "NO_UPDATE_NOTIFIER"];
  const { env: own } = updateEnv(Object.fromEntries(names.map((name) => [name, env[name]])));
  for (const name of names) {
    const value = own[name];
    if (value) out[name] = value;
  }
  return out;
}

/** This copy of codehost (`from` is a file or directory inside it) and its version. */
function self(from: string | URL = import.meta.url): { root: string | null; current: string | null } {
  const root = packageRoot(from, PKG);
  return { root, current: root ? versionAt(root) : null };
}

type Writable = { write(text: string): unknown };

/** `codehost upgrade [--check] [--to <version>]`; resolves to the exit code. */
export async function upgradeCodehost(
  args: string[],
  opts: { from?: string | URL; env?: Env; cwd?: string; out?: Writable; err?: Writable } = {},
): Promise<number> {
  const { root, current } = self(opts.from);
  const err = opts.err ?? process.stderr;
  if (!root || !current) {
    err.write("codehost upgrade: cannot find codehost's own package.json\n");
    return 1;
  }
  const steered = steeredByDotenv(opts.env, opts.cwd);
  if (steered) {
    err.write(`codehost upgrade: ${steered}, which could decide where codehost is installed from. Nothing was done; run it from another directory.\n`);
    return 1;
  }
  return upgrade({ pkg: PKG, tool: TOOL, current, root, args, env: opts.env ?? process.env, out: opts.out, err });
}

export interface SelfUpdateOptions {
  /** A file or directory inside the copy to update (default: this one). */
  from?: string | URL;
  env?: Env;
  /** Whose .env files bun has loaded (default: the current directory). */
  cwd?: string;
  fetchImpl?: typeof fetch;
  /** Where the progress lines go (default: console.log with the [codehost] prefix). */
  log?: (line: string) => void;
}

/**
 * Updates a global install to the newest release before a daemon is
 * (re)spawned (see the top of launchServeDaemon), awaited so the fresh daemon
 * runs the new code. `setup` and `serve -d` replace the managed daemon (oxmgr
 * delete + start), so this never trips oxmgr's restart policy and never drops
 * a live session. Between launches, a running daemon keeps itself told with
 * watchUpdates.
 *
 * It installs with the package manager that installed this copy (found by
 * where the copy is, not by what runs it), never to an older version than this
 * one (a prerelease newer than `latest` stays), and only into a global install
 * the user can write to. Fully non-fatal: an offline registry or a failed
 * install only logs, and the daemon starts on the version there is. Off with
 * CODEHOST_UPDATES=off or notify, or CODEHOST_NO_SELF_UPDATE=1.
 */
export async function selfUpdate(opts: SelfUpdateOptions = {}): Promise<void> {
  let env = opts.env ?? process.env;
  const say = opts.log ?? ((line: string) => console.log(`[codehost] ${line}`));
  try {
    if (env.CODEHOST_NO_SELF_UPDATE === "1" || level(TOOL, LEVEL, env) !== "auto") return;
    // From here on only the user's own registry, homes and package manager
    // settings, as check() below takes them (updates.mjs, "whose variables").
    const settled = updateEnv(env);
    const steered = steeredByDotenv(env, opts.cwd) ?? settled.blocked;
    env = settled.env;
    const { root, current } = self(opts.from);
    const install = root ? findGlobalInstall(root, env) : null;
    if (!root || !current || !install) return; // a checkout, npx/bunx, a project's copy: never touched
    if (steered) {
      say(`codehost was not checked for updates: ${steered}, which could decide where it is installed from.`);
      return;
    }

    const asked = Date.now();
    const known = await check({ pkg: PKG, tool: TOOL, current, root, env, fetchImpl: opts.fetchImpl, now: asked });
    // A check that did not reach the registry keeps the `latest` of an older one.
    if (known.checked !== String(asked)) return;
    const latest = known.latest;
    if (!latest || compareVersions(latest, current) <= 0) return; // up to date, or newer than latest
    const command = installCommand(install.manager, `${PKG}@${latest}`);
    if (!canUpdate(install)) {
      say(`codehost ${latest} is available, but ${dirname(install.root)} is not writable by you. Update: ${command}`);
      return;
    }

    say(`updating codehost ${current} → ${latest}: ${command}`);
    const now = Date.now();
    const after = await check({ pkg: PKG, tool: TOOL, current, root, env, fetchImpl: opts.fetchImpl, auto: true, now });
    // Another codehost process (a background check that this run's onStart
    // started, a daemon's) may hold this copy's install lock: let it finish
    // before the daemon is started from these files.
    await installSettled(env, root, say);
    const onDisk = versionAt(root);
    if (onDisk && compareVersions(onDisk, current) > 0) {
      say(`updated codehost to ${onDisk}; the new daemon runs it.`);
    } else if (after.installed === latest) {
      // pnpm installs a version beside the old one, which this command still runs from.
      say(`installed codehost ${latest}; run this command again to start the daemon on it (this is ${current}).`);
    } else {
      const failed = after.failed?.startsWith(`${now} `) ? ` (${after.failed.slice(String(now).length + 1)})` : "";
      say(`could not update codehost to ${latest}${failed}; continuing on ${current}. Update: ${command}`);
    }
  } catch (err) {
    say(`self-update skipped: ${(err as Error).message}`);
  }
}

/** Waits while another process holds the lock updates.mjs takes around an
 *  install of the copy at `root` (`<its state file>.install-lock`; the state is
 *  per copy), as long as the lock is not stale by updates.mjs's own rule (ten
 *  minutes) and at most five minutes. */
async function installSettled(env: Env, root: string, say: (line: string) => void): Promise<void> {
  const lock = `${stateFile(TOOL, env, process.platform, root)}.install-lock`;
  const started = Date.now();
  let told = false;
  for (;;) {
    let age: number;
    try {
      age = Date.now() - statSync(lock).mtimeMs;
    } catch {
      return; // no lock: nothing is installing
    }
    if (age >= 10 * 60_000 || Date.now() - started >= 5 * 60_000) return;
    if (!told && Date.now() - started >= 1000) {
      say("waiting for another codehost update to finish…");
      told = true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

export interface WatchOptions {
  from?: string | URL;
  env?: Env;
  cwd?: string;
  /** Between two registry checks (default a day, the schedule every codehost run shares). */
  interval?: number;
  /** Between two looks at the state (default updates.mjs's: an hour). */
  every?: number;
}

/**
 * U2 for a daemon that runs for days (`serve`, `dev`, `expose`): updates.mjs's
 * watch(). When a check is due by the shared daily schedule it starts
 * `updates.mjs check` detached (with --auto at level auto, so a newer release
 * is installed by that child, never inside the daemon), and hands each new
 * notice to `log` once, worked out for the version this daemon runs.
 *
 * It never restarts the daemon: oxmgr restarts only a daemon that fails
 * (`--restart=on-failure`), and the fallback supervisor stops on a clean exit,
 * so an installed update runs from the daemon's next launch, which the notice
 * says. Returns a function that stops it.
 */
export function watchUpdates(log: (text: string) => void, opts: WatchOptions = {}): () => void {
  return watch({
    pkg: PKG,
    tool: TOOL,
    from: opts.from ?? import.meta.url,
    level: LEVEL,
    interval: opts.interval ?? DAY,
    every: opts.every,
    onNotice: log,
    env: updatesEnv(opts.env, opts.cwd),
  });
}
