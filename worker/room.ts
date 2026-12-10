import {
  type ClientMessage,
  type HelloMessage,
  type PeerInfo,
  type PeerMeta,
  type RefusedPeer,
  type Role,
  type ServerMessage,
  REFUSED_CLOSE_CODE,
} from "../src/shared/signaling";
import { type Refusal, daemonRefusal, minimumVersion } from "../src/shared/version";

/** What the Room reads from the Worker's environment. */
export interface RoomEnv {
  /**
   * The oldest codehost version a daemon may join with (P3), e.g. "0.42.0".
   * A daemon below it, or one that sends no version, is refused with the
   * version and how to update. Unset, empty or not a version: every daemon
   * is admitted, as before. Set it in wrangler.jsonc `vars` (deployed on push
   * to main) or as a Worker secret (`wrangler secret put`, which survives
   * deploys).
   */
  MIN_DAEMON_VERSION?: string;
}

interface Attachment {
  peerId: string;
  role: Role;
  meta: PeerMeta | null;
  /** Wall-clock ms when this socket joined (sent `hello`); for the room roster. */
  since: number;
  /** Wall-clock ms of the last message from this socket (hello / ping / signal). */
  lastSeen: number;
}

/** How long a socket may go silent before eviction. Clients heartbeat every
 *  ~25s (HEARTBEAT_MS in signaling-client.ts); allow ~2 misses, so a crashed
 *  peer drops out within ~65s+. A hidden Chrome tab's throttled timers (1/min)
 *  must still beat STALE_MS, or background tabs churn evict/reconnect all day. */
const STALE_MS = 65_000;

/** The sweep alarm scans for dead sockets, and every firing is a billable DO
 *  request. A room with one always-on daemon never goes idle, so a fixed-cadence
 *  sweep would wake the DO forever — the dominant signaling cost. Instead the
 *  interval backs off exponentially with NO upper bound: it starts at
 *  SWEEP_MIN_MS so a just-changed room evicts promptly, doubles after every no-op
 *  sweep, and resets to the floor whenever a peer joins or a stale socket is
 *  evicted. So a long-stable room's sweep cost trends to zero — past
 *  SWEEP_STOP_MS it stops arming the alarm entirely. The trade-off: a
 *  hard-killed peer can then linger until the edge notices the dead socket or
 *  someone new joins the room (cosmetic — a graceful close still evicts
 *  immediately via webSocketClose). The interval is persisted (DO storage) so it
 *  survives hibernation between alarms. */
const SWEEP_MIN_MS = 20_000;
const SWEEP_MAX_MS = Infinity;
/** Overflow/sanity guard for the unbounded backoff: once the doubled interval
 *  passes a day, stop arming the sweep rather than hand setAlarm an ever-growing
 *  (eventually non-finite) timestamp. A peer join revives sweeping at the floor
 *  via ensureSweep, so phantom cleanup resumes whenever the room is used again. */
const SWEEP_STOP_MS = 24 * 60 * 60 * 1000;
const SWEEP_KEY = "sweepMs";

/** How long pages are told about a refused daemon after its latest attempt. A
 *  refused daemon retries about every two minutes (RECONNECT_MAX_MS in
 *  signaling-client.ts), so it stays listed while it keeps trying. */
const REFUSED_TTL_MS = 5 * 60_000;
/** At most this many refused daemons are remembered per room. */
const REFUSED_MAX = 20;
const REFUSED_KEY = "refused";

/**
 * One Durable Object instance per token-room. Holds the live WebSocket
 * connections, keeps a registry of who is present, and relays WebRTC signals
 * between peers. Uses the WebSocket Hibernation API so idle rooms cost nothing.
 */
export class Room implements DurableObject {
  private state: DurableObjectState;
  /** MIN_DAEMON_VERSION when it is a version, else null: no minimum (P3 off). */
  private minDaemonVersion: string | null;
  /** The refused daemons, as stored; null until read after a wake. */
  private refused: RefusedPeer[] | null = null;

  constructor(state: DurableObjectState, env?: RoomEnv) {
    this.state = state;
    this.minDaemonVersion = minimumVersion(env?.MIN_DAEMON_VERSION);
    if (env?.MIN_DAEMON_VERSION?.trim() && !this.minDaemonVersion) {
      console.warn(`MIN_DAEMON_VERSION=${JSON.stringify(env.MIN_DAEMON_VERSION)} is not a version: no minimum is enforced`);
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Hibernatable accept: the DO can be evicted between messages and revived
    // on the next event, with serializeAttachment surviving across hibernation.
    this.state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }

    if (msg.type === "hello") {
      // P3: a daemon older than the room's minimum is not admitted. With no
      // minimum (the default) this is null at once, and nothing below changes.
      const refusal = msg.role === "server" ? daemonRefusal(msg.meta, this.minDaemonVersion) : null;
      if (refusal) {
        await this.refuse(ws, msg, refusal);
        return;
      }
      const now = Date.now();
      const att: Attachment = {
        peerId: msg.peerId,
        role: msg.role,
        meta: msg.meta ?? null,
        since: now,
        lastSeen: now,
      };
      this.serializeAttachmentSafe(ws, att);
      this.send(ws, { type: "welcome", peerId: msg.peerId });
      if (msg.role === "server") await this.forgetRefused(msg.meta ?? null);
      await this.broadcastPeers();
      void this.ensureSweep();
      return;
    }

    if (msg.type === "ping") {
      this.touch(ws);
      return;
    }

    if (msg.type === "meta") {
      const att = this.touch(ws);
      if (!att) return; // never said hello
      att.meta = msg.meta ?? null;
      this.serializeAttachmentSafe(ws, att);
      await this.broadcastPeers();
      return;
    }

    if (msg.type === "signal") {
      const att = this.touch(ws);
      if (!att) return;
      const target = this.findByPeerId(msg.to);
      if (target) {
        this.send(target, { type: "signal", from: att.peerId, data: msg.data });
      }
      return;
    }
  }

  /** Periodic sweep: evict sockets that stopped heart-beating. Covers daemons
   *  killed with `kill -9`, whose WebSocket lingers in the room until the edge
   *  notices the dead TCP connection — otherwise they show as phantom servers. */
  async alarm(): Promise<void> {
    const now = Date.now();
    let evicted = false;
    for (const ws of this.state.getWebSockets()) {
      const att = this.attachment(ws);
      if (att && now - att.lastSeen > STALE_MS) {
        try {
          ws.close(1001, "stale");
        } catch {
          // already closing
        }
        evicted = true;
      }
    }
    if (evicted) await this.broadcastPeers();
    // Idle room: stop sweeping and let the DO hibernate.
    if (this.state.getWebSockets().length === 0) return;
    // Stable sweep -> double the interval (capped); an eviction means the room is
    // changing, so reset to the floor and stay vigilant.
    const prev = (await this.state.storage.get<number>(SWEEP_KEY)) ?? SWEEP_MIN_MS;
    const next = evicted ? SWEEP_MIN_MS : Math.min(prev * 2, SWEEP_MAX_MS);
    await this.state.storage.put(SWEEP_KEY, next);
    // Unbounded backoff: past the stop horizon, leave the alarm unset — a long
    // stable room sweeps no more. A join (ensureSweep) or eviction revives it.
    if (next <= SWEEP_STOP_MS) {
      await this.state.storage.setAlarm(now + next);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {
      // already closing
    }
    await this.broadcastPeers();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.broadcastPeers();
  }

  // ---- helpers ----

  private attachment(ws: WebSocket): Attachment | null {
    return (ws.deserializeAttachment() as Attachment | null) ?? null;
  }

  /** Refresh a socket's liveness timestamp; returns its attachment if known. */
  private touch(ws: WebSocket): Attachment | null {
    const att = this.attachment(ws);
    if (!att) return null;
    att.lastSeen = Date.now();
    ws.serializeAttachment(att);
    return att;
  }

  /** `serializeAttachment` enforces a hard ~2KB cap (Durable Object WebSocket
   *  hibernation API) and throws past it. A root daemon's `workspaces` list is
   *  the only field that scales with the served tree (100+ checkouts easily
   *  blows the budget) — so on overflow, halve it and retry rather than throw:
   *  an uncaught error here would abort `webSocketMessage` before `welcome`/
   *  `broadcastPeers` run, silently vanishing a well-behaved daemon from the
   *  room (it believes it registered; the room never learned). Last resort
   *  drops `workspaces` entirely — a peer missing that field still shows up
   *  and stays connectable, just without the checkout chip list. */
  private serializeAttachmentSafe(ws: WebSocket, att: Attachment): void {
    let candidate = att;
    for (;;) {
      try {
        ws.serializeAttachment(candidate);
        return;
      } catch {
        const meta = candidate.meta;
        const list = meta?.workspaces;
        if (!meta || !list) {
          // Nothing left to trim — give up quietly; roster/signaling for this
          // peer stays broken, but we don't crash the DO's message handler.
          return;
        }
        const workspaces = list.length > 0 ? list.slice(0, Math.ceil(list.length / 2)) : undefined;
        candidate = { ...candidate, meta: { ...meta, workspaces } };
      }
    }
  }

  /** (Re)arm the sweep at the floor cadence. Called when a peer joins: a roster
   *  change should be re-checked promptly, so reset the backoff and pull the
   *  alarm in even if a (backed-off) one is already pending. */
  private async ensureSweep(): Promise<void> {
    await this.state.storage.put(SWEEP_KEY, SWEEP_MIN_MS);
    await this.state.storage.setAlarm(Date.now() + SWEEP_MIN_MS);
  }

  private findByPeerId(peerId: string): WebSocket | null {
    for (const ws of this.state.getWebSockets()) {
      if (this.attachment(ws)?.peerId === peerId) return ws;
    }
    return null;
  }

  private peerList(): PeerInfo[] {
    const peers: PeerInfo[] = [];
    for (const ws of this.state.getWebSockets()) {
      const att = this.attachment(ws);
      if (att) peers.push({ peerId: att.peerId, role: att.role, meta: att.meta, since: att.since });
    }
    return peers;
  }

  private async broadcastPeers(): Promise<void> {
    const refused = await this.refusedPeers();
    const message: ServerMessage = {
      type: "peers",
      peers: this.peerList(),
      now: Date.now(),
      ...(refused.length > 0 ? { refused } : {}),
    };
    const payload = JSON.stringify(message);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // socket gone; will be cleaned up on close
      }
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // ignore
    }
  }

  // ---- P3: daemons below the room's minimum version ----

  /** Tells a daemon older than the room's minimum why it is not admitted,
   *  closes its socket (older daemons log the close reason), and keeps it a
   *  few minutes for the pages in the room. The socket gets no attachment, so
   *  it is in no peer list and no signal reaches it. */
  private async refuse(ws: WebSocket, hello: HelloMessage, refusal: Refusal): Promise<void> {
    this.send(ws, { type: "refused", reason: refusal.reason, minVersion: this.minDaemonVersion ?? "" });
    try {
      ws.close(REFUSED_CLOSE_CODE, refusal.close);
    } catch {
      // already closing
    }
    const peerId = String(hello.peerId).slice(0, 64);
    const entry: RefusedPeer = { peerId, meta: identity(hello.meta), reason: refusal.reason, at: Date.now() };
    const kept = (await this.refusedPeers()).filter((r) => r.peerId !== peerId);
    this.refused = [...kept, entry].slice(-REFUSED_MAX);
    await this.state.storage.put(REFUSED_KEY, this.refused);
    await this.broadcastPeers();
  }

  /** The refused daemons pages are told about: those refused in the last
   *  REFUSED_TTL_MS. Read from storage once per wake (memory goes when the
   *  room hibernates); storage is never touched while there is no minimum. */
  private async refusedPeers(): Promise<RefusedPeer[]> {
    if (!this.minDaemonVersion) return [];
    if (this.refused === null) this.refused = (await this.state.storage.get<RefusedPeer[]>(REFUSED_KEY)) ?? [];
    const now = Date.now();
    return this.refused.filter((r) => now - r.at < REFUSED_TTL_MS);
  }

  /** A daemon was admitted: the refusals of an earlier run of it (the same
   *  machine and directory, before it was updated) no longer apply. */
  private async forgetRefused(meta: PeerMeta | null): Promise<void> {
    const machine = meta?.hostId ?? meta?.host;
    if (!this.minDaemonVersion || !meta || !machine) return;
    const refused = await this.refusedPeers();
    const same = (r: RefusedPeer) => (r.meta?.hostId ?? r.meta?.host) === machine && r.meta?.cwd === meta.cwd;
    if (!refused.some(same)) return;
    this.refused = refused.filter((r) => !same(r));
    await this.state.storage.put(REFUSED_KEY, this.refused);
  }
}

/** What the page shows of a refused daemon, each field kept short: a refused
 *  peer gets no say in how much the room stores. */
function identity(meta: PeerMeta | undefined): PeerMeta | null {
  if (!meta || typeof meta !== "object") return null;
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : undefined);
  const out: PeerMeta = { name: text(meta.name) ?? "" };
  for (const key of ["host", "user", "hostId", "cwd", "repo", "branch", "version"] as const) {
    const value = text(meta[key]);
    if (value !== undefined) out[key] = value;
  }
  if (meta.kind === "repo" || meta.kind === "root") out.kind = meta.kind;
  if (typeof meta.protocol === "number") out.protocol = meta.protocol;
  return out;
}
