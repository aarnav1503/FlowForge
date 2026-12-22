import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SimulationRunDetailDto, SimulationStatus } from "./types";
import { useSimulationState } from "./use-simulation-state";

const WF_ID = "11111111-1111-4111-8111-111111111111";
const VER_ID = "22222222-2222-4222-8222-222222222222";

function makeRun(id: string, status: SimulationStatus): SimulationRunDetailDto {
  const isTerminal = status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
  return {
    id,
    workspaceId: "ws-1",
    workflowId: WF_ID,
    workflowVersionId: VER_ID,
    requestedById: "u-1",
    status,
    totalNodes: 2,
    completedNodes: isTerminal ? 2 : status === "RUNNING" ? 1 : 0,
    failedNodes: 0,
    skippedNodes: 0,
    unsupportedNodes: 0,
    errorCode: null,
    errorMessage: null,
    startedAt: "2026-12-22T09:00:00.000Z",
    finishedAt: isTerminal ? "2026-12-22T09:00:03.000Z" : null,
    durationMs: isTerminal ? 3000 : null,
    triggerInput: {},
    fixturesSummary: [],
    options: { failFast: false, strictExpressions: true },
    warnings: [],
    traceEvents: [],
    nodeResults: [],
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function emptyPage() {
  return { items: [], pageInfo: { hasMore: false, nextCursor: null } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useSimulationState — polling lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("polls VALIDATING and RUNNING runs every 1500 ms and stops cleanly on terminal status", async () => {
    const runId = "sim-poll-1";
    const responses: SimulationRunDetailDto[] = [
      makeRun(runId, "VALIDATING"),
      makeRun(runId, "RUNNING"),
      makeRun(runId, "COMPLETED"),
    ];
    let detailFetchCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith(`/simulations/${runId}`)) {
          const next = responses[Math.min(detailFetchCount, responses.length - 1)];
          detailFetchCount += 1;
          return Promise.resolve(jsonResponse(next));
        }
        return Promise.resolve(jsonResponse(emptyPage()));
      }),
    );

    const { result } = renderHook(() => useSimulationState(WF_ID, true));

    // Flush initial versions/history fetches.
    await act(async () => {
      await Promise.resolve();
    });

    // Open run -> receives VALIDATING (fetch #1).
    await act(async () => {
      await result.current.openHistoricalRun(runId);
    });
    expect(detailFetchCount).toBe(1);
    expect(result.current.activeRun?.status).toBe("VALIDATING");
    expect(result.current.isPolling).toBe(true);

    // No premature poll before 1500 ms.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(detailFetchCount).toBe(1);

    // At 1500 ms -> receives RUNNING (fetch #2), stays polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(detailFetchCount).toBe(2);
    expect(result.current.activeRun?.status).toBe("RUNNING");
    expect(result.current.isPolling).toBe(true);

    // At next 1500 ms -> receives COMPLETED (fetch #3), stops polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(detailFetchCount).toBe(3);
    expect(result.current.activeRun?.status).toBe("COMPLETED");
    expect(result.current.isPolling).toBe(false);

    // No further detail requests occur after completion.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(detailFetchCount).toBe(3);
  });

  it("clears polling timers when unmounted during an active poll", async () => {
    const runId = "sim-unmount";
    let detailFetchCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith(`/simulations/${runId}`)) {
          detailFetchCount += 1;
          return Promise.resolve(jsonResponse(makeRun(runId, "RUNNING")));
        }
        return Promise.resolve(jsonResponse(emptyPage()));
      }),
    );

    const { result, unmount } = renderHook(() => useSimulationState(WF_ID, true));

    await act(async () => {
      await result.current.openHistoricalRun(runId);
    });
    expect(detailFetchCount).toBe(1);
    expect(result.current.isPolling).toBe(true);

    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(detailFetchCount).toBe(1);
  });

  it("cleans up polling when switching away from simulation mode (enabled -> false)", async () => {
    const runId = "sim-disable";
    let detailFetchCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith(`/simulations/${runId}`)) {
          detailFetchCount += 1;
          return Promise.resolve(jsonResponse(makeRun(runId, "RUNNING")));
        }
        return Promise.resolve(jsonResponse(emptyPage()));
      }),
    );

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useSimulationState(WF_ID, enabled),
      { initialProps: { enabled: true } },
    );

    await act(async () => {
      await result.current.openHistoricalRun(runId);
    });
    expect(detailFetchCount).toBe(1);
    expect(result.current.isPolling).toBe(true);

    rerender({ enabled: false });
    expect(result.current.isPolling).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(detailFetchCount).toBe(1);
  });

  it("ignores stale responses when opening a different simulation before the previous request resolves", async () => {
    const runADeferred = deferred<Response>();
    const runBDeferred = deferred<Response>();

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/simulations/sim-A")) return runADeferred.promise;
        if (url.endsWith("/simulations/sim-B")) return runBDeferred.promise;
        return Promise.resolve(jsonResponse(emptyPage()));
      }),
    );

    const { result } = renderHook(() => useSimulationState(WF_ID, true));

    let openAPromise!: Promise<void>;
    let openBPromise!: Promise<void>;

    act(() => {
      openAPromise = result.current.openHistoricalRun("sim-A");
      openBPromise = result.current.openHistoricalRun("sim-B");
    });

    // Resolve B first -> activeRun becomes sim-B.
    await act(async () => {
      runBDeferred.resolve(jsonResponse(makeRun("sim-B", "COMPLETED")));
      await openBPromise;
    });
    expect(result.current.activeRun?.id).toBe("sim-B");
    expect(result.current.activeRun?.status).toBe("COMPLETED");

    // Stale A resolves afterwards -> must NOT overwrite sim-B.
    await act(async () => {
      runADeferred.resolve(jsonResponse(makeRun("sim-A", "RUNNING")));
      await openAPromise;
    });
    expect(result.current.activeRun?.id).toBe("sim-B");
    expect(result.current.activeRun?.status).toBe("COMPLETED");
    expect(result.current.isPolling).toBe(false);
  });

  it("ignores stale poll responses for a previous run after switching to a new run", async () => {
    const stalePollDeferred = deferred<Response>();
    let simAFetches = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/simulations/sim-A")) {
          simAFetches += 1;
          if (simAFetches === 1) {
            return Promise.resolve(jsonResponse(makeRun("sim-A", "RUNNING")));
          }
          return stalePollDeferred.promise;
        }
        if (url.endsWith("/simulations/sim-B")) {
          return Promise.resolve(jsonResponse(makeRun("sim-B", "COMPLETED")));
        }
        return Promise.resolve(jsonResponse(emptyPage()));
      }),
    );

    const { result } = renderHook(() => useSimulationState(WF_ID, true));

    await act(async () => {
      await result.current.openHistoricalRun("sim-A");
    });
    expect(result.current.activeRun?.id).toBe("sim-A");

    // Trigger poll for sim-A at 1500 ms (leaves request in flight).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(simAFetches).toBe(2);

    // Switch to sim-B before sim-A's poll resolves.
    await act(async () => {
      await result.current.openHistoricalRun("sim-B");
    });
    expect(result.current.activeRun?.id).toBe("sim-B");

    // Resolve stale sim-A poll -> must NOT replace sim-B.
    await act(async () => {
      stalePollDeferred.resolve(jsonResponse(makeRun("sim-A", "FAILED")));
      await Promise.resolve();
    });
    expect(result.current.activeRun?.id).toBe("sim-B");
    expect(result.current.activeRun?.status).toBe("COMPLETED");
  });
});
