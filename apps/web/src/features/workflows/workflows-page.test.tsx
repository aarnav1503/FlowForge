import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail, WorkflowListResponse, WorkflowSummary } from "./types";

const nowIso = new Date().toISOString();
const oneHourAgoIso = new Date(Date.now() - 3600_000).toISOString();
const twoDaysAgoIso = new Date(Date.now() - 2 * 86400_000).toISOString();

const WF_ALPHA: WorkflowSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Alpha Sync",
  description: "Syncs alpha records",
  status: "ACTIVE",
  schemaVersion: "1.0.0",
  draftRevision: 3,
  activeVersionId: "v-1",
  latestVersionNumber: 1,
  createdAt: twoDaysAgoIso,
  updatedAt: nowIso,
};

const WF_ZETA: WorkflowSummary = {
  id: "22222222-2222-4222-8222-222222222222",
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Zeta Cleanup",
  description: null,
  status: "DRAFT",
  schemaVersion: "1.0.0",
  draftRevision: 1,
  activeVersionId: null,
  latestVersionNumber: 0,
  createdAt: twoDaysAgoIso,
  updatedAt: oneHourAgoIso,
};

const WF_DETAIL: WorkflowDetail = {
  ...WF_ALPHA,
  draftGraph: {
    nodes: [{ id: "n1" }, { id: "n2" }],
    edges: [{ id: "e1" }],
  },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(code: string, message: string, status: number) {
  return jsonResponse({ error: { code, message, correlationId: "test-corr" } }, status);
}

function renderWorkflows() {
  return render(
    <SignedInProviders>
      <MemoryRouter initialEntries={["/workflows"]}>
        <AppRoutes />
      </MemoryRouter>
    </SignedInProviders>,
  );
}

describe("WorkflowsPage (Phase 14)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders populated workflows table, loading state, and inspects details via GET /workflows/:id", async () => {
    // Hold the list response back so the loading state stays on screen until it has been checked.
    let releaseList = () => {};
    const listHeld = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes(`/workflows/${WF_ALPHA.id}`) && (!init?.method || init.method === "GET")) {
        return Promise.resolve(jsonResponse(WF_DETAIL));
      }
      const list: WorkflowListResponse = {
        items: [WF_ALPHA, WF_ZETA],
        pageInfo: { hasMore: false, nextCursor: null },
      };
      return listHeld.then(() => jsonResponse(list));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWorkflows();

    expect(await screen.findByRole("heading", { level: 1, name: "Workflows" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading workflows" })).toBeInTheDocument();
    releaseList();

    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();
    expect(screen.getByText("Zeta Cleanup")).toBeInTheDocument();
    expect(screen.getByText("v1")).toBeInTheDocument();
    expect(screen.getByText("Draft r1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View details for Alpha Sync" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("2 nodes, 1 edge")).toBeInTheDocument();
  });

  it("renders empty workspace state with working Create workflow button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }))),
    );

    renderWorkflows();
    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Create workflow" })).toHaveLength(2);
  });

  it("performs debounced server-side name search, status filtering, and clear action", async () => {
    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get("search") === "missing") {
        return Promise.resolve(jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }));
      }
      return Promise.resolve(jsonResponse({ items: [WF_ALPHA], pageInfo: { hasMore: false, nextCursor: null } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWorkflows();
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();

    // Filter by status
    fireEvent.click(screen.getByRole("button", { name: "Draft" }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("status=DRAFT"))).toBe(true);
    });

    // Search with no matches
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workflows by name" }), {
      target: { value: "missing" },
    });
    expect(await screen.findByText("No matching workflows", {}, { timeout: 2000 })).toBeInTheDocument();

    // Clear filters restores list
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();
  });

  it("supports page-level sorting by Name A–Z and Name Z–A", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(jsonResponse({ items: [WF_ALPHA, WF_ZETA], pageInfo: { hasMore: false, nextCursor: null } })),
      ),
    );

    renderWorkflows();
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();

    // Open Radix Select sort menu and choose Name (Z–A, page)
    fireEvent.click(screen.getByRole("combobox", { name: "Sort workflows" }));
    fireEvent.click(await screen.findByRole("option", { name: "Name (Z–A, page)" }));

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByText("Zeta Cleanup")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Alpha Sync")).toBeInTheDocument();
    expect(screen.getByText(/Sorting applies to current page/i)).toBeInTheDocument();
  });

  it("handles cursor pagination and preserves existing rows on pagination failure", async () => {
    let failPage2 = false;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("cursor=cursor-2")) {
        if (failPage2) {
          return Promise.resolve(errorResponse("INTERNAL_SERVER_ERROR", "Cursor query failed.", 500));
        }
        return Promise.resolve(
          jsonResponse({ items: [WF_ZETA], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(
        jsonResponse({ items: [WF_ALPHA], pageInfo: { hasMore: true, nextCursor: "cursor-2" } }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWorkflows();
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();

    // Navigate to page 2 successfully
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Zeta Cleanup")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();

    // Go back to page 1
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();

    // Simulate failure on next page fetch -> keeps Alpha Sync visible with Retry
    failPage2 = true;
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Failed to load page/i)).toBeInTheDocument();
    expect(screen.getByText("Alpha Sync")).toBeInTheDocument();

    // Retry succeeds
    failPage2 = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Zeta Cleanup")).toBeInTheDocument();
  });

  it("validates and creates a workflow, refreshes the list, and handles API errors", async () => {
    let failCreate = true;
    let items: WorkflowSummary[] = [];
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        if (failCreate) {
          return Promise.resolve(errorResponse("FORBIDDEN", "Requires EDITOR role.", 403));
        }
        const created: WorkflowDetail = {
          ...WF_ZETA,
          id: "33333333-3333-4333-8333-333333333333",
          name: "New Created Flow",
          description: "Test description",
          draftGraph: { nodes: [], edges: [] },
        };
        items = [created];
        return Promise.resolve(jsonResponse(created, 201));
      }
      return Promise.resolve(jsonResponse({ items, pageInfo: { hasMore: false, nextCursor: null } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWorkflows();
    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Create workflow" })[0]!);
    const dialog = await screen.findByRole("dialog");

    // Inline validation blocks empty name
    fireEvent.click(within(dialog).getByRole("button", { name: "Create workflow" }));
    expect(within(dialog).getByText("Workflow name is required.")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: "New Created Flow" } });
    fireEvent.change(within(dialog).getByLabelText(/Description/), { target: { value: "Test description" } });

    // Permission error surfaced clearly
    fireEvent.click(within(dialog).getByRole("button", { name: "Create workflow" }));
    expect(await within(dialog).findByText(/permission to create workflows/i)).toBeInTheDocument();

    // Retry succeeds
    failCreate = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Create workflow" }));
    expect(await screen.findByText('Created workflow "New Created Flow".')).toBeInTheDocument();
    expect(await screen.findByText("New Created Flow")).toBeInTheDocument();
  });

  it("edits metadata with expectedRevision and handles 409 conflict and destructive delete", async () => {
    let conflictOnPatch = true;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { expectedRevision: number; name: string };
        expect(body.expectedRevision).toBe(3);
        if (conflictOnPatch) {
          return Promise.resolve(errorResponse("DRAFT_REVISION_CONFLICT", "Modified elsewhere.", 409));
        }
        return Promise.resolve(jsonResponse({ ...WF_ALPHA, name: body.name, draftRevision: 4, draftGraph: {} }));
      }
      if (init?.method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(jsonResponse({ items: [WF_ALPHA], pageInfo: { hasMore: false, nextCursor: null } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWorkflows();
    expect(await screen.findByText("Alpha Sync")).toBeInTheDocument();

    // Edit metadata -> 409 conflict message
    fireEvent.click(screen.getByRole("button", { name: "Edit Alpha Sync" }));
    const editDialog = await screen.findByRole("dialog");
    fireEvent.change(within(editDialog).getByLabelText(/Name/), { target: { value: "Alpha Renamed" } });
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save changes" }));
    expect(await within(editDialog).findByText(/modified elsewhere/i)).toBeInTheDocument();

    // Save again succeeds
    conflictOnPatch = false;
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText('Updated workflow "Alpha Renamed".')).toBeInTheDocument();

    // Delete confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete Alpha Sync" }));
    const deleteDialog = await screen.findByRole("dialog");
    expect(within(deleteDialog).getByText(/preserving immutable version history/i)).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole("button", { name: "Delete workflow" }));
    expect(await screen.findByText('Deleted workflow "Alpha Sync".')).toBeInTheDocument();
  });

  it("shows authentication-required on 401 and permission-denied on 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(errorResponse("UNAUTHENTICATED", "Authentication is required.", 401))),
    );
    const { unmount } = renderWorkflows();
    expect(await screen.findByText("Authentication required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create workflow" })).toBeDisabled();
    unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(errorResponse("FORBIDDEN", "Workspace access denied.", 403))),
    );
    renderWorkflows();
    expect(await screen.findByText("Access denied")).toBeInTheDocument();
    expect(screen.getByText("Workspace access denied.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create workflow" })).toBeDisabled();
  });
});
