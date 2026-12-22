import { describe, expect, it, vi } from "vitest";
import { ExecutionRealtimeClient, type SocketLike } from "./execution-socket";
import { REALTIME_EVENTS, type ExecutionEventEnvelope, type ExecutionSubscribeAck } from "./types";

class FakeSocket implements SocketLike {
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  emitted: Array<{ event: string; payload: unknown }> = [];
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  private ioListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  ackHandler?: (payload: unknown) => ExecutionSubscribeAck;

  readonly io = {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (!this.ioListeners.has(event)) this.ioListeners.set(event, new Set());
      this.ioListeners.get(event)?.add(listener);
    },
    off: (event: string, listener?: (...args: unknown[]) => void) => {
      if (!listener) this.ioListeners.delete(event);
      else this.ioListeners.get(event)?.delete(listener);
    },
  };

  connect() {
    this.connectCalls += 1;
    this.connected = true;
    this.trigger("connect");
  }

  disconnect() {
    this.disconnectCalls += 1;
    this.connected = false;
    this.trigger("disconnect", "io client disconnect");
  }

  on(event: string, listener: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)?.add(listener);
  }

  off(event: string, listener?: (...args: unknown[]) => void) {
    if (!listener) this.listeners.delete(event);
    else this.listeners.get(event)?.delete(listener);
  }

  emit(event: string, payload: unknown, ack?: (response: ExecutionSubscribeAck) => void) {
    this.emitted.push({ event, payload });
    if (event === REALTIME_EVENTS.executionSubscribe && ack) {
      ack(this.ackHandler ? this.ackHandler(payload) : { ok: true, lastSequence: 0, hasMore: false });
    }
  }

  trigger(event: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }

  triggerIo(event: string, ...args: unknown[]) {
    for (const fn of this.ioListeners.get(event) ?? []) fn(...args);
  }
}

function makeEvent(executionId: string, sequence: number): ExecutionEventEnvelope {
  return {
    id: `evt-${sequence}`,
    executionId,
    workflowId: "wf-1",
    workflowVersionId: "ver-1",
    workspaceId: "ws-1",
    nodeExecutionId: null,
    nodeId: null,
    eventType: "NODE_COMPLETED",
    sequence,
    timestamp: "2026-12-22T10:00:00.000Z",
    payload: {},
  };
}

describe("ExecutionRealtimeClient", () => {
  it("shares a single connection, deduplicates events, recovers missed events on reconnect, and cleans up", () => {
    const fake = new FakeSocket();
    let factoryCalls = 0;
    const client = new ExecutionRealtimeClient(() => {
      factoryCalls += 1;
      return fake;
    });

    const states: string[] = [];
    const offState = client.onStateChange((s) => states.push(s));
    const onEvent1 = vi.fn();
    const onEvent2 = vi.fn();

    const unsub1 = client.subscribeExecution("exec-1", 0, { onEvent: onEvent1 });
    const unsub2 = client.subscribeExecution("exec-1", 0, { onEvent: onEvent2 });

    expect(factoryCalls).toBe(1);
    expect(fake.connectCalls).toBe(1);
    expect(states).toContain("connected");

    // Duplicate sequence delivered twice -> emitted only once per subscriber.
    fake.trigger(REALTIME_EVENTS.executionEvent, makeEvent("exec-1", 3));
    fake.trigger(REALTIME_EVENTS.executionEvent, makeEvent("exec-1", 3));
    expect(onEvent1).toHaveBeenCalledTimes(1);
    expect(onEvent2).toHaveBeenCalledTimes(1);

    // Simulate network drop and reconnect -> re-subscribes with afterSeq = 3.
    fake.connected = false;
    fake.trigger("disconnect", "transport close");
    fake.triggerIo("reconnect_attempt");
    expect(client.getState()).toBe("reconnecting");

    fake.connected = true;
    fake.trigger("connect");
    const lastSub = [...fake.emitted].reverse().find((e) => e.event === REALTIME_EVENTS.executionSubscribe);
    expect(lastSub?.payload).toEqual({ executionId: "exec-1", afterSeq: 3 });

    // Unsubscribing first listener does NOT disconnect shared socket.
    unsub1();
    expect(fake.disconnectCalls).toBe(0);

    // Unsubscribing final listener emits unsubscribe and disconnects cleanly.
    unsub2();
    expect(fake.emitted.some((e) => e.event === REALTIME_EVENTS.executionUnsubscribe)).toBe(true);
    expect(fake.disconnectCalls).toBe(1);
    expect(client.getState()).toBe("disconnected");
    offState();
  });

  it("reports unavailable when initial handshake fails", () => {
    const fake = new FakeSocket();
    fake.connect = () => {
      fake.connectCalls += 1;
      fake.connected = false;
    };
    const client = new ExecutionRealtimeClient(() => fake);
    const unsub = client.subscribeExecution("exec-2", 0, { onEvent: vi.fn() });
    fake.trigger("connect_error");
    expect(client.getState()).toBe("unavailable");
    unsub();
  });
});
