import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail } from "@/features/workflows/types";
import type { AiWorkflowProposalDto } from "./types";

const WF_ID = "11111111-1111-4111-8111-111111111111";

const BASE_WORKFLOW: WorkflowDetail = {
  id: WF_ID,
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Order Router",
  description: "Existing production draft",
  status: "DRAFT",
  schemaVersion: "1.0",
  draftRevision: 3,
  activeVersionId: null,
  latestVersionNumber: 1,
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
        position: { x: 200, y: 20 },
        config: { samplePayload: {} },
      },
      {
        id: "delay_1",
        type: "delay",
        version: 1,
        label: "Old Wait",
        position: { x: 200, y: 150 },
        config: { duration: 1000, unit: "ms" },
      },
    ],
    edges: [
      { id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "delay_1", targetHandle: "input" },
    ],
  },
};

const VALID_PROPOSAL: AiWorkflowProposalDto = {
  proposalId: "prop-20",
  suggestedName: "Order Router v2",
  description: "Replace delay with HTTP POST to CRM.",
  graph: {
    schemaVersion: "1.0",
    nodes: [
      {
        id: "manual_trigger_1",
        type: "manual_trigger",
        version: 1,
        label: "Start",
        position: { x: 200, y: 20 },
        config: { samplePayload: {} },
      },
      {
        id: "http_request_1",
        type: "http_request",
        version: 1,
        label: "Notify CRM",
        position: { x: 200, y: 150 },
        config: {
          method: "POST",
          url: "https://crm.example.com/hook",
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
      { id: "e2", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" },
    ],
  },
  explanation: "Replaces the delay node with a POST request to the CRM endpoint.",
  nodeExplanations: [],
  assumptions: [],
  warnings: ["Confirm CRM endpoint authorization before executing."],
  requiredInputs: [],
  validation: { valid: true, errors: [], warnings: [] },
  provider: { name: "openai_compatible", model: "gpt-test" },
  generatedAt: "2026-12-22T10:30:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 20 — Visual Change Review, Approval & Optimistic Concurrency", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares proposal against saved draft, shows honest Case B note, never sends invented fields, rejects cleanly without saving, and applies with expectedRevision on approval", async () => {
    let genBody: Record<string, unknown> | null = null;
    let patchCalls = 0;
    let patchBody: Record<string, unknown> | null = null;

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
        genBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(jsonResponse(VALID_PROPOSAL, 200));
      }
      if (url.includes(`/workflows/${WF_ID}`) && init?.method === "PATCH") {
        patchCalls += 1;
        patchBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(
          jsonResponse({
            ...BASE_WORKFLOW,
            draftGraph: VALID_PROPOSAL.graph,
            draftRevision: 4,
          }),
        );
      }
      if (url.includes(`/workflows/${WF_ID}`)) {
        return Promise.resolve(jsonResponse(BASE_WORKFLOW));
      }
      if (url.includes("/workflows?")) {
        return Promise.resolve(
          jsonResponse({ items: [BASE_WORKFLOW], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/ai-builder?compareWorkflowId=${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText(/Backend capability note/i)).toBeInTheDocument();

    const input = screen.getByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "Replace the delay node with a POST request to CRM." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));

    // Verifies strictly no invented fields sent to stateless generate endpoint.
    await waitFor(() => {
      expect(genBody).toEqual({
        description: "Replace the delay node with a POST request to CRM.",
        clarifications: [],
      });
    });

    // Switch to Compare & review.
    fireEvent.click(await screen.findByRole("button", { name: /Compare & review/i }));
    expect(await screen.findByText("+1 added nodes")).toBeInTheDocument();
    expect(screen.getByText("−1 removed nodes")).toBeInTheDocument();
    expect(screen.getByText("Ready for review")).toBeInTheDocument();

    // Approve & apply with confirmation -> full draft replacement warning & PATCH with expectedRevision: 3.
    fireEvent.click(screen.getByRole("button", { name: "Approve & apply" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Replace entire workflow draft?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Full draft replacement — not a selective merge/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/expectedRevision: r3/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/activate or execute the workflow/i)).toBeInTheDocument();

    const confirmBtn = within(dialog).getByRole("button", { name: "Replace draft & save" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(patchCalls).toBe(1));
    expect(patchBody).toEqual({
      draftGraph: VALID_PROPOSAL.graph,
      expectedRevision: 3,
    });
    expect(await screen.findByText("Applied to draft workflow.")).toBeInTheDocument();
    expect(screen.getByText("Approved")).toBeInTheDocument();
    // Target workflow dropdown label updates to the refreshed revision (r4).
    expect(
      screen.getByRole("combobox", { name: "Select target workflow for comparison" }),
    ).toHaveTextContent("Order Router (r4)");
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/execute"))).toBe(true);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/refine"))).toBe(true);
  });

  it("handles 409 revision conflict by marking proposal Stale and blocking further approval", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          return Promise.resolve(jsonResponse(VALID_PROPOSAL, 200));
        }
        if (url.includes(`/workflows/${WF_ID}`) && init?.method === "PATCH") {
          return Promise.resolve(
            jsonResponse({ error: { code: "REVISION_CONFLICT", message: "Conflict" } }, 409),
          );
        }
        if (url.includes(`/workflows/${WF_ID}`)) {
          return Promise.resolve(jsonResponse(BASE_WORKFLOW));
        }
        if (url.includes("/workflows?")) {
          return Promise.resolve(
            jsonResponse({ items: [BASE_WORKFLOW], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/ai-builder?compareWorkflowId=${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const input = await screen.findByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "Replace the delay node with a POST request to CRM." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));
    fireEvent.click(await screen.findByRole("button", { name: /Compare & review/i }));

    fireEvent.click(await screen.findByRole("button", { name: "Approve & apply" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace draft & save" }));

    expect(await screen.findByText(/Revision conflict \(409\)/i)).toBeInTheDocument();
    expect(screen.getByText("Stale")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve & apply" })).toBeDisabled();
  });

  it("discards proposal on Reject without sending any save request", async () => {
    let patchCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          return Promise.resolve(jsonResponse(VALID_PROPOSAL, 200));
        }
        if (init?.method === "PATCH") {
          patchCalls += 1;
        }
        if (url.includes(`/workflows/${WF_ID}`)) {
          return Promise.resolve(jsonResponse(BASE_WORKFLOW));
        }
        if (url.includes("/workflows?")) {
          return Promise.resolve(
            jsonResponse({ items: [BASE_WORKFLOW], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/ai-builder?compareWorkflowId=${WF_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const input = await screen.findByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "Replace the delay node with a POST request to CRM." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));
    fireEvent.click(await screen.findByRole("button", { name: /Compare & review/i }));

    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve & apply" })).toBeDisabled();
    expect(patchCalls).toBe(0);
  });
});
