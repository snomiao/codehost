# codehost

Run VS Code on any machine and reach it from **codehost.dev** over a direct
peer-to-peer **WebRTC** connection — no public ingress, no reverse proxy, no
port forwarding. The daemon behind your NAT and the browser tab connect
directly; a tiny Cloudflare Worker only brokers the handshake.

```
 Browser (codehost.dev)                          Your machine (codehost serve)
 ┌──────────────────────────┐                    ┌──────────────────────────────┐
 │ Discovery: list servers   │                    │ codehost CLI (yargs)          │
 │ Service Worker: /vs/<id>/* │   WebRTC           │ node-datachannel peer         │
 │ ─────────────────────────▶│◀═ data channel ══▶│ HTTP/WS proxy → code serve-web │
 │ <iframe> VS Code           │                    │ in your project directory      │
 └────────────┬─────────────┘                    └───────────────┬──────────────┘y -c
              │ WebSocket (signaling)                             │ WebSocket (signaling)
              └───────────────────► Cloudflare Worker + DO ◄──────┘
                       per-token room: registry + SDP/ICE relay
```

## Quickstart

On the machine you want to edit, run the one-line installer — it installs
[Bun](https://bun.sh) if needed, the `codehost` CLI, and then `codehost setup`
(picks a token, installs VS Code, and starts a server):

```bash
# macOS / Linux
curl -fsSL https://codehost.dev/install.sh | sh

# Windows (PowerShell)
powershell -c "irm codehost.dev/install.ps1 | iex"
```

`/setup.sh` and `/setup.ps1` are aliases of the same script. Re-running it any
time **upgrades you to the latest codehost** (`bun add -g codehost@latest`), so
it doubles as the updater — and it bootstraps Bun by absolute path, so it won't
bail just because your shell hasn't picked Bun up on `PATH` yet.

Already have Bun? `bun add -g codehost && codehost setup` does the same. Or, for
a specific directory/token in one shot:

```bash
bunx codehost setup ~/my-project -t <token>
```

Then open **https://codehost.dev**, enter the token printed by `setup`, and your
server appears in the list. Click **Connect** — VS Code loads in the page,
served entirely over the peer-to-peer data channel.

> Use `setup` (not `bunx codehost serve`) for the first run: `setup` installs
> everything and self-heals the native WebRTC module that a bare `bunx` can't
> fetch on its own.

The `<token>` is a shared secret: anyone with it can see and connect to the
servers in that room, so treat it like a password. It must be **at least 12
characters, contain no whitespace, and mix at least 3 of {lowercase, uppercase,
digits, symbols}** — the CLI, the web page, and the signaling Worker all reject
weaker tokens (e.g. `Str0ng-Token-99`).

## CLI

```bash
codehost setup [dir] [-t <token>]           # token + VS Code + daemon, one shot
codehost serve [dir] -t <token> [options]   # serve a directory (default: cwd)
codehost list                                # list daemonized servers (oxmgr)
codehost stop <name>                         # stop a daemonized server
codehost update                              # fetch the latest VS Code CLI now
codehost upgrade [--check] [--to <version>]  # update codehost itself
```

**`codehost setup`** is the easy path: it reuses (or generates and saves to
`~/.codehost/config.json`) a strong room token, ensures a working VS Code,
starts the server under oxmgr, and prints the token + URL. Pass `-t` to set a
token explicitly, or `--new-token` to rotate the saved one.

**VS Code is auto-installed.** On first `serve`, codehost uses a `code` already
on your `PATH` if present; otherwise it downloads Microsoft's standalone VS Code
CLI for your OS/arch (verifying its sha256), caches it under `~/.codehost/vscode/`,
and re-checks the stable channel at most once per day. Force a refresh with
`codehost update`, or point at a specific binary with the `CODEHOST_CODE_BIN`
environment variable.

`serve` options:

| flag | default | meaning |
|------|---------|---------|
| `-t, --token` | (required) | room token shared with the codehost.dev page |
| `-d, --daemon` | `false` | run in the background under [oxmgr](https://www.npmjs.com/package/oxmgr) (auto-restart) |
| `--name` | hostname | display name shown on the page |
| `--signal` | `wss://signal.codehost.dev` | signaling server URL |
| `--port` | ephemeral | fixed port for the local `code serve-web` |

Daemon mode requires `oxmgr` (`npm i -g oxmgr`). Without `-d`, `serve` runs in
the foreground and stops on Ctrl-C.

`codehost` and `ch` are a native binary: the install picks the build for Linux,
macOS or Windows, x64 or arm64. It answers `open --print`, `init` and the token
check of `serve`, `dev` and `expose` itself, in about 20 ms instead of 200, on
all three, and `open` starting the browser on Linux and macOS. In a directory
with its own `.env` files it loads them as Bun does. Everything else goes to
the TypeScript under Bun, as before; `CODEHOST_NO_NATIVE=1` sends everything
there.

## Updates

codehost keeps a global install current by itself. A daemon gives whoever
holds the room token a shell on its machine, so an old one with a known hole
puts every machine you reach through codehost.dev at risk.

- **In the background.** At most once a day, a `codehost` command asks the npm
  registry for the latest release and installs it with the package manager
  that installed codehost (`bun add -g`, `npm install -g` or `pnpm add -g`,
  told apart by where codehost is installed). The new version runs from the
  next start. At a terminal you get a short notice on stderr, after the
  command's own output, e.g. `codehost 0.42.0 is installed; it runs from the
  next start (this is 0.41.0).`
- **Before a daemon starts.** `codehost setup` and `-d` (`serve`, `dev`,
  `expose`) update first, so the daemon they start runs the latest release.
- **While a daemon runs.** A daemon checks once a day as well and writes what
  it found to its log (`oxmgr logs <name>`). It is never restarted for an
  update, so no session is cut: an update it installed runs from its next
  launch (`codehost setup`, or the next login).
- **By hand:** `codehost upgrade` installs the latest release now,
  `codehost upgrade --check` only says whether there is one, and
  `codehost upgrade --to <version>` installs that version or dist-tag. (`ch`
  works the same; `codehost update` is the VS Code CLI's.)

A `.env` file in the current directory never chooses where updates come from:
where one sets a registry, a proxy or the like (`npm_config_registry=…`),
codehost does not check there, and `codehost upgrade` asks you to run it from
another directory. Nor does it choose for a daemon started from there, or for
codehost run in a terminal of the VS Code it serves. It cannot turn installing
on either: a `CODEHOST_UPDATES=auto` in it does not count (codehost says so
once), so your own setting holds, or the default where you have none. It can
turn updates down or off.

`CODEHOST_UPDATES=off|notify|auto` picks how far this goes: `auto` (the
default) installs, `notify` only tells you, `off` does neither. Set it in your
shell.
`CODEHOST_NO_SELF_UPDATE=1`, the switch of earlier releases, is
`CODEHOST_UPDATES=off`. `CODEHOST_NO_UPDATE_NOTIFIER` or `NO_UPDATE_NOTIFIER`
turns it all off too, and so does running in CI (`CI` set), with
`NODE_ENV=test`, or under sudo (`SUDO_USER` set), where root would write into
your cache. On Linux and macOS, `setup` and `-d` pass these switches on to the
daemon they start.

Only a global install that you can write to is ever updated. A project's own
copy (a dependency in its `package.json`), an `npx` or `bunx` run and a
checkout are never touched: there the project's lockfile decides. Each copy
keeps its own record of what it found, and `codehost upgrade` waits for an
update that is being installed in the background instead of installing beside
it.

The check and the package manager run in codehost's cache directory, with only
the variables they need (the update switches, `HOME`, `PATH` and the cache
directories, npm, bun and pnpm settings, proxies). An install also gets the
variables that your own npm configuration names, such as `${NPM_TOKEN}` in
`~/.npmrc`. Where a `.env` in the current directory sets such a token too, the
install goes on without it and says so if it fails; a variable that `~/.npmrc`
uses for more than signing in, such as `registry=${MY_REGISTRY}`, counts as a
registry does (above). A project's `.env`, which bun loads when you run codehost in that
directory, and other keys and tokens in your environment never reach them.

This follows the update levels of rustify's
[updates standard](https://github.com/snomiao/rustify/blob/main/docs/updates.md)
(U4, with U2 for daemons).

## How it works

1. **Signaling** — `worker/` is a Cloudflare Worker whose Durable Object hosts
   one room per token. Daemons register their metadata; the page lists the
   room's servers; the DO relays WebRTC offer/answer/ICE between them. STUN-only
   (no TURN yet), so strict/symmetric NATs may not connect.
2. **WebRTC** — the daemon uses `node-datachannel` (native, loaded via
   `createRequire` so it resolves under Bun); the browser uses the standard
   `RTCPeerConnection`. The browser is the offerer.
3. **Tunnel** — `code serve-web` runs on `127.0.0.1` under base path
   `/vs/<peerId>`. The browser Service Worker intercepts `/vs/<peerId>/*` and
   forwards each HTTP request to the page, which ships it over the data channel;
   the daemon (`src/cli/tunnel.ts`) replays it against the local VS Code server
   and streams the response back. VS Code's WebSockets are routed the same way
   via an injected `window.WebSocket` shim inside the iframe.

### Versions in a room

Daemons in one room update at different times, and each one gives whoever
holds the token a shell. So the room keeps track of their versions:

- Each daemon tells the room which codehost version it runs and which room
  protocol it speaks (`PeerMeta.version` and `PeerMeta.protocol`, the latter
  `ROOM_PROTOCOL` in `src/shared/signaling.ts`, raised only by an incompatible
  change). Both fields are optional, so older daemons and pages keep working.
- codehost.dev shows each server's version on its card, and marks one older
  than the newest version the page knows of (the version it was built from, or
  npm's `latest`). A server that sends no version runs a codehost from before
  this, so it is marked too.
- The signaling Worker can refuse daemons below a minimum version: set
  `MIN_DAEMON_VERSION` in `worker/wrangler.jsonc` `vars` (or as a Worker
  secret). A refused daemon's join fails with its version and how to update,
  which it writes to its log, and the page lists it under "Not admitted" with
  the same reason. Pages are never refused. Unset, as it is by default, every
  version joins as before.

After a security fix: publish it, `npm deprecate` the affected versions, then
raise `MIN_DAEMON_VERSION` so daemons on them are refused until they update.

## Development

```bash
bun install
bun run dev          # web terminal scaffold (legacy) on :5173 + :3001
bun run dev:signal   # signaling Worker locally (wrangler dev on :8787)
bun run cli -- serve . -t test --signal ws://localhost:8787   # run the daemon
bun run typecheck    # app + service worker + worker programs
bun run build        # builds dist/public (app + /sw.js)
```

In local dev the page (on `localhost`) auto-targets `ws://localhost:8787`;
override the signaling URL anytime via `localStorage["codehost.signal"]`.

### Local page at https://codehost.localhost (optional)

If you iterate on the page a lot, [portless](https://npmjs.com/package/portless)
gives the dev server a stable, port-free HTTPS URL — same-origin storage that
survives vite picking a different port, and no `:5173` to remember:

```bash
npm i -g portless
sudo portless proxy start --https   # one-time: HTTPS proxy on 443 (sudo for the port + local CA trust)
portless service install            # optional: auto-start the proxy on login
portless run                        # runs `bun run dev`, routes https://codehost.localhost → vite
```

Then open `https://codehost.localhost/#t=<your-token>`. To point the local page
at production signaling (so it sees your real daemons), set
`localStorage.setItem("codehost.signal", "wss://signal.codehost.dev")` in the
console and reload. Note a push to `main` deploys codehost.dev via CI — do the
look-and-feel QA here first, and push when it's right.

## Deploy

```bash
bun run deploy:signal   # cd worker && wrangler deploy   (Durable Object signaling)
bun run deploy:pages    # vite build && wrangler pages deploy dist/public --project-name codehost
```

The signaling Worker is bound to a `signal.` subdomain of the zone; the page is
the `codehost` Pages project on the `codehost.dev` custom domain (Cloudflare
account `SNOLAB`). After deploying the Worker the first time, add its
`signal.codehost.dev` custom-domain route (commented in `worker/wrangler.jsonc`).

## Status / limitations

- Verified live end-to-end across two networks: a daemon behind one NAT and a
  browser on `codehost.dev` (another network) connect over STUN, the VS Code
  workbench loads in the iframe, the Explorer lists the real workspace, and
  files open in the editor — all HTTP + WebSocket traffic over the data channel.
- Data-channel frames are capped at 16 KiB (the portable WebRTC limit); HTTP
  bodies and WebSocket messages larger than that are fragmented and reassembled
  (`src/shared/protocol.ts`).
- STUN-only: add Cloudflare Realtime TURN for strict/symmetric-NAT reachability.
- Token = bearer auth for now; no per-user identity yet.
