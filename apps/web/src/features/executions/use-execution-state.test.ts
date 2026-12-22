import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExecutionRealtimeClient, type SocketLike } from "./execution-socket";
import type { ExecutionDetailDto, ExecutionStatus } from "./types";
import { useExecutionState } from "./use-execution-state";

const WF_ID = "11111111-1111-4111-8111-111111111111";
const VER_ID = "22222222-2222-4222-8222-222222222222";

function makeDetail(id: string, status: ExecutionStatus = "COMPLETED"): ExecutionDetailDto {
  return {
    id,
    workspaceId: "ws-1",
    workflowId: WF_ID,
    workflowVersionId: VER_ID,
    triggerType: "MANUAL",
    status,
    errorCode: null,
    errorMessage: null,
    correlationId: `cid-${id}`,
    triggeredById: "u-1",
    queuedAt: "2026-12-22T10:00:00.000Z",
    startedAt: "2026-12-22T10:00:00.100Z",
    finishedAt: status === "RUNNING" ? null : "2026-12-22T10:00:01.000Z",
    resumeAt: null,
    durationMs: status === "RUNNING" ? null : 900,
    lastEventSequence: 1,
    nodeExecutions: [],
    progress: {
      executionId: id,
      status,
      totalNodes: 1,
      completedNodes: status === "COMPLETED" ? 1 : 0,
      failedNodes: 0,
      skippedNodes: 0,
      waitingNodes: 0,
      runningNodes: status === "RUNNING" ? 1 : 0,
      pendingNodes: 0,
      cancelledNodes: 0,
      updatedAt: "2026-12-22T10:00:01.000Z",
    },
  };
}

function makeFakeClient() {
  const socket: SocketLike = {
    connected: false,
    connect: vi.fn(() => {
      socket.connected = true;
    }),
    disconnect: vi.fn(() => {
      socket.connected = false;
    }),
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    io: { on: vi.fn(), off: vi.fn() },
  };
  return { client: new ExecutionRealtimeClient(() => socket), socket };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function emptyList() {
  return { items: [], pageInfo: { hasMore: false, nextCursor: null } };
}

function emptySeq() {
  return { items: [], pageInfo: { hasMore: false, lastSequence: 0 } };
}

describe("useExecutionState — startLiveRun return consistency", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the newly opened execution matching state and never returns a previous execution", async () => {
    const { client } = makeFakeClient();
    const runIds = ["exec-run-1", "exec-run-2"];
    let executeCalls = 0;
    const details = new Map<string, ExecutionDetailDto>([
      ["exec-run-1", makeDetail("exec-run-1", "COMPLETED")],
      ["exec-run-2", makeDetail("exec-run-2", "COMPLETED")],
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes(`/workflows/${WF_ID}/execute`) && init?.method === "POST") {
          const executionId = runIds[executeCalls] ?? "exec-run-extra";
          executeCalls += 1;
          return Promise.resolve(
            jsonResponse(
              {
                executionId,
                workflowId: WF_ID,
                workflowVersionId: VER_ID,
                status: "QUEUED",
                correlationId: `cid-${executionId}`,
                queuedAt: "2026-12-22T10:00:00.000Z",
              },
              202,
            ),
          );
        }
        if (url.includes("/logs") || url.includes("/events")) {
          return Promise.resolve(jsonResponse(emptySeq()));
        }
        for (const [id, detail] of details.entries()) {
          if (url.endsWith(`/executions/${id}`)) {
            return Promise.resolve(jsonResponse(detail));
          }
        }
        return Promise.resolve(jsonResponse(emptyList()));
      }),
    );

    const { result } = renderHook(() =>
      useExecutionState({ workflowId: WF_ID, enabled: true, realtimeClient: client }),
    );

    // First run: must return exec-run-1 (NOT null from stale closure).
    await act(async () => {
      const firstReturned = await result.current.startLiveRun();
      expect(firstReturned?.id).toBe("exec-run-1");
    });
    expect(result.current.activeExecution?.id).toBe("exec-run-1");

    // Second run: must return exec-run-2 (NOT stale exec-run-1).
    await act(async () => {
      const secondReturned = await result.current.startLiveRun();
      expect(secondReturned?.id).toBe("exec-run-2");
    });
    expect(result.current.activeExecution?.id).toBe("exec-run-2");
  });

  it("returns null instead of stale execution data when opening the newly created execution fails", async () => {
    const { client } = makeFakeClient();
    let executeCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes(`/workflows/${WF_ID}/execute`) && init?.method === "POST") {
          executeCalls += 1;
          const executionId = executeCalls === 1 ? "exec-ok" : "exec-broken";
          return Promise.resolve(
            jsonResponse(
              {
                executionId,
                workflowId: WF_ID,
                workflowVersionId: VER_ID,
                status: "QUEUED",
                correlationId: `cid-${executionId}`,
                queuedAt: "2026-12-22T10:00:00.000Z",
              },
              202,
            ),
          );
        }
        if (url.includes("/logs") || url.includes("/events")) {
          return Promise.resolve(jsonResponse(emptySeq()));
        }
        if (url.endsWith("/executions/exec-ok")) {
          return Promise.resolve(jsonResponse(makeDetail("exec-ok", "COMPLETED")));
        }
        if (url.endsWith("/executions/exec-broken")) {
          return Promise.resolve(
            jsonResponse({ error: { code: "EXECUTION_NOT_FOUND", message: "Not found." } }, 404),
          );
        }
        return Promise.resolve(jsonResponse(emptyList()));
      }),
    );

    const { result } = renderHook(() =>
      useExecutionState({ workflowId: WF_ID, enabled: true, realtimeClient: client }),
    );

    await act(async () => {
      const ok = await result.current.startLiveRun();
      expect(ok?.id).toBe("exec-ok");
    });

    await act(async () => {
      const failed = await result.current.startLiveRun();
      expect(failed).toBeNull();
    });
    expect(result.current.activeError).toBe("Not found.");
  });

  it("prevents duplicate POST /execute submissions and cleans up socket subscriptions on unmount", async () => {
    const { client, socket } = makeFakeClient();
    let executeCalls = 0;
    let resolveExecute!: (res: Response) => void;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes(`/workflows/${WF_ID}/execute`) && init?.method === "POST") {
          executeCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveExecute = resolve;
          });
        }
        if (url.includes("/logs") || url.includes("/events")) {
          return Promise.resolve(jsonResponse(emptySeq()));
        }
        if (url.endsWith("/executions/exec-live")) {
          return Promise.resolve(jsonResponse(makeDetail("exec-live", "RUNNING")));
        }
        return Promise.resolve(jsonResponse(emptyList()));
      }),
    );

    const { result, unmount } = renderHook(() =>
      useExecutionState({ workflowId: WF_ID, enabled: true, realtimeClient: client }),
    );

    let p1!: Promise<ExecutionDetailDto | null>;
    let p2!: Promise<ExecutionDetailDto | null>;

    act(() => {
      p1 = result.current.startLiveRun();
      p2 = result.current.startLiveRun();
    });

    expect(executeCalls).toBe(1);

    await act(async () => {
      resolveExecute(
        jsonResponse(
          {
            executionId: "exec-live",
            workflowId: WF_ID,
            workflowVersionId: VER_ID,
            status: "QUEUED",
            correlationId: "cid-live",
            queuedAt: "2026-12-22T10:00:00.000Z",
          },
          202,
        ),
      );
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1?.id).toBe("exec-live");
      expect(r2).toBeNull();
    });

    expect(socket.connect).toHaveBeenCalledTimes(1);
    unmount();
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });
});
