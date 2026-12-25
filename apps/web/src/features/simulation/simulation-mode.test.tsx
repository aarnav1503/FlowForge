import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail } from "@/features/workflows/types";
import { JsonViewer } from "./components/json-viewer";
import type { SimulationRunDetailDto } from "./types";

const WF_ID = "11111111-1111-4111-8111-111111111111";
const VER_ID = "22222222-2222-4222-8222-222222222222";

const WORKFLOW: WorkflowDetail = {
  id: WF_ID,
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Order Dry Run",
  description: "Simulation test workflow",
  status: "DRAFT",
  schemaVersion: "1.0",
  draftRevision: 2,
  activeVersionId: VER_ID,
  latestVersionNumber: 1,
  createdAt: "2026-12-22T08:00:00.000Z",
  updatedAt: "2026-12-22T08:30:00.000Z",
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
        label: "Call CRM",
        position: { x: 100, y: 180 },
        config: {
          method: "POST",
          url: "https://crm.example.com/v1/orders",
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

const SIM_RESULT: SimulationRunDetailDto = {
  id: "sim-run-99999999",
  workspaceId: "ws-1",
  workflowId: WF_ID,
  workflowVersionId: VER_ID,
  requestedById: "u-1",
  status: "COMPLETED",
  totalNodes: 2,
  completedNodes: 2,
  failedNodes: 0,
  skippedNodes: 0,
  unsupportedNodes: 0,
  errorCode: null,
  errorMessage: null,
  startedAt: "2026-12-22T09:00:00.000Z",
  finishedAt: "2026-12-22T09:00:00.032Z",
  durationMs: 32,
  triggerInput: { orderId: "ORD-1" },
  fixturesSummary: [{ nodeId: "http_request_1", status: 201 }],
  options: { failFast: false, strictExpressions: true },
  warnings: [],
  traceEvents: [
    {
      sequence: 1,
      type: "SIMULATION_STARTED",
      nodeId: null,
      nodeType: null,
      timestamp: "2026-12-22T09:00:00.001Z",
      message: "Simulation started against version 1.",
    },
    {
      sequence: 2,
      type: "NODE_SIMULATION_COMPLETED",
      nodeId: "http_request_1",
      nodeType: "http_request",
      timestamp: "2026-12-22T09:00:00.030Z",
      message: "Returned mocked HTTP 201 response.",
    },
  ],
  nodeResults: [
    {
      id: "nr1",
      nodeId: "manual_trigger_1",
      nodeType: "manual_trigger",
      nodeVersion: 1,
      executionOrder: 1,
      status: "COMPLETED",
      inputRefs: { body: { orderId: "ORD-1" } },
      output: { body: { orderId: "ORD-1" } },
      outputTruncated: false,
      activeHandles: ["output"],
      selectedBranch: null,
      skipReason: null,
      simulatedDelayMs: null,
      mocked: false,
      errorCode: null,
      errorMessage: null,
      metadata: null,
      startedAt: "2026-12-22T09:00:00.005Z",
      finishedAt: "2026-12-22T09:00:00.010Z",
      durationMs: 5,
    },
    {
      id: "nr2",
      nodeId: "http_request_1",
      nodeType: "http_request",
      nodeVersion: 1,
      executionOrder: 2,
      status: "COMPLETED",
      inputRefs: {},
      output: { status: 201, body: { saved: true } },
      outputTruncated: false,
      activeHandles: ["output"],
      selectedBranch: null,
      skipReason: null,
      simulatedDelayMs: null,
      mocked: true,
      errorCode: null,
      errorMessage: null,
      metadata: null,
      startedAt: "2026-12-22T09:00:00.012Z",
      finishedAt: "2026-12-22T09:00:00.030Z",
      durationMs: 18,
    },
  ],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 17 — Simulation UI & Visual Execution Tracing", () => {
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

  it("distinguishes missing data, literal null, empty objects, and truncated outputs in JsonViewer", () => {
    const { rerender } = render(
      <SignedInProviders>
        <JsonViewer label="Output" value={undefined} present={false} />
      </SignedInProviders>,
    );
    expect(screen.getByText("No data recorded.")).toBeInTheDocument();

    rerender(
      <SignedInProviders>
        <JsonViewer label="Output" value={null} present={true} />
      </SignedInProviders>,
    );
    expect(screen.getByText("null")).toBeInTheDocument();

    rerender(
      <SignedInProviders>
        <JsonViewer label="Output" value={{}} present={true} truncated />
      </SignedInProviders>,
    );
    expect(screen.getByText("{}")).toBeInTheDocument();
    expect(screen.getByText("Truncated")).toBeInTheDocument();
  });

  it("switches to Simulate mode, validates trigger JSON, runs simulation against immutable version, inspects node & trace logs without mutating graph", async () => {
    let simulateBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("/simulate") && init?.method === "POST") {
        simulateBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(jsonResponse(SIM_RESULT, 201));
      }
      if (url.includes("/versions")) {
        return Promise.resolve(
          jsonResponse({
            items: [
              {
                id: VER_ID,
                workflowId: WF_ID,
                versionNumber: 1,
                label: "Initial snapshot",
                changeDescription: null,
                source: "MANUAL_SAVE",
                snapshotName: "Order Dry Run",
                graphHash: "abc123",
                schemaVersion: "1.0",
                createdAt: "2026-12-22T08:10:00.000Z",
                isActive: true,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          }),
        );
      }
      if (url.includes("/simulations")) {
        return Promise.resolve(
          jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Call CRM")).toBeInTheDocument();

    // Switch to Simulate mode
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    expect(
      await screen.findByText("Simulation — no real external actions are performed."),
    ).toBeInTheDocument();
    expect(await screen.findByText(/v1 \(active\)/i)).toBeInTheDocument();

    // Invalid JSON disables Run simulation
    const input = screen.getByLabelText("Trigger input payload (JSON)");
    fireEvent.change(input, { target: { value: "{invalid" } });
    expect(screen.getByText("Trigger input must be valid JSON.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run simulation" })).toBeDisabled();

    // Valid JSON + run simulation
    fireEvent.change(input, { target: { value: '{"orderId":"ORD-1"}' } });
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));

    await waitFor(() => {
      expect(simulateBody).toMatchObject({
        workflowVersionId: VER_ID,
        triggerInput: { orderId: "ORD-1" },
      });
    });

    // Completed summary and trace count shown
    expect(await screen.findByText("Simulation result")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Trace \(2\)/i })).toBeInTheDocument();

    // Input payload preserved after completion
    expect(screen.getByLabelText("Trigger input payload (JSON)")).toHaveValue('{"orderId":"ORD-1"}');

    // Never called live execution endpoint
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/execute"))).toBe(true);

    // Open trace logs drawer
    fireEvent.click(screen.getByRole("button", { name: /Trace \(2\)/i }));
    const traceRegion = await screen.findByRole("region", { name: "Simulation trace logs" });
    expect(within(traceRegion).getByText("Returned mocked HTTP 201 response.")).toBeInTheDocument();

    // Click node in trace -> switches to Node tab with Mocked output
    fireEvent.click(within(traceRegion).getByRole("button", { name: "http_request_1" }));
    expect(await screen.findByText("Mocked")).toBeInTheDocument();
    expect(screen.getByText(/"saved": true/)).toBeInTheDocument();
  });

  it("handles permission/API errors and prevents duplicate simulation submissions", async () => {
    let resolveSim: ((res: Response) => void) | null = null;
    let simulateCalls = 0;

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("/simulate") && init?.method === "POST") {
        simulateCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveSim = resolve;
        });
      }
      if (url.includes("/versions")) {
        return Promise.resolve(
          jsonResponse({
            items: [
              {
                id: VER_ID,
                workflowId: WF_ID,
                versionNumber: 1,
                label: "v1",
                changeDescription: null,
                source: "MANUAL_SAVE",
                snapshotName: "Order Dry Run",
                graphHash: "abc123",
                schemaVersion: "1.0",
                createdAt: "2026-12-22T08:10:00.000Z",
                isActive: true,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          }),
        );
      }
      if (url.includes("/simulations")) {
        return Promise.resolve(
          jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Call CRM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    const runBtn = await screen.findByRole("button", { name: "Run simulation" });
    await waitFor(() => expect(runBtn).not.toBeDisabled());

    // Rapid double click sends only one POST /simulate request.
    fireEvent.click(runBtn);
    fireEvent.click(runBtn);
    expect(simulateCalls).toBe(1);
    expect(await screen.findByRole("button", { name: /Simulating\.\.\./i })).toBeDisabled();

    // Return 403 Forbidden -> honest role error displayed.
    resolveSim!(
      jsonResponse(
        {
          error: {
            code: "FORBIDDEN",
            message: "Requires EDITOR role",
            correlationId: "cid-1",
          },
        },
        403,
      ),
    );
    expect(
      await screen.findByText("You do not have permission to run simulations (requires EDITOR role)."),
    ).toBeInTheDocument();
  });

  it("renders failed simulation state and node error details", async () => {
    const firstNode = SIM_RESULT.nodeResults[0];
    const secondNode = SIM_RESULT.nodeResults[1];
    if (!firstNode || !secondNode) {
      throw new Error("Expected fixture nodeResults to contain two entries.");
    }

    const failedRun: SimulationRunDetailDto = {
      ...SIM_RESULT,
      id: "sim-failed-11111111",
      status: "FAILED",
      completedNodes: 1,
      failedNodes: 1,
      errorCode: "MOCK_REQUIRED",
      errorMessage: "Missing HTTP fixture for node http_request_1.",
      traceEvents: [
        {
          sequence: 1,
          type: "SIMULATION_FAILED",
          nodeId: "http_request_1",
          nodeType: "http_request",
          timestamp: "2026-12-22T09:00:00.030Z",
          message: "Missing HTTP fixture for node http_request_1.",
        },
      ],
      nodeResults: [
        firstNode,
        {
          ...secondNode,
          status: "FAILED",
          output: null,
          mocked: false,
          errorCode: "MOCK_REQUIRED",
          errorMessage: "Missing HTTP fixture for node http_request_1.",
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/simulate") && init?.method === "POST") {
          return Promise.resolve(jsonResponse(failedRun, 201));
        }
        if (url.includes("/versions")) {
          return Promise.resolve(
            jsonResponse({
              items: [
                {
                  id: VER_ID,
                  workflowId: WF_ID,
                  versionNumber: 1,
                  label: "v1",
                  changeDescription: null,
                  source: "MANUAL_SAVE",
                  snapshotName: "Order Dry Run",
                  graphHash: "abc123",
                  schemaVersion: "1.0",
                  createdAt: "2026-12-22T08:10:00.000Z",
                  isActive: true,
                },
              ],
              pageInfo: { hasMore: false, nextCursor: null },
            }),
          );
        }
        if (url.includes("/simulations")) {
          return Promise.resolve(
            jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(jsonResponse(WORKFLOW));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Call CRM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    const runBtn = await screen.findByRole("button", { name: "Run simulation" });
    await waitFor(() => expect(runBtn).not.toBeDisabled());
    fireEvent.click(runBtn);

    expect(await screen.findByText("Simulation result")).toBeInTheDocument();
    expect(screen.getAllByText("Failed").length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText("Missing HTTP fixture for node http_request_1."),
    ).toBeInTheDocument();
  });

  it("switches to live Runs mode (distinct from Simulate dry runs)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/executions")) {
          return Promise.resolve(
            jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(jsonResponse(WORKFLOW));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Call CRM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Runs" }));
    expect(
      await screen.findByText("Live execution — showing real workflow execution data."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Simulation — no real external actions are performed.")).not.toBeInTheDocument();
  });
});
