import { daemonName, startDaemon } from "./oxmgr";
import { selfUpdate, steeredByDotenv, updateSwitches } from "./self-update";
import { startFallbackDaemon } from "./fallback-daemon";

export interface ServeDaemonOptions {
  /** Subcommand to re-launch under oxmgr. */
  command?: "serve" | "dev" | "expose";
  /** Absolute directory to serve (also the oxmgr working dir). */
  dir: string;
  /** Positional argument for the re-launched command (defaults to `dir`); for
   *  `expose` this is the port, while `dir` stays a real cwd for oxmgr. */
  arg?: string;
  /** Room token (already validated). */
  token: string;
  /** Signaling server URL. */
  signal: string;
  /** Display name; also seeds the oxmgr process label. */
  name?: string;
  /** Fixed local VS Code port. */
  port?: number;
  /** Hostname, used as a label fallback. */
  host: string;
  /** Client admission policy ("auto" | "confirm"); propagated to the daemon. */
  approve?: string;
  /** Pre-approved client label patterns, propagated to the daemon. */
  allow?: string[];
}

export interface ServeDaemonResult {
  ok: boolean;
  /** oxmgr process name this server was registered under. */
  name: string;
}

/**
 * Launch a foreground `codehost serve` (without -d) so it survives the shell and
 * restarts on failure. Prefers oxmgr (which also adds login auto-start); when
 * oxmgr can't run here it falls back to a managed daemon instead of failing —
 * pm2 on Windows (hidden, restart + logon resurrect), a detached supervisor on
 * POSIX. Windows skips oxmgr entirely (its native binary tends to hang/fail
 * there) and goes straight to pm2. `CODEHOST_NO_OXMGR=1` forces the fallback on
 * any platform. Shared by `serve -d` and `setup`.
 */
export async function launchServeDaemon(opts: ServeDaemonOptions): Promise<ServeDaemonResult> {
  // Upgrade the global install (if that's how we're running) before spawning, so
  // the fresh daemon runs the latest code. startDaemon does delete+start, so a
  // re-launch replaces any live daemon with the updated one. Non-fatal. The
  // running daemon then checks once a day on its own (watchUpdates).
  await selfUpdate();

  const label = opts.name ?? opts.dir.split("/").pop() ?? opts.host;
  const name = daemonName(label);
  const argv = buildForegroundArgv(opts);

  // Windows skips oxmgr (its native binary hangs/fails there) and uses pm2.
  const useOxmgr = process.env.CODEHOST_NO_OXMGR !== "1" && process.platform !== "win32";
  if (useOxmgr) {
    console.log(`[codehost] starting daemon "${name}" via oxmgr`);
    // startDaemon attempts to self-heal oxmgr once; false means it's unusable here.
    // CODEHOST_UPDATES and the other update switches go with it: oxmgr gives
    // the daemon oxmgr's environment, not this one. (The POSIX fallback
    // supervisor below inherits this process's environment.)
    const ok = await startDaemon({ name, command: argv.map(quote).join(" "), cwd: opts.dir, env: updateSwitches() });
    if (ok) {
      console.log(`[codehost] daemon started. View: codehost list · Stop: codehost stop ${name}`);
      return { ok: true, name };
    }
    console.warn("[codehost] oxmgr unavailable — falling back to a managed daemon.");
  }

  // On POSIX, and with pm2, this process's environment goes to that daemon,
  // with what bun loaded from the .env files here. UPDATES_ENV, which goes with
  // it (markEnv), says which those are; this is the second guard: no updates
  // in a daemon started beside a .env that would steer them.
  if (steeredByDotenv()) process.env.CODEHOST_UPDATES = "off";
  console.log(`[codehost] starting daemon "${name}"…`);
  const ok = startFallbackDaemon({ name, argv, cwd: opts.dir });
  if (ok) {
    console.log(`[codehost] daemon "${name}" started. View: codehost list · Stop: codehost stop ${name}`);
  } else {
    console.error("[codehost] failed to start a detached daemon.");
  }
  return { ok, name };
}

/**
 * Reconstruct the exact foreground `serve` invocation (without -d) as an argv
 * array. Uses the same runtime + entry script that launched us, so it works both
 * for `bunx codehost` and local `bun src/cli/index.ts`. oxmgr takes a shell
 * string (we quote+join); the fallback spawns the argv directly.
 *
 * Exported for the regression test in daemonize.test.ts.
 */
export function buildForegroundArgv(opts: ServeDaemonOptions): string[] {
  // `--flag=value`, not `--flag value`: tokens are nanoid-style and may start
  // with "-", which yargs would otherwise parse as a cluster of short flags —
  // the value vanishes, the required --token is missing, and the daemon exits
  // printing help before oxmgr ever sees it run. Same latent trap for --name
  // (a hostname) and --allow (a pattern).
  const parts = [process.execPath, process.argv[1], opts.command ?? "serve", opts.arg ?? opts.dir, `--token=${opts.token}`, `--signal=${opts.signal}`];
  if (opts.name) parts.push(`--name=${opts.name}`);
  if (opts.port) parts.push(`--port=${opts.port}`);
  // An oxmgr-managed `dev` must stay a real daemon across restarts/reboots —
  // never collapse into register-with-the-host-daemon-and-exit (oxmgr would
  // see an instant exit and thrash).
  if ((opts.command ?? "serve") === "dev") parts.push("--standalone");
  // A backgrounded daemon has no terminal, so "confirm" can only admit clients
  // that match an --allow pattern; we still propagate it so that works.
  if (opts.approve && opts.approve !== "auto") parts.push(`--approve=${opts.approve}`);
  for (const pat of opts.allow ?? []) parts.push(`--allow=${pat}`);
  return parts;
}

function quote(s: string): string {
  return /[^A-Za-z0-9_\/:=.-]/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : s;
}
