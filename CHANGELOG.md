## [0.42.3](https://github.com/snomiao/codehost/compare/v0.42.2...v0.42.3) (2026-12-26)


### Bug Fixes

* use trusted settings for updates with template v9 ([#21](https://github.com/snomiao/codehost/issues/21)) ([57f63aa](https://github.com/snomiao/codehost/commit/57f63aa6ec715bf9b2cf9d9094f375cc8f0f4513))

## [0.42.2](https://github.com/snomiao/codehost/compare/v0.42.1...v0.42.2) (2026-12-25)


### Bug Fixes

* a .env never chooses where a daemon's updates come from (updates template v6) ([#20](https://github.com/snomiao/codehost/issues/20)) ([3c7fffb](https://github.com/snomiao/codehost/commit/3c7fffbecf11112d939004d2fb36649b053ba603))

## [0.42.1](https://github.com/snomiao/codehost/compare/v0.42.0...v0.42.1) (2026-12-25)


### Bug Fixes

* a .env no longer chooses where updates come from; verify the published binary on Windows ([#19](https://github.com/snomiao/codehost/issues/19)) ([6c84217](https://github.com/snomiao/codehost/commit/6c8421761994295a6361e6075be777203135811a))

# [0.42.0](https://github.com/snomiao/codehost/compare/v0.41.2...v0.42.0) (2026-12-24)


### Features

* **rs:** load .env files as bun does, answer on Windows, open the browser ([#18](https://github.com/snomiao/codehost/issues/18)) ([b784395](https://github.com/snomiao/codehost/commit/b7843951e94732d5f1688126b90769add733e5f4))

## [0.41.2](https://github.com/snomiao/codehost/compare/v0.41.1...v0.41.2) (2026-12-11)


### Bug Fixes

* take the updates template v4 ([b11d6ac](https://github.com/snomiao/codehost/commit/b11d6ac344b0e7091b29e1191de16d6f42ff0698)), closes [snomiao/rustify#100](https://github.com/snomiao/rustify/issues/100)

## [0.41.1](https://github.com/snomiao/codehost/compare/v0.41.0...v0.41.1) (2026-12-11)


### Bug Fixes

* take the updates template v3 ([5654198](https://github.com/snomiao/codehost/commit/565419837df5b54d789c490ed6bb31dce23ab98c)), closes [snomiao/rustify#99](https://github.com/snomiao/rustify/issues/99)

# [0.41.0](https://github.com/snomiao/codehost/compare/v0.40.2...v0.41.0) (2026-12-11)


### Features

* codehost updates itself, running daemons check daily, and `codehost upgrade` ([fcdb0e1](https://github.com/snomiao/codehost/commit/fcdb0e1f37c9da03c4fd726b053592dde6b25fc9))
* daemons send their version; codehost.dev shows it; the room can refuse old daemons ([9d71367](https://github.com/snomiao/codehost/commit/9d713672b8912559e7019fd33264e8863f8fe5b6))

## [0.40.2](https://github.com/snomiao/codehost/compare/v0.40.1...v0.40.2) (2026-12-10)


### Bug Fixes

* ch and codehost on a machine with node and no bun ([1cb5425](https://github.com/snomiao/codehost/commit/1cb5425cf9bec871dbe73228b4b60fa31019cf54))

## [0.40.1](https://github.com/snomiao/codehost/compare/v0.40.0...v0.40.1) (2026-12-05)


### Performance Improvements

* codehost and ch are a native binary when installed from npm ([#12](https://github.com/snomiao/codehost/issues/12)) ([53482a6](https://github.com/snomiao/codehost/commit/53482a6c4120f53f52277d9d7680b46797b731e3))

# [0.40.0](https://github.com/snomiao/codehost/compare/v0.39.0...v0.40.0) (2026-08-06)


### Features

* **provision:** extract the provision core into @snomiao/ws-provision ([4472f31](https://github.com/snomiao/codehost/commit/4472f319ee0a7f851e99bc1fa738e351463a1a8c))

# [0.39.0](https://github.com/snomiao/codehost/compare/v0.38.0...v0.39.0) (2026-08-06)


### Features

* **provision:** re-export the git-auth probes/hints for library consumers ([6368886](https://github.com/snomiao/codehost/commit/6368886bbf1a06e95c7c2c51c952150b41d4727e))

# [0.38.0](https://github.com/snomiao/codehost/compare/v0.37.0...v0.38.0) (2026-08-06)


### Features

* **onboarding:** diagnose missing GitHub auth instead of hanging or lying ([7a974ad](https://github.com/snomiao/codehost/commit/7a974ad2507b23a431fe3be9c35be79ae6609670))

# [0.37.0](https://github.com/snomiao/codehost/compare/v0.36.0...v0.37.0) (2026-08-06)


### Features

* **web:** present rooms as Hosts, disambiguating name collisions minimally ([7490ad4](https://github.com/snomiao/codehost/commit/7490ad4926aee0afc0f61ca13b95d27104f7160e))

# [0.36.0](https://github.com/snomiao/codehost/compare/v0.35.3...v0.36.0) (2026-08-06)


### Features

* **web:** name room chips after their servers, hide the room tag when single-room ([463a076](https://github.com/snomiao/codehost/commit/463a07680bcc83a382673850fd5283ee084d3466))

## [0.35.3](https://github.com/snomiao/codehost/compare/v0.35.2...v0.35.3) (2026-08-06)


### Bug Fixes

* **daemon:** install the oxmgr login service before starting, not after ([d5d0d29](https://github.com/snomiao/codehost/commit/d5d0d29fd821fcd9cfff3e5187d6b242bde352e5))

## [0.35.2](https://github.com/snomiao/codehost/compare/v0.35.1...v0.35.2) (2026-08-05)


### Bug Fixes

* **daemon:** pass propagated flags as --flag=value so a leading-dash token works ([652bd66](https://github.com/snomiao/codehost/commit/652bd66b0aa746a78fc8b8b1a8c375f6b4d3c48a))

## [0.35.1](https://github.com/snomiao/codehost/compare/v0.35.0...v0.35.1) (2026-07-29)


### Bug Fixes

* **web:** bound the background preview dial so it can't wedge Connect ([2a0bd9e](https://github.com/snomiao/codehost/commit/2a0bd9ec8e187d4a3a73dfafef152d0490415fd6))

# [0.35.0](https://github.com/snomiao/codehost/compare/v0.34.0...v0.35.0) (2026-07-29)


### Features

* **links:** put the git host and machine in the path ([e0498f6](https://github.com/snomiao/codehost/commit/e0498f629272e5adb3049d042603e54f2dc56f61))

# [0.34.0](https://github.com/snomiao/codehost/compare/v0.33.0...v0.34.0) (2026-07-13)


### Features

* **preview:** WebSocket over the preview tunnel (Vite HMR) ([#8](https://github.com/snomiao/codehost/issues/8)) ([a15852c](https://github.com/snomiao/codehost/commit/a15852cb98175a7b62ab4667e030b7cf9ba4d6f4))

# [0.33.0](https://github.com/snomiao/codehost/compare/v0.32.0...v0.33.0) (2026-07-13)


### Features

* **plugins:** preview plugin — proxy /__codehost/port/<PORT>/* to a local port ([#7](https://github.com/snomiao/codehost/issues/7)) ([bb536db](https://github.com/snomiao/codehost/commit/bb536db07d575e63986e63260a7ed0b1b8a88c46))

# [0.32.0](https://github.com/snomiao/codehost/compare/v0.31.0...v0.32.0) (2026-07-12)


### Features

* **tunnel:** extract transport-agnostic tunnel protocol package ([#6](https://github.com/snomiao/codehost/issues/6)) ([efea619](https://github.com/snomiao/codehost/commit/efea6196e9dc53733c047d2662029ad2745dcd71))

# [0.31.0](https://github.com/snomiao/codehost/compare/v0.30.1...v0.31.0) (2026-07-08)


### Features

* pin a repo deep link to one machine via ?machine=<hostname> ([7d24471](https://github.com/snomiao/codehost/commit/7d2447160e16e610a5d0799c380209e00fdf4bba))

## [0.30.1](https://github.com/snomiao/codehost/compare/v0.30.0...v0.30.1) (2026-07-08)


### Bug Fixes

* **web:** restore exact-checkout deep-link resolution via previewMeta ([c141f14](https://github.com/snomiao/codehost/commit/c141f1404cef5d18f39e378cb628fa4a144be769))

# [0.30.0](https://github.com/snomiao/codehost/compare/v0.29.1...v0.30.0) (2026-07-07)


### Features

* fetch workspace/agent lists over the tunnel instead of the CF room roster ([337f9b4](https://github.com/snomiao/codehost/commit/337f9b49813243114e6337393b1288a2aad2f68b))

## [0.29.1](https://github.com/snomiao/codehost/compare/v0.29.0...v0.29.1) (2026-07-07)


### Bug Fixes

* **worker:** trim oversized meta instead of crashing serializeAttachment ([3e22243](https://github.com/snomiao/codehost/commit/3e222433ff62439c1e1ed8506bc1849951c68dfc))

# [0.29.0](https://github.com/snomiao/codehost/compare/v0.28.0...v0.29.0) (2026-07-07)


### Features

* **web:** require explicit workspace dir on first serve/setup; add per-host repo filter ([686201b](https://github.com/snomiao/codehost/commit/686201b7492c849f8b445e212bf0ab8ee21a38cd))

# [0.28.0](https://github.com/snomiao/codehost/compare/v0.27.0...v0.28.0) (2026-07-02)


### Features

* **provision:** add reset-to-default, redaction, early-open sentinel, and opt-in folder provisioning ([c370199](https://github.com/snomiao/codehost/commit/c3701996e502646a75fcb38d8c1e11c7641733bb))

# [0.27.0](https://github.com/snomiao/codehost/compare/v0.26.0...v0.27.0) (2026-07-02)


### Features

* **web:** add per-host provisioning settings page at /host/<hostname> ([cd8d2c5](https://github.com/snomiao/codehost/commit/cd8d2c5262c73fb3631d23193ba2782c7e0d4503))

# [0.26.0](https://github.com/snomiao/codehost/compare/v0.25.0...v0.26.0) (2026-07-01)


### Features

* **provision:** forkWorktree forks clean by default; opt into WIP with wip:true ([#5](https://github.com/snomiao/codehost/issues/5)) ([5091f57](https://github.com/snomiao/codehost/commit/5091f57909c617b7c8e8a7dd07a82a567994c88c))

# [0.25.0](https://github.com/snomiao/codehost/compare/v0.24.1...v0.25.0) (2026-06-29)


### Features

* **provision:** add forkWorktree — fork a worktree's branch carrying its WIP ([#3](https://github.com/snomiao/codehost/issues/3)) ([67e6123](https://github.com/snomiao/codehost/commit/67e612376273db8e5658de2946ea50f3a29890e2))

## [0.24.1](https://github.com/snomiao/codehost/compare/v0.24.0...v0.24.1) (2026-06-29)


### Bug Fixes

* **provision:** parseSpec returns null on malformed %-encoding instead of throwing ([#2](https://github.com/snomiao/codehost/issues/2)) ([c670ceb](https://github.com/snomiao/codehost/commit/c670cebb1b5692339abec414ece2e5334b892f28))

# [0.24.0](https://github.com/snomiao/codehost/compare/v0.23.4...v0.24.0) (2026-06-27)


### Features

* **provision:** add codehost/provision — the workspace-provisioning standard ([3440454](https://github.com/snomiao/codehost/commit/34404544fa5de2cbdbc02469d248f0e5f336d937))

## [0.23.4](https://github.com/snomiao/codehost/compare/v0.23.3...v0.23.4) (2026-06-24)


### Bug Fixes

* **cli:** wire daemon layer to @snomiao/daemon-kit; typecheck with tsgo ([e18f3f9](https://github.com/snomiao/codehost/commit/e18f3f92b4098453f9c4e71228529b1d95997b25))

## [0.23.3](https://github.com/snomiao/codehost/compare/v0.23.2...v0.23.3) (2026-06-20)


### Bug Fixes

* **cli:** expand an unexpanded %USERPROFILE% in TEMP/TMP on Windows ([d258ee8](https://github.com/snomiao/codehost/commit/d258ee80131880aa5bc0b2bd283474e65c289184))
* **cli:** manage the Windows daemon with pm2 instead of oxmgr ([ebade2e](https://github.com/snomiao/codehost/commit/ebade2eb67868a6ace899bba52c47d9c64934dbb))

## [0.23.2](https://github.com/snomiao/codehost/compare/v0.23.1...v0.23.2) (2026-06-16)


### Performance Improvements

* **cli:** throttle meta pushes to the signaling room ([654ee10](https://github.com/snomiao/codehost/commit/654ee1088bc88f95ca6b57545fa477ccb77b994f))

## [0.23.1](https://github.com/snomiao/codehost/compare/v0.23.0...v0.23.1) (2026-06-16)


### Performance Improvements

* **signal:** exponential, unbounded backoff on the room sweep alarm ([fde1c43](https://github.com/snomiao/codehost/commit/fde1c43aa0dbc9274abb645ae43fc7cbd6712ee0))

# [0.23.0](https://github.com/snomiao/codehost/compare/v0.22.1...v0.23.0) (2026-06-15)


### Features

* **web:** show the serving user@host in the connected header, link the repo URL out ([a10c243](https://github.com/snomiao/codehost/commit/a10c2435d0b6b15572708696854ccf65c74a268e))

## [0.22.1](https://github.com/snomiao/codehost/compare/v0.22.0...v0.22.1) (2026-06-15)


### Bug Fixes

* **web:** stack the setup-card command rows on narrow screens ([4348ef7](https://github.com/snomiao/codehost/commit/4348ef72d766aba4254ecf693277a6064b06d333))

# [0.22.0](https://github.com/snomiao/codehost/compare/v0.21.0...v0.22.0) (2026-06-14)


### Features

* **web:** "Set up a machine" card on the home page ([c2cec58](https://github.com/snomiao/codehost/commit/c2cec580695cf759a986b18fc8fedd1494fc542f))

# [0.21.0](https://github.com/snomiao/codehost/compare/v0.20.5...v0.21.0) (2026-06-13)


### Features

* room roster, host approval/kick, `codehost open`; rename viewer→client ([f3a2a82](https://github.com/snomiao/codehost/commit/f3a2a8265aa8b1adf95ad764fb6d30d9561c6e3c))

## [0.20.5](https://github.com/snomiao/codehost/compare/v0.20.4...v0.20.5) (2026-06-12)


### Performance Improvements

* **tunnel:** dedicated bulk lane — HTTP bodies ride a second data channel so they can't HOL-block typing ([b14797b](https://github.com/snomiao/codehost/commit/b14797b5e4efb4e3f299ba9c3b78bdf360a9a064))

## [0.20.4](https://github.com/snomiao/codehost/compare/v0.20.3...v0.20.4) (2026-06-12)


### Bug Fixes

* **web:** a root card with many checkouts spans the full grid row so its links actually flow into columns ([21d65ff](https://github.com/snomiao/codehost/commit/21d65ff18a8e266a32b6e314f0de03d26cc97c4c))

## [0.20.3](https://github.com/snomiao/codehost/compare/v0.20.2...v0.20.3) (2026-06-12)


### Bug Fixes

* **web:** stop wasting wide screens — workspace cards and checkout links flow into grid columns ([3e4b41c](https://github.com/snomiao/codehost/commit/3e4b41c70f111aeff015ba1e50ae687e98d9d5eb))

## [0.20.2](https://github.com/snomiao/codehost/compare/v0.20.1...v0.20.2) (2026-06-11)


### Performance Improvements

* **tunnel:** 64KB frames, gzip passthrough, immutable-asset SW cache, event-driven backpressure; ICE path badge ([da3647c](https://github.com/snomiao/codehost/commit/da3647c96ac1e323237e4743e7f0e4b1a83f741d))

## [0.20.1](https://github.com/snomiao/codehost/compare/v0.20.0...v0.20.1) (2026-06-11)


### Bug Fixes

* **signaling:** tame the room-DO request storm; live agent titles on the sidepanel ([d39dceb](https://github.com/snomiao/codehost/commit/d39dceb2c7e3cd47dcb17f099aa8e0d37d3a7e13))

# [0.20.0](https://github.com/snomiao/codehost/compare/v0.19.0...v0.20.0) (2026-06-11)


### Features

* **web:** edit a host's .codehost config from the site — advertised as a ⚙ workspace entry ([7c97b87](https://github.com/snomiao/codehost/commit/7c97b870715d6879cee39dab286cc7b8d45f08a6))

# [0.19.0](https://github.com/snomiao/codehost/compare/v0.18.2...v0.19.0) (2026-06-11)


### Features

* **web:** GitHub-URL header/title for the open workspace; agent chips link into the agent-yes console ([83d62bc](https://github.com/snomiao/codehost/commit/83d62bc2ab3e70722f8a4f0f817541bea7cf69a2))

## [0.18.2](https://github.com/snomiao/codehost/compare/v0.18.1...v0.18.2) (2026-06-11)


### Bug Fixes

* **signaling:** recover instantly when a throttled tab wakes (visibility/focus/online) ([d459132](https://github.com/snomiao/codehost/commit/d45913267f053ee1fee062bae550cfe60a193207))

## [0.18.1](https://github.com/snomiao/codehost/compare/v0.18.0...v0.18.1) (2026-06-11)


### Bug Fixes

* **signaling:** abort connect attempts stuck in CONNECTING; guard tunnel stream enqueue ([b3ae0d1](https://github.com/snomiao/codehost/commit/b3ae0d11299a195b8d09e42355cd14a3b09b8d2f))

# [0.18.0](https://github.com/snomiao/codehost/compare/v0.17.0...v0.18.0) (2026-06-11)


### Features

* **cli:** ~/ws as the default workspace root + loud y/N confirm for serving $HOME ([aee5a20](https://github.com/snomiao/codehost/commit/aee5a207a930058472f5b2042a56904051e079a7))
* **provision:** batteries-included roots — setup auto-scaffolds .codehost/, scaffold detaches fresh clones ([625d958](https://github.com/snomiao/codehost/commit/625d9587d97b59da0bb595aa456a56d3bf920ac4))

# [0.17.0](https://github.com/snomiao/codehost/compare/v0.16.0...v0.17.0) (2026-06-11)


### Bug Fixes

* **vscode:** reject the desktop bin/code wrapper — probe serve-web support, not just --version ([e5b133d](https://github.com/snomiao/codehost/commit/e5b133d0ff38f4e1052f87c22279c7850eb98968))


### Features

* **history:** durable history via hostId + machine-preferring deep-link resolution ([1935579](https://github.com/snomiao/codehost/commit/1935579a40fb7c42f46b8f1596497dac812cdc2b))
* **host:** one daemon per host — `dev` registers with a live root daemon instead of spawning a second peer ([43051de](https://github.com/snomiao/codehost/commit/43051deaae33f647b26bdcf0facb0bac9507471f))
* **identity:** stable per-machine hostId, advertised in PeerMeta; web groups workspaces by host ([43a48a2](https://github.com/snomiao/codehost/commit/43a48a2630534c36c399f0cce294a2e96235b5fb))
* **lib:** embeddable room-client bundle for external consoles (agent-yes.com) ([fd0afd1](https://github.com/snomiao/codehost/commit/fd0afd19234816127b640c397eeac5cc7968f484))
* **plugins:** daemon plugin layer + agent-yes plugin (agents[] in meta, ay API proxy over the tunnel) ([60f77b2](https://github.com/snomiao/codehost/commit/60f77b2dbbe3b649bbc8a34982b028d5a432ddb7))
* **tree:** root daemons advertise enumerated workspaces; live meta updates; exact deep-link matching ([81493be](https://github.com/snomiao/codehost/commit/81493be6694d85110a0e9f1244bd6604875c02a2))

# [0.16.0](https://github.com/snomiao/codehost/compare/v0.15.0...v0.16.0) (2026-06-10)


### Features

* **provision:** codehost init scaffolds .codehost/ (config + setup hooks) ([b1a2e9c](https://github.com/snomiao/codehost/commit/b1a2e9c23230e09dc6a291dbcab098083bb59f4d))
* **provision:** daemon-side provision handler over the tunnel ([c297e95](https://github.com/snomiao/codehost/commit/c297e9577b3e1a65260ab105478feb63186fce46))
* **provision:** tested security core for workspace provisioning ([ca7508c](https://github.com/snomiao/codehost/commit/ca7508c48e78eb46fbf8bf42ef398360bea38f86))
* **web:** provisioning browser flow — run setup.sh on repo open, stream log ([9bd8742](https://github.com/snomiao/codehost/commit/9bd8742b143e84d386f8af138df73e57cac70e46))

# [0.15.0](https://github.com/snomiao/codehost/compare/v0.14.0...v0.15.0) (2026-06-10)


### Features

* **web:** 'open a GitHub URL' box + deepest-root repo resolution ([0d9ebec](https://github.com/snomiao/codehost/commit/0d9ebec4409430c327e2945657b6803ca704fd53))

# [0.14.0](https://github.com/snomiao/codehost/compare/v0.13.0...v0.14.0) (2026-06-10)


### Features

* **web:** always show /tree/<branch> for repo workspaces ([ad34bc2](https://github.com/snomiao/codehost/commit/ad34bc2e2e8acea98ac392b90766488c6f3b4e52))

# [0.13.0](https://github.com/snomiao/codehost/compare/v0.12.0...v0.13.0) (2026-06-09)


### Features

* **web:** host-scoped folder deep links — /host/<hostname>/<path> ([f6955ab](https://github.com/snomiao/codehost/commit/f6955ab37517f312ee780795efc503cb74ccdc36))

# [0.12.0](https://github.com/snomiao/codehost/compare/v0.11.1...v0.12.0) (2026-06-09)


### Features

* **web:** URL-driven reconnect — Forward rehydrates, auto-reconnect on drop ([8e1f186](https://github.com/snomiao/codehost/commit/8e1f186bd6611d5d56a9061fed23ed7316c735ca))

## [0.11.1](https://github.com/snomiao/codehost/compare/v0.11.0...v0.11.1) (2026-06-09)


### Bug Fixes

* **signaling:** harden reconnect backoff + log close code/duration ([a0aa1ce](https://github.com/snomiao/codehost/commit/a0aa1ce7aeae49815fc51dd272a8e08852ed55b2))

# [0.11.0](https://github.com/snomiao/codehost/compare/v0.10.0...v0.11.0) (2026-06-09)


### Features

* **web:** update URL on Connect + Back returns to the list ([7258a16](https://github.com/snomiao/codehost/commit/7258a168a0bcc1d476aab8a7f3fcd81f35ccfcb5))

# [0.10.0](https://github.com/snomiao/codehost/compare/v0.9.1...v0.10.0) (2026-06-09)


### Features

* **web:** join multiple rooms at once, merged workspace list ([de5ae61](https://github.com/snomiao/codehost/commit/de5ae610068b6f2a26792ed7d6e67d1fb5c08257))

## [0.9.1](https://github.com/snomiao/codehost/compare/v0.9.0...v0.9.1) (2026-06-08)


### Bug Fixes

* **web:** stop rendering raw room token in the input ([abf7ea5](https://github.com/snomiao/codehost/commit/abf7ea5abd96f156f178f5f5c8ddb0e31f8fdd81))

# [0.9.0](https://github.com/snomiao/codehost/compare/v0.8.0...v0.9.0) (2026-06-08)


### Features

* Windows fallback daemon via Scheduled Task (persists + auto-starts at logon) ([cd72bb7](https://github.com/snomiao/codehost/commit/cd72bb7954d05ddf093337b627bcf6b9e9003c53))

# [0.8.0](https://github.com/snomiao/codehost/compare/v0.7.1...v0.8.0) (2026-06-08)


### Features

* **web:** filterable workspace list with fake-tags (ay-ls style) ([83dff4f](https://github.com/snomiao/codehost/commit/83dff4ffb813ac93afddf6bb4118b5ffb5278c3b))

## [0.7.1](https://github.com/snomiao/codehost/compare/v0.7.0...v0.7.1) (2026-06-08)


### Bug Fixes

* ch list shows only codehost daemons, not all oxmgr processes ([e9cf4fc](https://github.com/snomiao/codehost/commit/e9cf4fca40b653c430c26eb29ba47ef9a154f089))
* kill the VS Code serve-web process tree on stop (no orphans) ([d6337f6](https://github.com/snomiao/codehost/commit/d6337f6d45bf41fb57f2d0cd28c60a70f55f62d0))

# [0.7.0](https://github.com/snomiao/codehost/compare/v0.6.0...v0.7.0) (2026-06-08)


### Features

* add 'ch' bin alias for codehost CLI ([b66983d](https://github.com/snomiao/codehost/commit/b66983dd4d56073a9b1e8257eaf858440249968a))

# [0.6.0](https://github.com/snomiao/codehost/compare/v0.5.1...v0.6.0) (2026-06-08)


### Features

* detached fallback daemon when oxmgr is unavailable ([3aeddad](https://github.com/snomiao/codehost/commit/3aeddad595a2fc65f8a65050a5cc6171f41bca8f))

## [0.5.1](https://github.com/snomiao/codehost/compare/v0.5.0...v0.5.1) (2026-06-08)


### Bug Fixes

* don't time out (and oxmgr-restart-loop) on first-run VS Code server download ([5ad1b06](https://github.com/snomiao/codehost/commit/5ad1b068668afda4d19f403286240827a0a4b9c4))
* Windows ?folder= path must be /C:/ws (file-URI form), not git-bash /c/ws ([f6d2485](https://github.com/snomiao/codehost/commit/f6d24858c943dd2b7b5f1d5a96f71468e9552140))

# [0.5.0](https://github.com/snomiao/codehost/compare/v0.4.0...v0.5.0) (2026-06-08)


### Features

* shareable workspace URLs (host-agnostic) + Share button + cross-room search ([f1db806](https://github.com/snomiao/codehost/commit/f1db806a1ec86cdc369b17ccca82057eb9526385))

# [0.4.0](https://github.com/snomiao/codehost/compare/v0.3.1...v0.4.0) (2026-06-08)


### Bug Fixes

* normalize Windows serve path to POSIX-drive form for VS Code web ([8add2d6](https://github.com/snomiao/codehost/commit/8add2d66a6b5ae765f91386f738ad38abcb90057))


### Features

* setup.sh/ps1 installer aliases + self-update to latest on serve/setup ([93a5d64](https://github.com/snomiao/codehost/commit/93a5d64170c5851ca0f488348975dae46f467b5e))

## [0.3.1](https://github.com/snomiao/codehost/compare/v0.3.0...v0.3.1) (2026-06-07)


### Bug Fixes

* add repository metadata so npm provenance publish succeeds ([e794bc2](https://github.com/snomiao/codehost/commit/e794bc2cef66276a53ca9fca9bece1a056bef703))

# [0.3.0](https://github.com/snomiao/codehost/compare/v0.2.0...v0.3.0) (2026-06-07)


### Features

* open token URL after setup/serve and auto-connect a single server ([b6183a2](https://github.com/snomiao/codehost/commit/b6183a2dc35e3e2ce1b4dffa8d4228fab377f4e3))

# [0.2.0](https://github.com/snomiao/codehost/compare/v0.1.1...v0.2.0) (2026-06-05)


### Bug Fixes

* oxmgr works under bun/bunx and on Windows (no Node, no global install) ([b339b31](https://github.com/snomiao/codehost/commit/b339b319c7147eee4e99c5abe977ace3146e41d6))
* tunnel VS Code's resource URLs via the real host, not 127.0.0.1 ([c9d22e2](https://github.com/snomiao/codehost/commit/c9d22e27946464252cd753424f0e267eb664fb93))


### Features

* `-d` enables login auto-start via oxmgr's service integration ([623e022](https://github.com/snomiao/codehost/commit/623e02291cf0d1bc4c71c0344b333e93e72783db))
* `codehost expose <port>` — tunnel any local HTTP/WS server over WebRTC ([1ec57f4](https://github.com/snomiao/codehost/commit/1ec57f4f8d221b699c8f713b2eb6f0e2187665b7))
* deep-link to a live workspace via codehost.dev/gh/<owner>/<repo>/tree/<branch> ([1567ba7](https://github.com/snomiao/codehost/commit/1567ba7e64b821d5dea989235db63c5f22d9b4c9))
* proxy VS Code's CORS-less CDN through the signaling Worker ([0a362ee](https://github.com/snomiao/codehost/commit/0a362ee0d0c3247963da72bcc3b12365711c6d4a))
