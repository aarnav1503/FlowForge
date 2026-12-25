import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail } from "@/features/workflows/types";
import type { ExecutionDetailDto } from "./types";

const WF_ID = "11111111-1111-4111-8111-111111111111";
const EXEC_ID = "44444444-4444-4444-8444-444444444444";
const EXEC_ID_2 = "55555555-5555-4555-8555-555555555555";
const VER_ID = "22222222-2222-4222-8222-222222222222";

const WORKFLOW: WorkflowDetail = {
  id: WF_ID,
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Live Order Sync",
  description: "Production workflow",
  status: "ACTIVE",
  schemaVersion: "1.0",
  draftRevision: 3,
  activeVersionId: VER_ID,
  latestVersionNumber: 2,
  createdAt: "2026-12-22T08:00:00.000Z",
  updatedAt: "2026-12-22T09:00:00.000Z",
  draftGraph: {
    schemaVersion: "1.0",
    nodes: [
      {
        id: "manual_trigger_1",
        type: "manual_trigger",
        version: 1,
        label: "Start",
        position: { x: 100, y: 40 },
        config: { samplePayload: {} },
      },
      {
        id: "http_request_1",
        type: "http_request",
        version: 1,
        label: "CRM Webhook",
        position: { x: 100, y: 180 },
        config: {
          method: "POST",
          url: "https://crm.example.com/sync",
          headers: {},
          queryParams: {},
          bodyType: "none",
          failOnHttpError: true,
          followRedirects: true,
          maxRedirects: 5,
          timeoutMs: 30000,
          allowUnsafeRetry: false,
        },
      },
    ],
    edges: [
      {
        id: "e1",
        source: "manual_trigger_1",
        sourceHandle: "output",
        target: "http_request_1",
        targetHandle: "input",
      },
    ],
  },
};

const RUNNING_EXEC: ExecutionDetailDto = {
  id: EXEC_ID,
  workspaceId: "ws-1",
  workflowId: WF_ID,
  workflowVersionId: VER_ID,
  triggerType: "MANUAL",
  status: "RUNNING",
  errorCode: null,
  errorMessage: null,
  correlationId: "cid-1",
  triggeredById: "u-1",
  queuedAt: "2026-12-22T09:30:00.000Z",
  startedAt: "2026-12-22T09:30:00.200Z",
  finishedAt: null,
  resumeAt: null,
  durationMs: null,
  lastEventSequence: 2,
  nodeExecutions: [
    {
      id: "ne-1",
      nodeId: "manual_trigger_1",
      nodeType: "manual_trigger",
      nodeVersion: 1,
      attempt: 1,
      status: "COMPLETED",
      inputSummary: { orderId: "ORD-5" },
      output: { body: { orderId: "ORD-5" } },
      outputTruncated: false,
      activeHandles: ["output"],
      skipReason: null,
      errorCode: null,
      errorMessage: null,
      metadata: null,
      startedAt: "2026-12-22T09:30:00.200Z",
      finishedAt: "2026-12-22T09:30:00.220Z",
      durationMs: 20,
    },
  ],
  progress: {
    executionId: EXEC_ID,
    status: "RUNNING",
    totalNodes: 2,
    completedNodes: 1,
    failedNodes: 0,
    skippedNodes: 0,
    waitingNodes: 0,
    runningNodes: 1,
    pendingNodes: 0,
    cancelledNodes: 0,
    updatedAt: "2026-12-22T09:30:00.220Z",
  },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 18 — Real Execution Monitoring UI", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders global /executions page with status filter and cursor pagination", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/workflows?")) {
        return Promise.resolve(
          jsonResponse({ items: [WORKFLOW], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      if (url.includes("cursor=page-2")) {
        return Promise.resolve(
          jsonResponse({
            items: [{ ...RUNNING_EXEC, id: EXEC_ID_2, status: "COMPLETED", durationMs: 412 }],
            pageInfo: { hasMore: false, nextCursor: null },
          }),
        );
      }
      return Promise.resolve(
        jsonResponse({
          items: [RUNNING_EXEC],
          pageInfo: { hasMore: true, nextCursor: "page-2" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/executions"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Live Order Sync")).toBeInTheDocument();
    expect(screen.getByText("Load more executions")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load more executions" }));
    expect(await screen.findByText("412 ms")).toBeInTheDocument();
  });

  it("opens Runs mode from query param, displays logs, and supports confirmed cancellation without calling /simulate", async () => {
    let cancelCalled = false;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes(`/executions/${EXEC_ID}/cancel`) && init?.method === "POST") {
        cancelCalled = true;
        return Promise.resolve(
          jsonResponse({
            executionId: EXEC_ID,
            status: "RUNNING",
            cancelRequestedAt: "2026-12-22T09:30:02.000Z",
          }, 202),
        );
      }
      if (url.includes(`/executions/${EXEC_ID}/logs`)) {
        return Promise.resolve(
          jsonResponse({
            items: [
              {
                id: "log-1",
                executionId: EXEC_ID,
                nodeExecutionId: "ne-1",
                nodeId: "manual_trigger_1",
                sequence: 1,
                level: "INFO",
                eventType: "NODE_COMPLETED",
                message: "Manual trigger accepted live order ORD-5.",
                meta: null,
                timestamp: "2026-12-22T09:30:00.220Z",
              },
            ],
            pageInfo: { hasMore: false, lastSequence: 1 },
          }),
        );
      }
      if (url.includes(`/executions/${EXEC_ID}/events`)) {
        return Promise.resolve(
          jsonResponse({ items: [], pageInfo: { hasMore: false, lastSequence: 0 } }),
        );
      }
      if (url.endsWith(`/executions/${EXEC_ID}`)) {
        return Promise.resolve(jsonResponse(RUNNING_EXEC));
      }
      if (url.includes("/executions")) {
        return Promise.resolve(
          jsonResponse({ items: [RUNNING_EXEC], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}?mode=runs&executionId=${EXEC_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(
      await screen.findByText("Live execution — showing real workflow execution data."),
    ).toBeInTheDocument();
    expect(await screen.findByText("1 ok")).toBeInTheDocument();

    // Open execution logs drawer.
    fireEvent.click(screen.getByRole("button", { name: /Logs \(1\)/i }));
    const logsRegion = await screen.findByRole("region", { name: "Production execution logs" });
    expect(
      within(logsRegion).getByText("Manual trigger accepted live order ORD-5."),
    ).toBeInTheDocument();

    // Confirmed cancellation calls POST /executions/:id/cancel.
    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel execution" }));

    await waitFor(() => expect(cancelCalled).toBe(true));
    // Never called /simulate endpoint from Runs mode.
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/simulate"))).toBe(true);
  });
});
