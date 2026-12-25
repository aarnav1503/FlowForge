import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail } from "@/features/workflows/types";

const WF_ID = "11111111-1111-4111-8111-111111111111";

function makeWorkflow(overrides: Partial<WorkflowDetail> = {}): WorkflowDetail {
  return {
    id: WF_ID,
    workspaceId: "ws-1",
    createdById: "u-1",
    name: "Order Sync Flow",
    description: "Test workflow",
    status: "DRAFT",
    schemaVersion: "1.0",
    draftRevision: 2,
    activeVersionId: null,
    latestVersionNumber: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    draftGraph: {
      schemaVersion: "1.0",
      nodes: [],
      edges: [],
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(code: string, message: string, status: number) {
  return jsonResponse({ error: { code, message, correlationId: "test-corr" } }, status);
}

function renderEditor(path = `/workflows/${WF_ID}`) {
  return render(
    <SignedInProviders>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </SignedInProviders>,
  );
}

describe("WorkflowEditorPage (Phase 15)", () => {
  beforeAll(async () => {
    // Pre-warm lazy route chunk so cold transform under parallel jsdom workers does not trip the 5s test timeout.
    await import("@/features/editor");
  });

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

  it("handles invalid workflow IDs and API errors (404, 401, 403)", async () => {
    const { unmount: u1 } = renderEditor("/workflows/not-a-uuid");
    expect(await screen.findByText("Invalid workflow ID")).toBeInTheDocument();
    u1();

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(errorResponse("WORKFLOW_NOT_FOUND", "Not found.", 404))));
    const { unmount: u2 } = renderEditor();
    expect(await screen.findByText("Workflow not found")).toBeInTheDocument();
    u2();

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(errorResponse("UNAUTHENTICATED", "Sign in.", 401))));
    const { unmount: u3 } = renderEditor();
    expect(await screen.findByText("Authentication required")).toBeInTheDocument();
    u3();

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(errorResponse("FORBIDDEN", "No access.", 403))));
    renderEditor();
    expect(await screen.findByText("Access denied")).toBeInTheDocument();
  });

  it("inserts nodes via picker, edits config preserving unedited fields, supports undo/redo, save, and leave guard", async () => {
    let savedBody: { draftGraph: { nodes: Array<Record<string, unknown>> }; expectedRevision: number } | null = null;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        savedBody = JSON.parse(String(init.body));
        return Promise.resolve(
          jsonResponse(makeWorkflow({ draftRevision: 3, draftGraph: savedBody!.draftGraph })),
        );
      }
      return Promise.resolve(jsonResponse(makeWorkflow()));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderEditor();
    expect(await screen.findByText("Empty workflow canvas")).toBeInTheDocument();

    // Open node picker, filter, and insert HTTP Request
    fireEvent.click(screen.getByRole("button", { name: "Add first node" }));
    const picker = await screen.findByRole("dialog", { name: "Add node" });
    fireEvent.change(within(picker).getByRole("searchbox", { name: "Search nodes" }), {
      target: { value: "http" },
    });
    fireEvent.click(within(picker).getByRole("button", { name: /HTTP Request/i }));

    // Node is inserted, selected in inspector, and marks unsaved changes
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    const urlInput = screen.getByLabelText(/^URL/);
    fireEvent.change(urlInput, { target: { value: "https://api.example.com/orders" } });

    // Typing Backspace inside input must NOT delete the selected node
    fireEvent.keyDown(urlInput, { key: "Backspace" });
    expect(screen.getByLabelText(/^URL/)).toBeInTheDocument();

    // Unsaved leave confirmation dialog when clicking Back to workflows
    fireEvent.click(screen.getByRole("button", { name: "Back to workflows" }));
    expect(await screen.findByRole("dialog", { name: "Unsaved changes" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    // Manual save via Save button sends PATCH with expectedRevision=2
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(savedBody).not.toBeNull();
      expect(savedBody?.expectedRevision).toBe(2);
      const savedNode = savedBody?.draftGraph.nodes[0];
      expect(savedNode?.type).toBe("http_request");
      expect((savedNode?.config as Record<string, unknown>).url).toBe(
        "https://api.example.com/orders",
      );
      // Preserved unedited defaults
      expect((savedNode?.config as Record<string, unknown>).followRedirects).toBe(true);
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();

    // Undo and redo via keyboard
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(screen.getByDisplayValue("https://api.example.com/orders")).toBeInTheDocument();
  });

  it("handles save failure and 409 revision conflict gracefully while preserving local edits", async () => {
    let statusToReturn = 500;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return Promise.resolve(
            errorResponse(
              statusToReturn === 409 ? "DRAFT_REVISION_CONFLICT" : "INTERNAL_ERROR",
              statusToReturn === 409 ? "Modified elsewhere." : "Server unavailable.",
              statusToReturn,
            ),
          );
        }
        return Promise.resolve(jsonResponse(makeWorkflow()));
      }),
    );

    renderEditor();
    expect(await screen.findByText("Empty workflow canvas")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add first node" }));
    const picker = await screen.findByRole("dialog", { name: "Add node" });
    fireEvent.click(within(picker).getByRole("button", { name: /Manual Trigger/i }));

    // 500 Save failure preserves node and shows Retry save
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Save failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry save" })).toBeInTheDocument();
    expect(screen.getByLabelText("Label")).toHaveValue("Manual Trigger");

    // 409 Conflict shows Conflict badge and Reload latest button
    statusToReturn = 409;
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    expect(await screen.findByText("Conflict")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });

  it("renders unknown node types safely in read-only mode preserving raw JSON config", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(
            makeWorkflow({
              draftGraph: {
                schemaVersion: "1.0",
                nodes: [
                  {
                    id: "custom_unknown_1",
                    type: "future_node",
                    version: 9,
                    position: { x: 120, y: 120 },
                    config: { keepMe: "yes-value" },
                  },
                ],
                edges: [],
              },
            }),
          ),
        ),
      ),
    );

    renderEditor();
    const nodeEl = await screen.findByText("future_node");
    fireEvent.click(nodeEl);
    expect(await screen.findByText("Unsupported node type")).toBeInTheDocument();
    expect(screen.getByText(/keepMe/)).toBeInTheDocument();
  });
});
