// The room's version gate (P3), on a fake Durable Object state and fake
// hibernatable sockets: with MIN_DAEMON_VERSION unset nothing changes; with it
// set, a daemon below it (or without a version) is refused with the reason
// and the pages in the room are told. Runs under bun test, so it is left out
// of worker/tsconfig.json (bun's types are not the Worker's).
import { describe, expect, test } from "bun:test";
import type { PeerMeta, PeersMessage, ServerMessage } from "../src/shared/signaling";
import { Room, type RoomEnv } from "./room";

class FakeSocket {
  sent: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private att: unknown = null;
  send(text: string) {
    if (this.closed) throw new Error("closed");
    this.sent.push(JSON.parse(text));
  }
  close(code?: number, reason?: string) {
    this.closed ??= { code, reason };
  }
  serializeAttachment(value: unknown) {
    this.att = structuredClone(value);
  }
  deserializeAttachment() {
    return this.att;
  }
  /** The latest room roster this socket was sent. */
  lastPeers(): PeersMessage | undefined {
    return this.sent.filter((m): m is PeersMessage => m.type === "peers").at(-1);
  }
}

class FakeState {
  sockets: FakeSocket[] = [];
  stored = new Map<string, unknown>();
  read: string[] = [];
  storage = {
    get: async (key: string) => {
      this.read.push(key);
      return structuredClone(this.stored.get(key));
    },
    put: async (key: string, value: unknown) => {
      this.stored.set(key, structuredClone(value));
    },
    setAlarm: async () => {},
  };
  acceptWebSocket(ws: FakeSocket) {
    this.sockets.push(ws);
  }
  /** As the runtime does, a socket the room closed stays listed until the
   *  other side has closed too (that never happens here). */
  getWebSockets() {
    return this.sockets;
  }
}

function setup(env: RoomEnv = {}, state = new FakeState()) {
  const r = new Room(state as unknown as DurableObjectState, env);
  const join = async (role: "server" | "viewer", peerId: string, meta?: PeerMeta) => {
    const ws = new FakeSocket();
    state.acceptWebSocket(ws);
    await r.webSocketMessage(ws as unknown as WebSocket, JSON.stringify({ type: "hello", role, peerId, ...(meta ? { meta } : {}) }));
    return ws;
  };
  return { room: r, state, join };
}

const box = (extra: Partial<PeerMeta> = {}): PeerMeta => ({ name: "box", host: "box", user: "me", hostId: "h1", cwd: "/ws", kind: "root", ...extra });

describe("no minimum (MIN_DAEMON_VERSION unset): the room is as it was", () => {
  test("daemons with and without a version join, their meta as sent", async () => {
    const { state, join } = setup();
    const page = await join("viewer", "page", { name: "Chrome · macOS" });
    const old = await join("server", "old", box({ hostId: "h0" }));
    const current = await join("server", "new", box({ version: "0.42.0", protocol: 1 }));
    expect(old.sent[0]).toEqual({ type: "welcome", peerId: "old" });
    expect(current.sent[0]).toEqual({ type: "welcome", peerId: "new" });
    const peers = page.lastPeers()!;
    expect(peers.peers.map((p) => [p.peerId, p.meta?.version])).toEqual([
      ["page", undefined],
      ["old", undefined],
      ["new", "0.42.0"],
    ]);
    expect(peers.peers[2].meta).toEqual(box({ version: "0.42.0", protocol: 1 }));
    expect("refused" in peers).toBe(false);
    expect(state.read).not.toContain("refused");
    expect(state.stored.has("refused")).toBe(false);
  });

  test("an empty minimum, or one that is not a version, is no minimum", async () => {
    for (const MIN_DAEMON_VERSION of ["", "  ", "latest"]) {
      const { join } = setup({ MIN_DAEMON_VERSION });
      const old = await join("server", "old", box());
      expect(old.sent[0]).toEqual({ type: "welcome", peerId: "old" });
      expect(old.closed).toBeNull();
    }
  });
});

describe("a minimum (MIN_DAEMON_VERSION=0.42.0)", () => {
  test("refuses an older daemon with its version and how to update, and tells the pages", async () => {
    const { room, state, join } = setup({ MIN_DAEMON_VERSION: "0.42.0" });
    const page = await join("viewer", "page", { name: "Chrome · macOS" });
    const old = await join("server", "old", box({ version: "0.41.0", protocol: 1 }));

    expect(old.sent).toHaveLength(1);
    const refused = old.sent[0] as Extract<ServerMessage, { type: "refused" }>;
    expect(refused.type).toBe("refused");
    expect(refused.minVersion).toBe("0.42.0");
    expect(refused.reason).toStartWith("codehost 0.41.0 is older than 0.42.0, the oldest version this room accepts.");
    expect(refused.reason).toContain("bun add -g codehost@latest or npm i -g codehost@latest");
    expect(old.closed).toEqual({
      code: 4403,
      reason: "codehost 0.41.0 is older than 0.42.0, this room's minimum: update it (bun add -g or npm i -g codehost@latest)",
    });

    const peers = page.lastPeers()!;
    expect(peers.peers.map((p) => p.peerId)).toEqual(["page"]);
    expect(peers.refused).toHaveLength(1);
    expect(peers.refused![0]).toMatchObject({ peerId: "old", reason: refused.reason, meta: box({ version: "0.41.0", protocol: 1 }) });
    expect(state.stored.get("refused")).toHaveLength(1);

    // Not in the room: a signal for it goes nowhere.
    const before = old.sent.length;
    await room.webSocketMessage(page as unknown as WebSocket, JSON.stringify({ type: "signal", to: "old", data: { sdp: "x" } }));
    expect(old.sent.length).toBe(before);
  });

  test("refuses a daemon without a version: it predates them", async () => {
    const { join } = setup({ MIN_DAEMON_VERSION: "0.42.0" });
    const old = await join("server", "old", box());
    expect(old.sent[0]).toMatchObject({ type: "refused" });
    expect(old.closed?.reason).toStartWith("codehost without a version is older than 0.42.0");
  });

  test("admits the minimum and newer, and never refuses a page", async () => {
    const { join } = setup({ MIN_DAEMON_VERSION: "0.42.0" });
    for (const [peerId, version] of [
      ["a", "0.42.0"],
      ["b", "0.42.1"],
      ["c", "1.0.0"],
    ]) {
      const ws = await join("server", peerId, box({ hostId: peerId, version }));
      expect(ws.sent[0]).toEqual({ type: "welcome", peerId });
    }
    const page = await join("viewer", "page", { name: "Chrome · macOS" });
    expect(page.sent[0]).toEqual({ type: "welcome", peerId: "page" });
    expect(page.lastPeers()!.peers).toHaveLength(4);
  });

  test("the updated daemon joins, and its earlier refusal is dropped", async () => {
    const { join } = setup({ MIN_DAEMON_VERSION: "0.42.0" });
    const page = await join("viewer", "page", { name: "Chrome · macOS" });
    await join("server", "old-run", box({ version: "0.41.0" }));
    expect(page.lastPeers()!.refused).toHaveLength(1);
    const updated = await join("server", "new-run", box({ version: "0.42.0" }));
    expect(updated.sent[0]).toEqual({ type: "welcome", peerId: "new-run" });
    const peers = page.lastPeers()!;
    expect(peers.peers.map((p) => p.peerId)).toEqual(["page", "new-run"]);
    expect("refused" in peers).toBe(false);
  });

  test("refusals outlive hibernation, and go after five minutes", async () => {
    const state = new FakeState();
    await setup({ MIN_DAEMON_VERSION: "0.42.0" }, state).join("server", "old", box({ version: "0.41.0" }));

    // The room wakes as a new instance over the same storage.
    const woken = setup({ MIN_DAEMON_VERSION: "0.42.0" }, state);
    const page = await woken.join("viewer", "page", { name: "Chrome · macOS" });
    expect(page.lastPeers()!.refused?.map((r) => r.peerId)).toEqual(["old"]);

    const stale = state.stored.get("refused") as { at: number }[];
    stale[0].at = Date.now() - 6 * 60_000;
    state.stored.set("refused", stale);
    const later = setup({ MIN_DAEMON_VERSION: "0.42.0" }, state);
    const page2 = await later.join("viewer", "page2", { name: "Firefox · Linux" });
    expect("refused" in page2.lastPeers()!).toBe(false);
  });

  test("keeps only short identity fields of a refused daemon", async () => {
    const { state, join } = setup({ MIN_DAEMON_VERSION: "0.42.0" });
    await join("server", "x".repeat(200), {
      ...box({ version: "0.1.0" }),
      name: "n".repeat(1000),
      workspaces: [{ path: "/a" }],
      agents: [{ pid: 1, tool: "claude", cwd: "/a", state: "idle" }],
    });
    const [entry] = state.stored.get("refused") as { peerId: string; meta: PeerMeta }[];
    expect(entry.peerId).toHaveLength(64);
    expect(entry.meta.name).toHaveLength(200);
    expect(entry.meta.workspaces).toBeUndefined();
    expect(entry.meta.agents).toBeUndefined();
  });
});
