import { type PeerMeta, ROOM_PROTOCOL } from "./signaling";

// Versions of the peers in a room, by rustify's peer levels
// (https://github.com/snomiao/rustify/blob/main/docs/updates.md#peer-levels):
//
//   P1  a daemon advertises the codehost version it runs and ROOM_PROTOCOL in
//       its PeerMeta (src/cli/run-server.ts);
//   P2  the page shows each server's version and marks one older than the
//       newest it knows of (src/web/discovery.tsx);
//   P3  the room refuses a daemon older than the Worker's MIN_DAEMON_VERSION,
//       when that is set (worker/room.ts).
//
// Shared by the daemon, the page and the Worker: no imports but signaling.ts.
// A version check guards against honest daemons that are out of date, not
// against attackers: a peer can say any version, and the room token is still
// what lets it in.

/** `1.2.3`, `v1.2.3`, `1.2.3-beta.4`, `1.2.3+build`; null for anything else. */
export function parseVersion(v: string): { core: string[]; pre: string[] } | null {
  const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
  if (!m) return null;
  return { core: m[1].split("."), pre: m[2] ? m[2].split(".") : [] };
}

function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, "");
  const y = b.replace(/^0+(?=\d)/, "");
  if (x.length !== y.length) return x.length > y.length ? 1 : -1;
  return x === y ? 0 : x > y ? 1 : -1;
}

/**
 * 1 when `a` is newer than `b`, -1 when older, and 0 when they are equal or
 * either cannot be read. Semver order: numbers as numbers (of any length), a
 * prerelease before its release, build metadata ignored.
 */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < Math.max(x.core.length, y.core.length); i++) {
    const c = compareDigits(x.core[i] ?? "0", y.core[i] ?? "0");
    if (c) return c;
  }
  if (!x.pre.length && !y.pre.length) return 0;
  if (!x.pre.length) return 1;
  if (!y.pre.length) return -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) {
      const c = compareDigits(p, q);
      if (c) return c;
    } else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p > q ? 1 : -1;
  }
  return 0;
}

/** The newest of the versions given that can be read, or null. */
export function newestVersion(...versions: (string | null | undefined)[]): string | null {
  let newest: string | null = null;
  for (const v of versions) {
    if (!v || !parseVersion(v)) continue;
    if (newest === null || compareVersions(v, newest) > 0) newest = v;
  }
  return newest;
}

/** A daemon's meta as it goes to the room (P1): with the codehost version it
 *  runs (when known) and the room protocol it speaks. */
export function versioned(meta: PeerMeta, version: string | null | undefined): PeerMeta {
  return { ...meta, ...(version ? { version } : {}), protocol: ROOM_PROTOCOL };
}

/** The room's minimum from MIN_DAEMON_VERSION: null, so no minimum, when the
 *  variable is unset, empty or not a version. */
export function minimumVersion(value: string | null | undefined): string | null {
  const v = typeof value === "string" ? value.trim() : "";
  return v && parseVersion(v) ? v : null;
}

/** How a refused daemon is updated, whichever manager installed it (an old
 *  daemon may have no `codehost upgrade` yet). */
const UPDATE = "bun add -g codehost@latest or npm i -g codehost@latest";
/** A WebSocket close reason is at most 123 bytes of UTF-8. */
const CLOSE_REASON_BYTES = 123;

/** At most `max` bytes of UTF-8, cut at a character. */
function fitBytes(text: string, max: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (encoder.encode(out + ch + "…").length > max) break;
    out += ch;
  }
  return `${out}…`;
}

export interface Refusal {
  /** For the `refused` message, the daemon's log and the page. */
  reason: string;
  /** The same, short enough for the close frame, which older daemons log. */
  close: string;
}

/**
 * Why a room whose minimum is `min` refuses a daemon with `meta` (P3), or
 * null when it admits it. No minimum admits every daemon. A daemon that sends
 * no version, or one that cannot be read, predates `version` and so counts as
 * older than any minimum.
 */
export function daemonRefusal(meta: PeerMeta | null | undefined, min: string | null): Refusal | null {
  if (!min) return null;
  const version = typeof meta?.version === "string" ? meta.version.trim() : "";
  if (version && parseVersion(version) && compareVersions(version, min) >= 0) return null;
  // A peer can send any text: keep the reason short.
  const who = version ? `codehost ${version.slice(0, 40)}` : "codehost without a version";
  return {
    reason:
      `${who} is older than ${min}, the oldest version this room accepts. ` +
      `Update it with the package manager that installed it (${UPDATE}), then start the daemon again (e.g. codehost setup).`,
    close: fitBytes(`${who} is older than ${min}, this room's minimum: update it (bun add -g or npm i -g codehost@latest)`, CLOSE_REASON_BYTES),
  };
}

export interface VersionNote {
  /** e.g. "v0.42.0", "v0.41.0 · 0.42.0 is out", "old codehost, no version". */
  text: string;
  /** Older than the newest version the page knows of: mark it. */
  older: boolean;
  /** The longer story, for a tooltip. */
  title: string;
}

/**
 * How the page shows a server's version (P2), given the newest codehost
 * version it knows of (its own build, the registry's `latest`). A server that
 * sends no version runs a codehost from before versions were sent, so it is
 * older than anything the page knows of.
 */
export function versionNote(meta: PeerMeta | null | undefined, newest: string | null): VersionNote {
  const version = typeof meta?.version === "string" ? meta.version : "";
  if (!version) {
    return {
      text: "old codehost, no version",
      older: true,
      title: `This host runs a codehost from before servers told their version${newest ? `, so older than ${newest}` : ""}. Update it there (${UPDATE}) and start the daemon again.`,
    };
  }
  const older = !!newest && compareVersions(version, newest) < 0;
  return {
    text: older ? `v${version} · ${newest} is out` : `v${version}`,
    older,
    title: older
      ? `This host runs codehost ${version}; ${newest} is out. Update it there (${UPDATE}) and start the daemon again.`
      : `codehost ${version}`,
  };
}
