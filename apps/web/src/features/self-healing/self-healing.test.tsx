import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { ExecutionDetailDto } from "@/features/executions/types";
import type { SelfHealingResponseDto, WorkflowVersionDetailDto } from "./types";

const EXEC_ID = "44444444-4444-4444-8444-444444444444";
const WF_ID = "11111111-1111-4111-8111-111111111111";
const VER_ID = "22222222-2222-4222-8222-222222222222";

const FAILED_EXEC: ExecutionDetailDto = {
  id: EXEC_ID,
  workspaceId: "ws-1",
  workflowId: WF_ID,
  workflowVersionId: VER_ID,
  triggerType: "WEBHOOK",
  status: "FAILED",
  errorCode: "HTTP_TIMEOUT",
  errorMessage: "Upstream request timed out.",
  correlationId: "cid-1",
  triggeredById: "u-1",
  queuedAt: "2026-12-22T09:00:00.000Z",
  startedAt: "2026-12-22T09:00:00.200Z",
  finishedAt: "2026-12-22T09:00:15.200Z",
  resumeAt: null,
  durationMs: 15000,
  nodeExecutions: [
    {
      id: "ne-1",
      nodeId: "http_request_1",
      nodeType: "http_request",
      nodeVersion: 1,
      attempt: 1,
      status: "FAILED",
      inputSummary: {},
      output: null,
      outputTruncated: false,
      activeHandles: [],
      skipReason: null,
      errorCode: "HTTP_TIMEOUT",
      errorMessage: "Timed out after 15000ms.",
      metadata: null,
      startedAt: "2026-12-22T09:00:00.300Z",
      finishedAt: "2026-12-22T09:00:15.200Z",
      durationMs: 14900,
    },
  ],
  progress: {
    executionId: EXEC_ID,
    status: "FAILED",
    totalNodes: 2,
    completedNodes: 1,
    failedNodes: 1,
    skippedNodes: 0,
    waitingNodes: 0,
    runningNodes: 0,
    pendingNodes: 0,
    cancelledNodes: 0,
    updatedAt: "2026-12-22T09:00:15.200Z",
  },
};

const BASELINE_VERSION: WorkflowVersionDetailDto = {
  id: VER_ID,
  workflowId: WF_ID,
  versionNumber: 2,
  snapshotName: "Order Sync",
  graphHash: "hash-v2",
  createdAt: "2026-12-22T08:00:00.000Z",
  graphJson: {
    schemaVersion: "1.0",
    nodes: [
      { id: "manual_trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 200, y: 20 }, config: {} },
      { id: "http_request_1", type: "http_request", version: 1, label: "POST CRM", position: { x: 200, y: 150 }, config: { method: "POST", url: "https://crm.example.com", timeoutMs: 15000 } },
    ],
    edges: [{ id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" }],
  },
};

const REPAIR_RESPONSE: SelfHealingResponseDto = {
  executionId: EXEC_ID,
  workflowId: WF_ID,
  workflowVersionId: VER_ID,
  failedNodeId: "http_request_1",
  resultState: "REPAIR_PROPOSED",
  staleVersionWarning: {
    isStale: true,
    executionVersionNumber: 2,
    latestVersionNumber: 3,
    message: "Execution ran on v2, but latest version is v3.",
  },
  deterministicClassification: {
    category: "TIMEOUT",
    confidence: "HIGH",
    isLikelyWorkflowFixable: true,
    rationale: "HTTP request exceeded configured 15000ms timeout.",
  },
  diagnosis: {
    failureCategory: "TIMEOUT",
    summary: "CRM endpoint timed out before responding.",
    detailedExplanation: "The HTTP request node hit the 15s timeout while waiting for CRM.",
    probableRootCause: "Configured timeoutMs (15000) is too short for peak CRM latency.",
    confidence: "HIGH",
    discrepancyNote: null,
    evidenceRefs: [
      {
        kind: "error",
        nodeId: "http_request_1",
        errorCategory: "TIMEOUT",
        timestamp: "2026-12-22T09:00:15.200Z",
        detail: "Timed out after 15000ms.",
      },
    ],
    alternativeCauses: ["CRM upstream outage"],
    missingInformation: ["Upstream P99 latency metrics"],
    fixableViaWorkflowChange: true,
  },
  repairProposal: {
    proposalId: "repair-1",
    workflowId: WF_ID,
    workflowVersionId: VER_ID,
    executionId: EXEC_ID,
    summary: "Increase http_request_1 timeout from 15s to 45s.",
    proposedGraph: {
      schemaVersion: "1.0",
      nodes: [
        { id: "manual_trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 200, y: 20 }, config: {} },
        { id: "http_request_1", type: "http_request", version: 1, label: "POST CRM", position: { x: 200, y: 150 }, config: { method: "POST", url: "https://crm.example.com", timeoutMs: 45000 } },
      ],
      edges: [{ id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" }],
    },
    changes: [
      {
        type: "UPDATE_NODE_CONFIG",
        targetNodeId: "http_request_1",
        field: "timeoutMs",
        originalValue: 15000,
        proposedValue: 45000,
        reason: "Allow headroom for slow CRM responses.",
      },
    ],
    affectedNodeIds: ["http_request_1"],
    addedNodeIds: [],
    removedNodeIds: [],
    updatedEdgeIds: [],
    assumptions: ["CRM eventually completes within 45s."],
    requiredInputs: [],
    risks: ["Longer worker slot occupancy during outages."],
    warnings: ["Verify upstream SLA before increasing timeout."],
    validation: { valid: true, errors: [], warnings: [] },
  },
  evidenceSummary: {
    logCount: 4,
    truncatedOutputs: true,
    missingLogs: false,
    upstreamNodeCount: 1,
  },
  provider: { name: "openai_compatible", model: "gpt-test" },
  diagnosedAt: "2026-12-22T10:40:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 21 — Self-Healing Repair UI", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls POST /ai/executions/:id/diagnose, renders evidence & repair diff, shows capability notice, and never issues PATCH/execute/approve requests", async () => {
    let diagnoseBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes(`/ai/executions/${EXEC_ID}/diagnose`) && init?.method === "POST") {
        diagnoseBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(jsonResponse(REPAIR_RESPONSE, 200));
      }
      if (url.includes(`/workflows/${WF_ID}/versions/${VER_ID}`)) {
        return Promise.resolve(jsonResponse(BASELINE_VERSION));
      }
      if (url.endsWith(`/executions/${EXEC_ID}`)) {
        return Promise.resolve(jsonResponse(FAILED_EXEC));
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/executions/${EXEC_ID}/diagnose?focusNodeId=http_request_1`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const btn = await screen.findByRole("button", { name: "Diagnose failure" });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(diagnoseBody).toEqual({
        includeRepairProposal: true,
        focusNodeId: "http_request_1",
      });
    });

    // Mandatory capability notice shown verbatim & no Approve/Apply button exists.
    expect(
      await screen.findByText(
        /This is a suggested repair only\. FlowForge does not currently support applying or saving repair proposals from this screen\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve|apply/i })).not.toBeInTheDocument();

    // Evidence, stale warning, truncated indicator, and structured change shown.
    expect(screen.getByText("Truncated outputs")).toBeInTheDocument();
    expect(screen.getByText("Execution ran on v2, but latest version is v3.")).toBeInTheDocument();
    expect(screen.getByText("UPDATE_NODE_CONFIG")).toBeInTheDocument();
    expect(screen.getByText("Longer worker slot occupancy during outages.")).toBeInTheDocument();

    // Never sends PATCH or execute.
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== "PATCH")).toBe(true);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/execute"))).toBe(true);

    // Dismiss view clears local state only (no extra network call).
    const callsBefore = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Dismiss view" }));
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
    expect(screen.queryByText("Suggested repair")).not.toBeInTheDocument();
  });

  it("renders NO_WORKFLOW_REPAIR_RECOMMENDED and INSUFFICIENT_EVIDENCE honestly without fabricating proposals", async () => {
    let mode: "no_repair" | "insufficient" = "no_repair";
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes(`/ai/executions/${EXEC_ID}/diagnose`) && init?.method === "POST") {
          const payload: SelfHealingResponseDto = {
            ...REPAIR_RESPONSE,
            resultState:
              mode === "no_repair" ? "NO_WORKFLOW_REPAIR_RECOMMENDED" : "INSUFFICIENT_EVIDENCE",
            repairProposal: null,
            evidenceSummary: {
              logCount: 0,
              truncatedOutputs: false,
              missingLogs: true,
              upstreamNodeCount: 0,
            },
          };
          return Promise.resolve(jsonResponse(payload, 200));
        }
        return Promise.resolve(jsonResponse(FAILED_EXEC));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/executions/${EXEC_ID}/diagnose`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Diagnose failure" }));
    expect(await screen.findByText(/No workflow repair recommended\./i)).toBeInTheDocument();
    expect(screen.getByText("Missing logs")).toBeInTheDocument();
    expect(screen.queryByText("Suggested repair")).not.toBeInTheDocument();

    mode = "insufficient";
    fireEvent.click(screen.getByRole("button", { name: "Diagnose failure" }));
    expect(await screen.findByText(/Insufficient evidence\./i)).toBeInTheDocument();
    expect(screen.queryByText("Suggested repair")).not.toBeInTheDocument();
  });

  it("disables diagnosis on non-eligible executions and surfaces backend error codes (409/429/503)", async () => {
    let diagStatus = 429;
    let diagCode = "AI_RATE_LIMITED";

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes(`/ai/executions/${EXEC_ID}/diagnose`) && init?.method === "POST") {
          return Promise.resolve(
            jsonResponse({ error: { code: diagCode, message: "Failure message." } }, diagStatus),
          );
        }
        return Promise.resolve(jsonResponse(FAILED_EXEC));
      }),
    );

    const { unmount } = render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/executions/${EXEC_ID}/diagnose`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Diagnose failure" }));
    expect(await screen.findByText("Rate limit reached")).toBeInTheDocument();
    expect(screen.getByText("AI_RATE_LIMITED")).toBeInTheDocument();

    diagStatus = 503;
    diagCode = "AI_NOT_CONFIGURED";
    fireEvent.click(screen.getByRole("button", { name: "Diagnose failure" }));
    expect(await screen.findByText("AI provider not configured")).toBeInTheDocument();
    unmount();

    // Non-eligible COMPLETED execution hides the Diagnose button.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ ...FAILED_EXEC, status: "COMPLETED" }))),
    );
    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/executions/${EXEC_ID}/diagnose`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );
    expect(await screen.findByText(/only available for terminal/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Diagnose failure" })).not.toBeInTheDocument();
  });
});
