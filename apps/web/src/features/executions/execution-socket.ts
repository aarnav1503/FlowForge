import { io } from "socket.io-client";
import { getSessionMarker, refreshSession } from "@/lib/api-client";
import { onSessionEnd } from "@/lib/session-events";
import { getRealtimeOrigin } from "./executions-api";
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type ExecutionEventEnvelope,
  type ExecutionSubscribeAck,
  type RealtimeConnectionState,
} from "./types";

export interface SocketLike {
  connected: boolean;
  connect(): unknown;
  disconnect(): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener?: (...args: unknown[]) => void): unknown;
  emit(
    event: string,
    payload: unknown,
    ack?: (response: ExecutionSubscribeAck) => void,
  ): unknown;
  readonly io: {
    on(event: string, listener: (...args: unknown[]) => void): unknown;
    off(event: string, listener?: (...args: unknown[]) => void): unknown;
  };
}

export interface ExecutionSubscriptionHandlers {
  onEvent: (event: ExecutionEventEnvelope) => void;
  onSubscribed?: (ack: ExecutionSubscribeAck) => void;
  onError?: (reason: string) => void;
}

interface ExecutionEntry {
  lastSeq: number;
  seenSequences: Set<number>;
  handlers: Set<ExecutionSubscriptionHandlers>;
}

export type SocketFactory = (url: string) => SocketLike;

function defaultSocketFactory(url: string): SocketLike {
  return io(url, {
    withCredentials: true,
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: 8,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    transports: ["websocket", "polling"],
  }) as unknown as SocketLike;
}

/**
 * Shared Socket.IO client manager for FlowForge `/realtime`.
 *
 * Guarantees:
 * - Single socket connection shared across all mounted execution monitors.
 * - Deduplicates incoming events by sequence number and ignores out-of-order replays.
 * - Automatically re-subscribes with `afterSeq = lastSeq` after reconnect to recover missed events.
 * - Disconnects cleanly when the final subscriber unsubscribes.
 */
export class ExecutionRealtimeClient {
  private readonly socketFactory: SocketFactory;
  private socket: SocketLike | null = null;
  private state: RealtimeConnectionState = "disconnected";
  private readonly stateListeners = new Set<(state: RealtimeConnectionState) => void>();
  private readonly subscriptions = new Map<string, ExecutionEntry>();
  private hasConnectedOnce = false;
  private readonly refresh: (markerBeforeFailure: string) => Promise<boolean>;
  private markerAtConnect = "";
  private authRetried = false;

  constructor(
    socketFactory: SocketFactory = defaultSocketFactory,
    refresh: (markerBeforeFailure: string) => Promise<boolean> = refreshSession,
  ) {
    this.socketFactory = socketFactory;
    this.refresh = refresh;
  }

  private connectSocket(socket: SocketLike): void {
    this.markerAtConnect = getSessionMarker();
    socket.connect();
  }

  /**
   * The gateway checks the access cookie only during the handshake, and Socket.IO
   * does not retry a rejected handshake by itself: renew the session, then connect once.
   */
  private async recoverFromAuthRejection(socket: SocketLike): Promise<void> {
    this.authRetried = true;
    this.setState("reconnecting");
    const renewed = await this.refresh(this.markerAtConnect).catch(() => false);
    if (this.socket !== socket || this.subscriptions.size === 0) return;
    if (renewed) {
      this.connectSocket(socket);
    } else {
      this.authRetried = false;
      this.setState("unavailable");
    }
  }

  getState(): RealtimeConnectionState {
    return this.state;
  }

  onStateChange(listener: (state: RealtimeConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private setState(next: RealtimeConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private ensureSocket(): SocketLike {
    if (this.socket) return this.socket;
    const url = `${getRealtimeOrigin()}${REALTIME_NAMESPACE}`;
    const socket = this.socketFactory(url);
    this.socket = socket;

    socket.on("connect", () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.authRetried = false;
      this.setState("connected");
      // Always subscribe (or re-subscribe with afterSeq on reconnect) active executions.
      for (const [executionId, entry] of this.subscriptions.entries()) {
        this.emitSubscribe(executionId, isReconnect ? entry.lastSeq : entry.lastSeq || undefined);
      }
    });

    socket.on("disconnect", (reason: unknown) => {
      if (this.subscriptions.size === 0 || reason === "io client disconnect") {
        this.setState("disconnected");
      } else {
        this.setState("reconnecting");
      }
    });

    socket.on("connect_error", (error: unknown) => {
      const rejected = (error as { message?: unknown } | undefined)?.message === "UNAUTHORIZED";
      if (rejected && !this.authRetried) {
        void this.recoverFromAuthRejection(socket);
        return;
      }
      this.setState(this.hasConnectedOnce ? "reconnecting" : "unavailable");
    });

    socket.io.on("reconnect_attempt", () => {
      this.markerAtConnect = getSessionMarker();
      this.setState("reconnecting");
    });

    socket.io.on("reconnect_failed", () => {
      this.setState("unavailable");
    });

    socket.on(REALTIME_EVENTS.executionEvent, (raw: unknown) => {
      this.handleIncomingEvent(raw);
    });

    return socket;
  }

  private handleIncomingEvent(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const event = raw as ExecutionEventEnvelope;
    if (typeof event.executionId !== "string" || typeof event.sequence !== "number") return;

    const entry = this.subscriptions.get(event.executionId);
    if (!entry) return;

    if (entry.seenSequences.has(event.sequence)) {
      return;
    }
    entry.seenSequences.add(event.sequence);
    if (event.sequence > entry.lastSeq) {
      entry.lastSeq = event.sequence;
    }

    for (const handler of entry.handlers) {
      handler.onEvent(event);
    }
  }

  private emitSubscribe(executionId: string, afterSeq?: number): void {
    const socket = this.socket;
    if (!socket || !socket.connected) return;
    const payload =
      afterSeq !== undefined && afterSeq > 0 ? { executionId, afterSeq } : { executionId };

    socket.emit(REALTIME_EVENTS.executionSubscribe, payload, (ack) => {
      const entry = this.subscriptions.get(executionId);
      if (!entry) return;
      if (!ack || !ack.ok) {
        const err = ack?.error ?? "SUBSCRIBE_FAILED";
        for (const handler of entry.handlers) {
          handler.onError?.(err);
        }
        return;
      }
      if (typeof ack.lastSequence === "number" && ack.lastSequence > entry.lastSeq) {
        entry.lastSeq = ack.lastSequence;
      }
      for (const handler of entry.handlers) {
        handler.onSubscribed?.(ack);
      }
    });
  }

  subscribeExecution(
    executionId: string,
    afterSeq: number,
    handlers: ExecutionSubscriptionHandlers,
  ): () => void {
    let entry = this.subscriptions.get(executionId);
    const isNewEntry = !entry;
    if (!entry) {
      entry = {
        lastSeq: afterSeq,
        seenSequences: new Set<number>(),
        handlers: new Set(),
      };
      this.subscriptions.set(executionId, entry);
    } else if (afterSeq > entry.lastSeq) {
      entry.lastSeq = afterSeq;
    }

    entry.handlers.add(handlers);

    const socket = this.ensureSocket();
    if (!socket.connected) {
      if (this.state === "disconnected") {
        this.setState("connecting");
      }
      this.connectSocket(socket);
    } else if (isNewEntry) {
      this.emitSubscribe(executionId, afterSeq > 0 ? afterSeq : undefined);
    }

    return () => {
      const current = this.subscriptions.get(executionId);
      if (!current) return;
      current.handlers.delete(handlers);
      if (current.handlers.size === 0) {
        this.subscriptions.delete(executionId);
        if (this.socket?.connected) {
          this.socket.emit(REALTIME_EVENTS.executionUnsubscribe, { executionId });
        }
      }
      if (this.subscriptions.size === 0 && this.socket) {
        this.hasConnectedOnce = false;
        this.socket.disconnect();
        this.setState("disconnected");
      }
    };
  }

  updateLastSeenSequence(executionId: string, sequence: number): void {
    const entry = this.subscriptions.get(executionId);
    if (!entry) return;
    if (sequence > entry.lastSeq) {
      entry.lastSeq = sequence;
    }
  }

  dispose(): void {
    this.subscriptions.clear();
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.hasConnectedOnce = false;
    this.setState("disconnected");
  }
}

let sharedClient: ExecutionRealtimeClient | null = null;

export function getSharedRealtimeClient(): ExecutionRealtimeClient {
  if (!sharedClient) {
    sharedClient = new ExecutionRealtimeClient();
  }
  return sharedClient;
}

// Signing out must close the authenticated connection and forget its subscriptions.
onSessionEnd(() => {
  sharedClient?.dispose();
  sharedClient = null;
});
