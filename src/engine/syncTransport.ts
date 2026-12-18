import type { DataConnection, Peer as PeerType } from "peerjs";
import type { BannerEvent, StateEnvelope } from "../types/index.ts";
import {
  getOrCreateRoomId,
  loadLastEnvelope,
  regenerateRoomId as rotateStoredRoomId,
  saveLastBanner,
  saveLastEnvelope,
  STORAGE_KEYS,
} from "./storage.ts";

export const SYNC_CHANNEL_NAME = "pubg-killrace-sync-v1";
export const PEER_ID_PREFIX = "pubg-kr-";

export type SyncMessage =
  | { type: "state"; roomId: string; envelope: StateEnvelope }
  | { type: "banner"; roomId: string; banner: BannerEvent }
  | { type: "request_state"; roomId?: string };

export type P2PConnectionState = "connecting" | "ready" | "error" | "offline";

export interface SyncStatusInfo {
  roomId: string;
  p2pState: P2PConnectionState;
  peerCount: number;
  localSyncActive: boolean;
  lastError?: string | null;
}

export class ControlSyncHost {
  private roomId: string;
  private p2pState: P2PConnectionState = "offline";
  private lastError: string | null = null;
  private localSyncActive = false;
  private channel: BroadcastChannel | null = null;
  private peer: PeerType | null = null;
  private readonly connections = new Set<DataConnection>();
  private readonly statusListeners = new Set<(status: SyncStatusInfo) => void>();
  private lastEnvelope: StateEnvelope | null = null;
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = 2500;

  constructor(initialRoomId?: string) {
    this.roomId = initialRoomId ?? getOrCreateRoomId();
  }

  getStatus(): SyncStatusInfo {
    return {
      roomId: this.roomId,
      p2pState: this.p2pState,
      peerCount: this.connections.size,
      localSyncActive: this.localSyncActive,
      lastError: this.lastError,
    };
  }

  onStatusChange(listener: (status: SyncStatusInfo) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    const snap = this.getStatus();
    for (const listener of this.statusListeners) {
      try {
        listener(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  async start(initialEnvelope?: StateEnvelope | null): Promise<void> {
    this.stopped = false;
    if (initialEnvelope) {
      this.lastEnvelope = initialEnvelope;
      saveLastEnvelope(initialEnvelope, this.roomId);
    }

    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        this.localSyncActive = true;
        this.channel.onmessage = (evt: MessageEvent<SyncMessage>) => {
          const msg = evt.data;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "request_state" && this.lastEnvelope) {
            if (!msg.roomId || msg.roomId === this.roomId) {
              this.channel?.postMessage({
                type: "state",
                roomId: this.roomId,
                envelope: this.lastEnvelope,
              } satisfies SyncMessage);
            }
          }
        };
      } catch {
        this.localSyncActive = false;
      }
    }

    this.emitStatus();
    await this.connectPeer();
  }

  private async connectPeer(): Promise<void> {
    if (this.stopped || typeof window === "undefined") return;
    this.clearReconnectTimer();
    this.destroyPeerOnly();

    this.p2pState = "connecting";
    this.emitStatus();

    try {
      const { Peer } = await import("peerjs");
      if (this.stopped) return;

      const peer = new Peer(`${PEER_ID_PREFIX}${this.roomId}`);
      this.peer = peer;

      peer.on("open", () => {
        if (this.stopped || this.peer !== peer) return;
        this.p2pState = "ready";
        this.lastError = null;
        this.retryDelayMs = 2500;
        this.emitStatus();
      });

      peer.on("connection", (conn) => {
        if (this.stopped || this.peer !== peer) {
          conn.close();
          return;
        }
        conn.on("open", () => {
          this.connections.add(conn);
          this.emitStatus();
          if (this.lastEnvelope) {
            try {
              conn.send({
                type: "state",
                roomId: this.roomId,
                envelope: this.lastEnvelope,
              } satisfies SyncMessage);
            } catch {
              // ignore send error on opening
            }
          }
        });
        conn.on("data", (raw) => {
          const msg = raw as SyncMessage;
          if (msg && msg.type === "request_state" && this.lastEnvelope && conn.open) {
            try {
              conn.send({
                type: "state",
                roomId: this.roomId,
                envelope: this.lastEnvelope,
              } satisfies SyncMessage);
            } catch {
              // ignore
            }
          }
        });
        conn.on("close", () => {
          this.connections.delete(conn);
          this.emitStatus();
        });
        conn.on("error", () => {
          this.connections.delete(conn);
          this.emitStatus();
        });
      });

      peer.on("disconnected", () => {
        if (this.stopped || this.peer !== peer) return;
        this.p2pState = "connecting";
        this.emitStatus();
        this.scheduleReconnect();
      });

      peer.on("error", (err) => {
        if (this.stopped || this.peer !== peer) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.p2pState = "error";
        this.lastError = msg;
        this.emitStatus();
        this.scheduleReconnect();
      });
    } catch (err) {
      this.p2pState = "error";
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(15000, Math.round(this.retryDelayMs * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectPeer();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private destroyPeerOnly(): void {
    for (const conn of this.connections) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  async regenerateRoomId(): Promise<string> {
    this.roomId = rotateStoredRoomId();
    if (this.lastEnvelope) {
      saveLastEnvelope(this.lastEnvelope, this.roomId);
      try {
        this.channel?.postMessage({
          type: "state",
          roomId: this.roomId,
          envelope: this.lastEnvelope,
        } satisfies SyncMessage);
      } catch {
        // ignore
      }
    }
    this.retryDelayMs = 2500;
    await this.connectPeer();
    return this.roomId;
  }

  publishState(envelope: StateEnvelope): void {
    this.lastEnvelope = envelope;
    saveLastEnvelope(envelope, this.roomId);
    const msg: SyncMessage = {
      type: "state",
      roomId: this.roomId,
      envelope,
    };
    try {
      this.channel?.postMessage(msg);
    } catch {
      // ignore
    }
    for (const conn of this.connections) {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {
          // ignore
        }
      }
    }
  }

  publishBanner(banner: BannerEvent): void {
    saveLastBanner(banner, this.roomId);
    const msg: SyncMessage = {
      type: "banner",
      roomId: this.roomId,
      banner,
    };
    try {
      this.channel?.postMessage(msg);
    } catch {
      // ignore
    }
    for (const conn of this.connections) {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {
          // ignore
        }
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.destroyPeerOnly();
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }
    this.localSyncActive = false;
    this.p2pState = "offline";
    this.emitStatus();
  }
}

export interface OverlaySyncCallbacks {
  onState: (envelope: StateEnvelope) => void;
  onBanner: (banner: BannerEvent) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export class OverlaySyncClient {
  private readonly roomId: string | null;
  private readonly callbacks: OverlaySyncCallbacks;
  private channel: BroadcastChannel | null = null;
  private storageHandler: ((e: StorageEvent) => void) | null = null;
  private peer: PeerType | null = null;
  private conn: DataConnection | null = null;
  private stopped = true;
  private localConnected = false;
  private p2pConnected = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = 2000;

  constructor(roomId: string | null | undefined, callbacks: OverlaySyncCallbacks) {
    this.roomId = roomId?.trim() || null;
    this.callbacks = callbacks;
  }

  private emitConnected(): void {
    this.callbacks.onConnectionChange?.(this.localConnected || this.p2pConnected);
  }

  private matchesRoom(msgRoomId: string | undefined): boolean {
    if (!this.roomId) return true;
    return !msgRoomId || msgRoomId === this.roomId;
  }

  async start(): Promise<void> {
    this.stopped = false;

    // 1. Hydrate from localStorage snapshot if same room or local-only
    const stored = loadLastEnvelope();
    if (stored && this.matchesRoom(stored.roomId)) {
      this.localConnected = true;
      this.callbacks.onState(stored.envelope);
      this.emitConnected();
    }

    // 2. Listen to BroadcastChannel (same-origin tabs / OBS Dock <-> OBS Browser Source)
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        this.localConnected = true;
        this.emitConnected();
        this.channel.onmessage = (evt: MessageEvent<SyncMessage>) => {
          const msg = evt.data;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "state" && this.matchesRoom(msg.roomId)) {
            this.localConnected = true;
            this.callbacks.onState(msg.envelope);
            this.emitConnected();
          } else if (msg.type === "banner" && this.matchesRoom(msg.roomId)) {
            this.callbacks.onBanner(msg.banner);
          }
        };
        this.channel.postMessage({
          type: "request_state",
          roomId: this.roomId ?? undefined,
        } satisfies SyncMessage);
      } catch {
        // ignore BroadcastChannel failures
      }
    }

    // 3. Fallback localStorage `storage` event listener for cross-tab same-origin updates
    if (typeof window !== "undefined") {
      this.storageHandler = (evt: StorageEvent) => {
        if (!evt.newValue) return;
        try {
          if (evt.key === STORAGE_KEYS.LAST_ENVELOPE) {
            const parsed = JSON.parse(evt.newValue) as {
              roomId?: string;
              envelope?: StateEnvelope;
            };
            if (parsed.envelope && this.matchesRoom(parsed.roomId)) {
              this.localConnected = true;
              this.callbacks.onState(parsed.envelope);
              this.emitConnected();
            }
          } else if (evt.key === STORAGE_KEYS.LAST_BANNER) {
            const parsed = JSON.parse(evt.newValue) as {
              roomId?: string;
              banner?: BannerEvent;
            };
            if (parsed.banner && this.matchesRoom(parsed.roomId)) {
              this.callbacks.onBanner(parsed.banner);
            }
          }
        } catch {
          // ignore malformed storage event
        }
      };
      window.addEventListener("storage", this.storageHandler);
    }

    // 4. Connect P2P DataChannel if roomId is specified
    if (this.roomId) {
      await this.connectPeer();
    }
  }

  private async connectPeer(): Promise<void> {
    if (this.stopped || !this.roomId || typeof window === "undefined") return;
    this.clearReconnectTimer();
    this.destroyPeerOnly();

    try {
      const { Peer } = await import("peerjs");
      if (this.stopped) return;

      const peer = new Peer();
      this.peer = peer;

      peer.on("open", () => {
        if (this.stopped || this.peer !== peer || !this.roomId) return;
        const conn = peer.connect(`${PEER_ID_PREFIX}${this.roomId}`, { reliable: true });
        this.conn = conn;

        conn.on("open", () => {
          if (this.stopped || this.conn !== conn) return;
          this.p2pConnected = true;
          this.retryDelayMs = 2000;
          this.emitConnected();
          try {
            conn.send({
              type: "request_state",
              roomId: this.roomId ?? undefined,
            } satisfies SyncMessage);
          } catch {
            // ignore
          }
        });

        conn.on("data", (raw) => {
          if (this.stopped) return;
          const msg = raw as SyncMessage;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "state" && this.matchesRoom(msg.roomId)) {
            this.p2pConnected = true;
            this.callbacks.onState(msg.envelope);
            this.emitConnected();
          } else if (msg.type === "banner" && this.matchesRoom(msg.roomId)) {
            this.callbacks.onBanner(msg.banner);
          }
        });

        conn.on("close", () => {
          if (this.conn === conn) {
            this.p2pConnected = false;
            this.emitConnected();
            this.scheduleReconnect();
          }
        });

        conn.on("error", () => {
          if (this.conn === conn) {
            this.p2pConnected = false;
            this.emitConnected();
            this.scheduleReconnect();
          }
        });
      });

      peer.on("disconnected", () => {
        if (this.stopped || this.peer !== peer) return;
        this.p2pConnected = false;
        this.emitConnected();
        this.scheduleReconnect();
      });

      peer.on("error", () => {
        if (this.stopped || this.peer !== peer) return;
        this.p2pConnected = false;
        this.emitConnected();
        this.scheduleReconnect();
      });
    } catch {
      this.p2pConnected = false;
      this.emitConnected();
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || !this.roomId || this.reconnectTimer !== null) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(15000, Math.round(this.retryDelayMs * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectPeer();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private destroyPeerOnly(): void {
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.destroyPeerOnly();
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }
    if (this.storageHandler && typeof window !== "undefined") {
      window.removeEventListener("storage", this.storageHandler);
      this.storageHandler = null;
    }
    this.localConnected = false;
    this.p2pConnected = false;
    this.emitConnected();
  }
}
