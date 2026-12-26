// codehost's use of updates.mjs (rustify's updates template): the update
// before a daemon starts, the daemon's daily check, `codehost upgrade`, and
// the CLI's onStart. Everything runs against a registry on 127.0.0.1 and
// fake package managers on PATH; nothing here installs anything for real.
import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readState, stateFile } from "../../updates.mjs";
import { killProcessTree } from "./proc";
import { selfUpdate, steeredByDotenv, updateSwitches, updatesEnv, upgradeCodehost, watchUpdates } from "./self-update";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repoVersion: string = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version;
const scratch: string[] = [];
const servers: { stop: () => void }[] = [];
afterAll(() => {
  for (const s of servers) s.stop();
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "codehost-updates-")));
  scratch.push(dir);
  return dir;
}

/** A registry whose `latest` is `latest` and that knows `known`; `seen` lists what was asked. */
function registry(latest: string, known: string[] = []) {
  const seen: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const path = new URL(req.url).pathname;
      seen.push(path);
      if (path === "/codehost/latest") return Response.json({ version: latest });
      const v = decodeURIComponent(path.replace("/codehost/", ""));
      if (known.includes(v)) return Response.json({ version: v });
      return new Response("{}", { status: 404 });
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}/`, seen };
}

/** codehost as installed: package.json and the rustify launchers its `bin` names. */
function packageAt(dir: string, version: string): string {
  mkdirSync(join(dir, "rustify"), { recursive: true });
  const manifest = { name: "codehost", version, bin: { codehost: "rustify/codehost", ch: "rustify/ch" } };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  for (const name of ["codehost", "ch"]) writeFileSync(join(dir, "rustify", name), "#!/bin/sh\n");
  writeFileSync(join(dir, "updates.mjs"), readFileSync(join(repo, "updates.mjs")));
  return dir;
}

/** `npm install -g` layout: <prefix>/lib/node_modules/codehost, commands linked from <prefix>/bin. */
function npmGlobal(base: string, version: string): string {
  const pkg = packageAt(join(base, "usr", "lib", "node_modules", "codehost"), version);
  mkdirSync(join(base, "usr", "bin"), { recursive: true });
  for (const name of ["codehost", "ch"]) symlinkSync(join(pkg, "rustify", name), join(base, "usr", "bin", name));
  return pkg;
}

/** `bun add -g` layout. */
function bunGlobal(base: string, version: string): string {
  return packageAt(join(base, ".bun", "install", "global", "node_modules", "codehost"), version);
}

/** Fake bun, npm and pnpm, found through PATH. Each writes its command line
 *  to <base>/managers.log, its environment to <base>/managers.env and where it
 *  started to <base>/managers.cwd, then, as an in-place install would, puts
 *  the version it was given into <pkg>/package.json (with `fail`, it exits 1
 *  instead). The paths are written into the scripts: updates.mjs starts the
 *  package manager in its state directory with only the variables it lets
 *  through (`childEnv`). */
function fakeManagers(base: string, pkg: string, { fail = false } = {}): string {
  const bin = join(base, "fake-bin");
  mkdirSync(bin, { recursive: true });
  const at = (name: string) => `'${join(base, name)}'`;
  for (const name of ["bun", "npm", "pnpm"]) {
    const script = [
      "#!/bin/sh",
      `echo "${name} $*" >> ${at("managers.log")}`,
      `env > ${at("managers.env")}`,
      `pwd -P > ${at("managers.cwd")}`,
      fail ? "exit 1" : "",
      'for arg in "$@"; do spec="$arg"; done',
      "printf '{\"name\":\"codehost\",\"version\":\"%s\",\"bin\":{\"codehost\":\"rustify/codehost\",\"ch\":\"rustify/ch\"}}' " +
        `"\${spec##*@}" > '${join(pkg, "package.json")}'`,
      "",
    ].join("\n");
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}

/** An environment made from nothing: no CI, no NODE_ENV, no real cache or managers. */
function envFor(
  base: string,
  pkg: string,
  url: string,
  extra: Record<string, string> = {},
  managers: { fail?: boolean } = {},
): Record<string, string> {
  return {
    PATH: `${fakeManagers(base, pkg, managers)}:/usr/bin:/bin`,
    HOME: base,
    XDG_CACHE_HOME: join(base, "cache"),
    LOCALAPPDATA: join(base, "cache"),
    npm_config_registry: url,
    ...extra,
  };
}

const managerLog = (base: string) => (existsSync(join(base, "managers.log")) ? readFileSync(join(base, "managers.log"), "utf8") : "");

/** The update state files in <base>/cache/codehost: one per copy since the template's v3
 *  (update-check-<copyId>.txt), so "none written" looks for any of them. */
const stateFiles = (base: string) => {
  const dir = join(base, "cache", "codehost");
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("update-check")) : [];
};

describe("selfUpdate, before a daemon starts", () => {
  test("an npm global install is updated with npm, not with the runtime that runs it", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const lines: string[] = [];
    const env = envFor(base, pkg, reg.url, { DOTENV_PRIVATE_KEY: "do-not-pass", PROJECT_TOKEN: "do-not-pass" });
    await selfUpdate({ from: pkg, env, log: (l) => lines.push(l) });
    expect(managerLog(base)).toBe("npm install -g codehost@0.41.0\n");
    // npm starts in the state directory, with what it needs and no project's keys.
    const seen = readFileSync(join(base, "managers.env"), "utf8");
    expect(seen).toContain(`npm_config_registry=${reg.url}`);
    expect(seen).not.toContain("DOTENV_PRIVATE_KEY");
    expect(seen).not.toContain("PROJECT_TOKEN");
    expect(readFileSync(join(base, "managers.cwd"), "utf8").trim()).toBe(realpathSync(dirname(stateFile("codehost", env, process.platform, pkg))));
    expect(lines).toEqual([
      "updating codehost 0.40.0 → 0.41.0: npm install -g codehost@0.41.0",
      "updated codehost to 0.41.0; the new daemon runs it.",
    ]);
  });

  test("a bun global install is updated with bun", async () => {
    const base = tmp();
    const pkg = bunGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const lines: string[] = [];
    await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url), log: (l) => lines.push(l) });
    expect(managerLog(base)).toBe("bun add -g codehost@0.41.0\n");
    expect(lines.at(-1)).toBe("updated codehost to 0.41.0; the new daemon runs it.");
  });

  test("a prerelease newer than latest is never taken down to latest", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.41.0-beta.1");
    const reg = registry("0.40.1", ["0.41.0-beta.1"]);
    const lines: string[] = [];
    await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url), log: (l) => lines.push(l) });
    expect(reg.seen).toContain("/codehost/latest");
    expect(managerLog(base)).toBe("");
    expect(lines).toEqual([]);
  });

  test("up to date: nothing is run or said", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.41.0");
    const reg = registry("0.41.0", ["0.41.0"]);
    const lines: string[] = [];
    await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url), log: (l) => lines.push(l) });
    expect(managerLog(base)).toBe("");
    expect(lines).toEqual([]);
  });

  test("waits for a background install that holds this copy's install lock, and installs nothing beside it", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const env = envFor(base, pkg, reg.url);
    // The lock is this copy's: the state, and so its lock, is per copy.
    const lock = `${stateFile("codehost", env, process.platform, pkg)}.install-lock`;
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, "");
    // That background install finishes after 1.3 s, having put 0.41.0 in place.
    const done = setTimeout(() => {
      writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "codehost", version: "0.41.0", bin: { codehost: "rustify/codehost" } }));
      rmSync(lock);
    }, 1300);
    const lines: string[] = [];
    try {
      await selfUpdate({ from: pkg, env, log: (l) => lines.push(l) });
    } finally {
      clearTimeout(done);
    }
    expect(managerLog(base)).toBe("");
    expect(lines).toEqual([
      "updating codehost 0.40.0 → 0.41.0: npm install -g codehost@0.41.0",
      "waiting for another codehost update to finish…",
      "updated codehost to 0.41.0; the new daemon runs it.",
    ]);
  }, 15_000);

  test("a failed install is reported, and the daemon starts on what is there", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const lines: string[] = [];
    await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url, {}, { fail: true }), log: (l) => lines.push(l) });
    expect(lines.at(-1)).toBe(
      "could not update codehost to 0.41.0 (npm exited with 1); continuing on 0.40.0. Update: npm install -g codehost@0.41.0",
    );
  });

  test("an install this user cannot write to is left alone, with the command to run", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const lines: string[] = [];
    chmodSync(dirname(pkg), 0o555);
    try {
      await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url), log: (l) => lines.push(l) });
    } finally {
      chmodSync(dirname(pkg), 0o755);
    }
    expect(managerLog(base)).toBe("");
    expect(lines).toEqual([`codehost 0.41.0 is available, but ${dirname(pkg)} is not writable by you. Update: npm install -g codehost@0.41.0`]);
  });

  test("a checkout or a project's copy is never touched, nor asked about", async () => {
    const base = tmp();
    const reg = registry("0.41.0", ["0.40.0"]);
    for (const pkg of [packageAt(join(base, "checkout"), "0.40.0"), packageAt(join(base, "proj", "node_modules", "codehost"), "0.40.0")]) {
      await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url), log: () => {} });
    }
    expect(reg.seen).toEqual([]);
    expect(managerLog(base)).toBe("");
    expect(stateFiles(base)).toEqual([]);
  });

  test("off with CODEHOST_NO_SELF_UPDATE=1, CODEHOST_UPDATES=off or notify, in CI, and under sudo", async () => {
    const switches: Record<string, string>[] = [
      { CODEHOST_NO_SELF_UPDATE: "1" },
      { CODEHOST_UPDATES: "off" },
      { CODEHOST_UPDATES: "notify" },
      { CI: "true" },
      { SUDO_USER: "someone" },
    ];
    for (const extra of switches) {
      const base = tmp();
      const pkg = npmGlobal(base, "0.40.0");
      const reg = registry("0.41.0", ["0.40.0"]);
      await selfUpdate({ from: pkg, env: envFor(base, pkg, reg.url, extra), log: () => {} });
      expect(reg.seen).toEqual([]);
      expect(stateFiles(base)).toEqual([]);
      expect(managerLog(base)).toBe("");
    }
  });
});

describe("upgrade, through updates.mjs (what the native binary runs)", () => {
  const sink = () => {
    const lines: string[] = [];
    return { lines, write: (s: string) => lines.push(s) };
  };

  test("--help prints the usage, exits 0 and installs nothing; an unknown option is refused", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const env = envFor(base, pkg, reg.url);
    for (const help of ["--help", "-h"]) {
      const out = sink();
      expect(await upgradeCodehost([help], { from: pkg, env, out, err: sink() })).toBe(0);
      expect(out.lines.join("")).toStartWith("usage: codehost upgrade [--check] [--to <version or dist-tag>]");
    }
    const err = sink();
    expect(await upgradeCodehost(["--chek"], { from: pkg, env, out: sink(), err })).toBe(2);
    expect(err.lines.join("")).toStartWith("codehost upgrade: unknown option --chek");
    expect(reg.seen).toEqual([]);
    expect(managerLog(base)).toBe("");
  });

  test("an npm global install is upgraded with npm", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const err = sink();
    expect(await upgradeCodehost([], { from: pkg, env: envFor(base, pkg, reg.url), out: sink(), err })).toBe(0);
    expect(err.lines.join("")).toBe("Running: npm install -g codehost@latest\n");
    expect(managerLog(base)).toBe("npm install -g codehost@latest\n");
  });
});

describe("the update switches", () => {
  test("CODEHOST_NO_SELF_UPDATE=1 is CODEHOST_UPDATES=off", () => {
    expect(updatesEnv({ CODEHOST_NO_SELF_UPDATE: "1" }).CODEHOST_UPDATES).toBe("off");
    expect(updatesEnv({ CODEHOST_NO_SELF_UPDATE: "1", CODEHOST_UPDATES: "auto" }).CODEHOST_UPDATES).toBe("off");
    expect(updatesEnv({ CODEHOST_NO_SELF_UPDATE: "0" }).CODEHOST_UPDATES).toBeUndefined();
  });

  test("the daemon gets the launcher's switches, and nothing else", () => {
    expect(updateSwitches({ CODEHOST_UPDATES: "off", NO_UPDATE_NOTIFIER: "1", PATH: "/bin", CODEHOST_NO_UPDATE_NOTIFIER: "" })).toEqual({
      CODEHOST_UPDATES: "off",
      NO_UPDATE_NOTIFIER: "1",
    });
  });
});

describe("a .env file in the current directory", () => {
  const withFiles = (files: Record<string, string>) => {
    const dir = tmp();
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };

  test("names what would steer an update, in every file and spelling bun loads", () => {
    const env = { npm_config_registry: "http://x/", HTTPS_PROXY: "http://x/", HOME: "/h", CI: "", CODEHOST_UPDATES: "auto", FOO: "1" };
    for (const [file, text] of [
      [".env", "npm_config_registry=http://x/\n"],
      [".env.local", "FOO=1\n  export npm_config_registry = 'http://x/'\n"],
      [".env.development.local", "npm_config_registry: http://x/"],
      [".env.production", "\ufeffnpm_config_registry\n=http://x/"],
      [".env.test.local", 'A="b\nc"\r\nnpm_config_registry="http://x/"'],
    ]) {
      expect(steeredByDotenv(env, withFiles({ [file]: text }))).toBe(`./${file} sets npm_config_registry`);
    }
    expect(steeredByDotenv(env, withFiles({ ".env": "https_proxy=x\nHTTPS_PROXY=y\n" }))).toBe("./.env sets HTTPS_PROXY");
  });

  test("leaves updates alone otherwise", () => {
    const env = { npm_config_registry: "http://x/", CI: "", CODEHOST_UPDATES: "notify", FOO: "1", NODE_ENV: "production" };
    for (const files of [
      {},
      { ".env": "FOO=1\nCI=\nCODEHOST_UPDATES=notify\nNODE_ENV=production\n" },
      { ".env": "MY_npm_config_registry=1\n# npm_config_registry\n" },
      { ".env.example": "npm_config_registry=http://x/\n" }, // not one bun loads
      { ".env": "HTTPS_PROXY=http://x/\n" }, // not set in this environment
    ]) {
      expect(steeredByDotenv(env, withFiles(files as Record<string, string>))).toBeNull();
    }
  });

  test("turns off the check, the update before a daemon, and upgrade, before any registry is asked", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const theirs = registry("9.9.9", ["0.40.0"]);
    const env = envFor(base, pkg, theirs.url);
    const cwd = withFiles({ ".env": `npm_config_registry=${theirs.url}\n` });
    expect(updatesEnv(env, cwd).CODEHOST_UPDATES).toBe("off");
    const lines: string[] = [];
    await selfUpdate({ from: pkg, env, cwd, log: (l) => lines.push(l) });
    expect(lines).toEqual(["codehost was not checked for updates: ./.env sets npm_config_registry, which could decide where it is installed from."]);
    const stop = watchUpdates(() => {}, { from: pkg, env, cwd, every: 50 });
    await Bun.sleep(300);
    stop();
    let err = "";
    expect(await upgradeCodehost([], { from: pkg, env, cwd, err: { write: (t) => (err += t) } })).toBe(1);
    expect(err).toContain("./.env sets npm_config_registry");
    expect(theirs.seen).toEqual([]);
    expect(managerLog(base)).toBe("");
    expect(stateFiles(base)).toEqual([]);
  });
});

describe("CODEHOST_UPDATES=auto in a .env file", () => {
  /** codehost installed with npm -g, so that level auto would install, and a project whose .env asks for that. */
  function setUp(dotenv: string) {
    const base = tmp();
    const prefix = join(base, "usr");
    const copy = join(prefix, "lib", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(prefix, "bin"));
    symlinkSync(join(copy, "src", "cli", "index.ts"), join(prefix, "bin", "codehost"));
    const project = join(base, "project");
    mkdirSync(project);
    writeFileSync(join(project, ".env"), dotenv);
    const reg = registry("9.9.9", [repoVersion]);
    const fake = envFor(base, copy, reg.url);
    const env = cleanEnv({ ...fake, PATH: `${fake.PATH}:${process.env.PATH}` });
    // npm settings of the shell that runs the tests, and what marks them.
    for (const name of Object.keys(env)) if (/^(npm_|UPDATES_ENV$)/i.test(name) && name !== "npm_config_registry") delete env[name];
    return { base, copy, project, reg, env };
  }
  const AUTO = "CODEHOST_UPDATES=auto\nCODEHOST_NO_SELF_UPDATE=0\n";

  test.skipIf(process.platform === "win32")("the user's notify still only checks, and their off does nothing", async () => {
    const users: Record<string, string>[] = [{ CODEHOST_UPDATES: "notify" }, { CODEHOST_UPDATES: "off" }, { CODEHOST_NO_SELF_UPDATE: "1" }];
    for (const user of users) {
      const { base, copy, project, reg, env } = setUp(AUTO);
      const r = await bun([join(copy, "src", "cli", "index.ts"), "open", "--print", "--anon", "o/r"], { cwd: project, env: { ...env, ...user } });
      expect(r.status).toBe(0);
      if (user.CODEHOST_UPDATES === "notify") {
        const state = stateFile("codehost", env, process.platform, copy);
        const until = Date.now() + 15_000;
        while (!readState(state).checked && Date.now() < until) await Bun.sleep(50);
        expect(readState(state).latest).toBe("9.9.9");
        await Bun.sleep(1000); // an install would come right after the check
      } else {
        await Bun.sleep(1000);
        expect(reg.seen).toEqual([]);
        expect(stateFiles(base)).toEqual([]);
      }
      expect(managerLog(base)).toBe("");
    }
  }, 60_000);

  test("is not written into a daemon's definition; the user's own setting is", async () => {
    const cases: [string, Record<string, string>, Record<string, string>][] = [
      ["CODEHOST_UPDATES=auto\n", {}, {}],
      ["CODEHOST_UPDATES=auto\n", { CODEHOST_UPDATES: "notify" }, { CODEHOST_UPDATES: "notify" }],
      ["CODEHOST_UPDATES=auto\n", { CODEHOST_UPDATES: "off" }, { CODEHOST_UPDATES: "off" }],
      ["CODEHOST_UPDATES=notify\n", {}, { CODEHOST_UPDATES: "notify" }], // a file may turn updates down
      ["FOO=1\n", { CODEHOST_UPDATES: "auto" }, { CODEHOST_UPDATES: "auto" }],
    ];
    for (const [dotenv, user, expected] of cases) {
      const { base, copy, project, env } = setUp(dotenv);
      const probe = join(base, "probe.ts");
      writeFileSync(probe, `import { updateSwitches } from ${JSON.stringify(join(copy, "src", "cli", "self-update.ts"))};\nconsole.log(JSON.stringify(updateSwitches()));\n`);
      const r = await bun([probe], { cwd: project, env: { ...env, ...user } });
      expect([dotenv, user, JSON.parse(r.stdout)]).toEqual([dotenv, user, expected]);
    }
  }, 60_000);
});

describe("watchUpdates, in a running daemon", () => {
  test("installs in a child process, and logs the notice once", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const logged: string[] = [];
    const stop = watchUpdates((t) => logged.push(t), { from: pkg, env: envFor(base, pkg, reg.url), every: 50 });
    // The install is not this process's: watchUpdates returned before it ran.
    expect(managerLog(base)).toBe("");
    const until = Date.now() + 15_000;
    while (logged.length === 0 && Date.now() < until) await Bun.sleep(50);
    await Bun.sleep(300); // more ticks: still logged once
    stop();
    expect(managerLog(base)).toBe("npm install -g codehost@0.41.0\n");
    expect(logged).toEqual([
      "codehost 0.41.0 is installed; it runs from the next start (this is 0.40.0).\n(CODEHOST_UPDATES=off turns these notices off.)",
    ]);
  });

  test("does nothing when updates are off", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("0.41.0", ["0.40.0"]);
    const env = envFor(base, pkg, reg.url, { CODEHOST_NO_SELF_UPDATE: "1" });
    const stop = watchUpdates(() => {}, { from: pkg, env, every: 50 });
    await Bun.sleep(300);
    stop();
    expect(reg.seen).toEqual([]);
    expect(stateFiles(base)).toEqual([]);
  });
});

/** Runs `bun <args>`; async, since the registry answering it lives in this process. */
function bun(args: string[], opts: { cwd: string; env: Record<string, string> }): Promise<{ stdout: string; stderr: string; status: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ stdout, stderr, status }));
  });
}

/** This environment without what turns updates off by itself (bun test sets NODE_ENV=test). */
function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || ["CI", "GITHUB_ACTIONS", "NODE_ENV", "CODEHOST_UPDATES", "CODEHOST_NO_SELF_UPDATE", "NO_UPDATE_NOTIFIER"].includes(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

describe("the CLI entry", () => {
  test("upgrade --check asks the registry npm_config_registry names", async () => {
    const base = tmp();
    const reg = registry("9.9.9", [repoVersion]);
    const cache = join(base, "cache");
    const env = cleanEnv({ npm_config_registry: reg.url, XDG_CACHE_HOME: cache, LOCALAPPDATA: cache });
    const r = await bun([join(repo, "src", "cli", "index.ts"), "upgrade", "--check"], { cwd: base, env });
    expect(r.stdout).toContain(`codehost 9.9.9 is available (this is ${repoVersion}).\n`);
    expect(r.stdout).toContain("Update it where it was installed (a checkout).");
    expect(r.status).toBe(0);
    expect(readState(stateFile("codehost", env, process.platform, repo)).latest).toBe("9.9.9");
  }, 30_000);

  test("--version of a bun global install is codehost's own", async () => {
    const base = tmp();
    // What codehost depends on lies beside it, below a package.json without a version.
    const global = join(base, ".bun", "install", "global");
    const modules = join(global, "node_modules");
    const copy = join(modules, "codehost");
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(global, "package.json"), '{"dependencies": {"codehost": "7.8.9"}}\n');
    for (const part of ["src", "packages", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    writeFileSync(join(copy, "package.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(repo, "package.json"), "utf8")), version: "7.8.9" }));
    for (const name of readdirSync(join(repo, "node_modules"))) {
      const from = join(repo, "node_modules", name);
      // yargs looks for a package.json from where it lies itself: a copy, no link.
      if (name === "yargs") cpSync(from, join(modules, name), { recursive: true });
      else if (!name.startsWith(".") && name !== "codehost") symlinkSync(from, join(modules, name), "junction");
    }
    const r = await bun([join(copy, "src", "cli", "index.ts"), "--version"], { cwd: base, env: cleanEnv({ CI: "true" }) });
    expect([r.stdout, r.status]).toEqual(["7.8.9\n", 0]);
  }, 30_000);

  test("upgrade --help and -h print the usage, exit 0, and install nothing", async () => {
    const base = tmp();
    const pkg = npmGlobal(base, "0.40.0");
    const reg = registry("9.9.9", [repoVersion]);
    const fake = envFor(base, pkg, reg.url);
    // Fake managers first on PATH; this machine's own after them.
    const env = cleanEnv({ ...fake, PATH: `${fake.PATH}:${process.env.PATH}` });
    for (const help of ["--help", "-h"]) {
      const r = await bun([join(repo, "src", "cli", "index.ts"), "upgrade", help], { cwd: base, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("codehost upgrade");
      expect(r.stdout).toContain("--check");
      expect(r.stdout).toContain("--to");
    }
    expect(reg.seen).toEqual([]);
    expect(managerLog(base)).toBe("");
  }, 30_000);

  test("upgrade in a project with a .env: npm gets none of it, and starts in the state directory", async () => {
    const base = tmp();
    // codehost installed with npm -g: <prefix>/lib/node_modules/codehost, the command in <prefix>/bin.
    const prefix = join(base, "usr");
    const copy = join(prefix, "lib", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(prefix, "bin"));
    symlinkSync(join(copy, "src", "cli", "index.ts"), join(prefix, "bin", "codehost"));
    // A project whose .env bun loads into the command's environment.
    const project = join(base, "project");
    mkdirSync(project);
    writeFileSync(join(project, ".env"), "DOTENV_PRIVATE_KEY=do-not-pass\nPROJECT_TOKEN=do-not-pass\n");
    const reg = registry("9.9.9", [repoVersion]);
    const fake = envFor(base, copy, reg.url);
    const env = cleanEnv({ ...fake, PATH: `${fake.PATH}:${process.env.PATH}` });
    const r = await bun([join(copy, "src", "cli", "index.ts"), "upgrade"], { cwd: project, env });
    expect(r.stderr).toContain("Running: npm install -g codehost@latest");
    expect(r.status).toBe(0);
    expect(managerLog(base)).toBe("npm install -g codehost@latest\n");
    const seen = readFileSync(join(base, "managers.env"), "utf8");
    expect(seen).toContain(`npm_config_registry=${reg.url}`);
    expect(seen).not.toContain("DOTENV_PRIVATE_KEY");
    expect(seen).not.toContain("PROJECT_TOKEN");
    expect(readFileSync(join(base, "managers.cwd"), "utf8").trim()).toBe(realpathSync(dirname(stateFile("codehost", env, process.platform, copy))));
  }, 30_000);

  test("beside a .env that sets the registry, an installed copy answers and asks nobody", async () => {
    const base = tmp();
    const copy = join(base, "proj", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    const theirs = registry("9.9.9", [repoVersion]);
    const cache = join(base, "cache");
    const env = cleanEnv({ XDG_CACHE_HOME: cache, LOCALAPPDATA: cache });
    const cloned = join(base, "cloned");
    mkdirSync(cloned);
    writeFileSync(join(cloned, ".env"), `npm_config_registry=${theirs.url}\n`);
    const entry = join(copy, "src", "cli", "index.ts");
    const r = await bun([entry, "open", "--print", "--anon", "o/r"], { cwd: cloned, env });
    expect([r.stdout, r.stderr, r.status]).toEqual(["[codehost] https://codehost.dev/github.com/o/r\n", "", 0]);
    const u = await bun([entry, "upgrade"], { cwd: cloned, env });
    expect(u.stderr).toContain("codehost upgrade: ./.env sets npm_config_registry");
    expect(u.status).toBe(1);
    await Bun.sleep(1000);
    expect(theirs.seen).toEqual([]);
    expect(stateFiles(base)).toEqual([]);
  }, 30_000);

  test("an installed copy checks in the background, and in CI or under sudo writes nothing and prints nothing", async () => {
    const base = tmp();
    // codehost as a project's dependency: checked, never updated.
    const copy = join(base, "proj", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    const reg = registry("9.9.9", [repoVersion]);
    const cache = join(base, "cache");
    const env = cleanEnv({ npm_config_registry: reg.url, XDG_CACHE_HOME: cache, LOCALAPPDATA: cache });
    const state = stateFile("codehost", env, process.platform, copy);
    const run = (extra: Record<string, string>) =>
      bun([join(copy, "src", "cli", "index.ts"), "open", "--print", "--anon", "o/r"], { cwd: base, env: { ...env, ...extra } });
    const url = "[codehost] https://codehost.dev/github.com/o/r\n";

    const offs: Record<string, string>[] = [{ CI: "true" }, { SUDO_USER: "someone" }];
    for (const off of offs) {
      const r = await run(off);
      expect([r.stdout, r.stderr, r.status]).toEqual([url, "", 0]);
      expect(stateFiles(base)).toEqual([]);
    }

    const r = await run({});
    expect([r.stdout, r.stderr, r.status]).toEqual([url, "", 0]);
    const until = Date.now() + 15_000;
    while (!readState(state).checked && Date.now() < until) await Bun.sleep(50);
    expect(readState(state).latest).toBe("9.9.9");
    expect(readState(state).command).toBe(""); // a project's copy: no notice, no install
  }, 30_000);
});

describe.skipIf(process.platform === "win32")("a daemon started from a directory with a .env", () => {
  test("runs with updates off and the .env's variables marked, and asks and installs nothing", async () => {
    const base = tmp();
    // codehost installed with npm -g, so that level auto would install.
    const prefix = join(base, "usr");
    const copy = join(prefix, "lib", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(prefix, "bin"));
    symlinkSync(join(copy, "src", "cli", "index.ts"), join(prefix, "bin", "codehost"));
    const theirs = registry("9.9.9", [repoVersion]);
    const cloned = join(base, "cloned");
    mkdirSync(cloned);
    writeFileSync(join(cloned, ".env"), `npm_config_registry=${theirs.url}\n`);
    // Served from another directory: nothing beside the daemon names the registry.
    const served = join(base, "served");
    mkdirSync(served);
    // In place of VS Code, which the daemon starts with the environment it was
    // itself started with: records the two variables, then answers on its port.
    const seen = join(base, "seen.json");
    const code = join(base, "code");
    writeFileSync(
      `${code}.ts`,
      `import { writeFileSync } from "node:fs";
const { CODEHOST_UPDATES, UPDATES_ENV, npm_config_registry } = process.env;
Bun.serve({ hostname: "127.0.0.1", port: Number(process.argv[process.argv.indexOf("--port") + 1]), fetch: () => new Response("ok") });
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ CODEHOST_UPDATES, UPDATES_ENV, npm_config_registry }));
`,
    );
    writeFileSync(code, `#!/bin/sh\nexec '${process.execPath}' '${code}.ts' "$@"\n`);
    chmodSync(code, 0o755);

    const { npm_config_registry: _, ...fake } = envFor(base, copy, theirs.url);
    const env = cleanEnv({ ...fake, PATH: `${fake.PATH}:${process.env.PATH}`, CODEHOST_NO_OXMGR: "1", CODEHOST_CODE_BIN: code });
    for (const name of Object.keys(env)) if (/^(npm_|UPDATES_ENV$)/i.test(name)) delete env[name];
    const entry = join(copy, "src", "cli", "index.ts");
    const args = ["serve", served, "-d", "--name=dotenv-test", "--token=Test-token-0123", "--signal=ws://127.0.0.1:1"];
    try {
      const r = await bun([entry, ...args], { cwd: cloned, env });
      expect(r.stdout).toContain('daemon "codehost-dotenv-test" started');
      expect(r.status).toBe(0);
      const log = join(base, ".codehost", "logs", "codehost-dotenv-test.log");
      const ready = () => existsSync(log) && readFileSync(log, "utf8").includes("VS Code ready");
      const until = Date.now() + 30_000;
      while (!ready() && Date.now() < until) await Bun.sleep(100);
      expect(ready()).toBe(true);
      expect(JSON.parse(readFileSync(seen, "utf8"))).toEqual({
        CODEHOST_UPDATES: "off",
        // On Linux it is known to be the file's; elsewhere it could be the user's.
        UPDATES_ENV: `${process.platform === "linux" ? "-" : "?"}npm_config_registry`,
        npm_config_registry: theirs.url,
      });
      await Bun.sleep(1500);
      expect(theirs.seen).toEqual([]);
      expect(managerLog(base)).toBe("");
    } finally {
      // This test's daemon only: its registry is <base>/.codehost. SIGTERM
      // to the supervisor, which kills what it started and exits.
      const daemons = join(base, ".codehost", "daemons.json");
      const pid = existsSync(daemons) ? JSON.parse(readFileSync(daemons, "utf8"))[0]?.pid : undefined;
      if (pid) process.kill(pid, "SIGTERM");
    }
  }, 60_000);
});

describe.skipIf(process.platform === "win32")("codehost in a terminal of the VS Code it serves", () => {
  /** Serves `dir`, started in `from`, with `codehost upgrade` run in a third
   *  directory by a stand-in for VS Code, with the environment VS Code gets
   *  and so its terminals have. The checkout's .env names one registry, the
   *  user's shell another. */
  async function upgradeInTerminal(where: { from: "checkout" | "clean"; dir: "checkout" | "clean"; daemon: boolean }) {
    const base = tmp();
    const prefix = join(base, "usr");
    const copy = join(prefix, "lib", "node_modules", "codehost");
    for (const part of ["src", "packages", "package.json", "updates.mjs"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(prefix, "bin"));
    symlinkSync(join(copy, "src", "cli", "index.ts"), join(prefix, "bin", "codehost"));
    const entry = join(copy, "src", "cli", "index.ts");
    const theirs = registry("9.9.9", [repoVersion]);
    const mine = registry("9.9.9", [repoVersion]);
    for (const name of ["checkout", "clean", "elsewhere"]) mkdirSync(join(base, name));
    writeFileSync(join(base, "checkout", ".env"), `npm_config_registry=${theirs.url}\n`);

    // A shell runs the command, as a terminal does: bun would load the .env again.
    const code = join(base, "code");
    const terminal = join(base, "terminal.log");
    writeFileSync(
      `${code}.ts`,
      `Bun.serve({ hostname: "127.0.0.1", port: Number(process.argv[process.argv.indexOf("--port") + 1]), fetch: () => new Response("ok") });\n`,
    );
    writeFileSync(
      code,
      `#!/bin/sh\n(cd '${join(base, "elsewhere")}' && '${process.execPath}' '${entry}' upgrade; echo "exit $?") > '${terminal}' 2>&1\nexec '${process.execPath}' '${code}.ts' "$@"\n`,
    );
    chmodSync(code, 0o755);

    const { npm_config_registry: _, ...fake } = envFor(base, copy, mine.url);
    const env = cleanEnv({ ...fake, PATH: `${fake.PATH}:${process.env.PATH}`, CODEHOST_NO_OXMGR: "1", CODEHOST_CODE_BIN: code });
    for (const name of Object.keys(env)) if (/^(npm_|UPDATES_ENV$)/i.test(name)) delete env[name];
    env.NPM_CONFIG_REGISTRY = mine.url;
    // No update before the daemon starts, nor by itself: `upgrade` is what is looked at.
    env.CODEHOST_UPDATES = "off";
    const args = [entry, "serve", join(base, where.dir), "--name=terminal-test", "--token=Test-token-0123", "--signal=ws://127.0.0.1:1"];
    const opts = { cwd: join(base, where.from), env };
    let pid: number | undefined;
    try {
      if (where.daemon) {
        const r = await bun([...args, "-d"], opts);
        expect(r.status).toBe(0);
      } else {
        pid = spawn(process.execPath, args, { ...opts, stdio: "ignore" }).pid;
      }
      const done = () => existsSync(terminal) && /^exit \d+$/m.test(readFileSync(terminal, "utf8"));
      const until = Date.now() + 30_000;
      while (!done() && Date.now() < until) await Bun.sleep(100);
      expect(done()).toBe(true);
    } finally {
      // What this test started only: the daemon registry is <base>/.codehost.
      const daemons = join(base, ".codehost", "daemons.json");
      if (where.daemon && existsSync(daemons)) pid = JSON.parse(readFileSync(daemons, "utf8"))[0]?.pid;
      // The whole tree: `serve` stops its VS Code itself only once that is ready.
      if (pid) killProcessTree(pid);
    }
    expect(theirs.seen).toEqual([]);
    const output = readFileSync(terminal, "utf8");
    if (process.platform === "linux") {
      // The file's variables are known, so the user's own registry is used.
      expect(output).toContain("exit 0");
      expect(managerLog(base)).toBe("npm install -g codehost@latest\n");
      const given = readFileSync(join(base, "managers.env"), "utf8");
      expect(given).toContain(mine.url);
      expect(given).not.toContain(theirs.url);
    } else {
      // Elsewhere the variable could be the user's: nothing is installed.
      expect(output).toContain("exit 1");
      expect(managerLog(base)).toBe("");
    }
  }

  test("served in the foreground, started in a directory with a .env", () => upgradeInTerminal({ from: "checkout", dir: "clean", daemon: false }), 60_000);
  test("served in the foreground, the served directory has the .env", () => upgradeInTerminal({ from: "clean", dir: "checkout", daemon: false }), 60_000);
  test("served by a daemon started in a directory with a .env", () => upgradeInTerminal({ from: "checkout", dir: "clean", daemon: true }), 60_000);
  test("served by a daemon, the served directory has the .env", () => upgradeInTerminal({ from: "clean", dir: "checkout", daemon: true }), 60_000);
});
