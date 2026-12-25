import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import { clearOverviewCache } from "./use-overview-data";
import type { ExecutionListResponse, WorkflowListResponse } from "./types";

const nowIso = new Date().toISOString();
const fiveMinAgoIso = new Date(Date.now() - 5 * 60_000).toISOString();
const oneHourAgoIso = new Date(Date.now() - 60 * 60_000).toISOString();

const WORKFLOW_1 = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "ws-1",
  createdById: "user-1",
  name: "Customer Onboarding Sync",
  description: "Syncs registered users to CRM",
  status: "ACTIVE" as const,
  schemaVersion: "1.0.0",
  draftRevision: 4,
  activeVersionId: "ver-2",
  latestVersionNumber: 2,
  createdAt: oneHourAgoIso,
  updatedAt: fiveMinAgoIso,
};

const WORKFLOW_2 = {
  id: "22222222-2222-4222-8222-222222222222",
  workspaceId: "ws-1",
  createdById: "user-1",
  name: "Nightly Digest Builder",
  description: null,
  status: "DRAFT" as const,
  schemaVersion: "1.0.0",
  draftRevision: 1,
  activeVersionId: null,
  latestVersionNumber: 0,
  createdAt: oneHourAgoIso,
  updatedAt: oneHourAgoIso,
};

const EXEC_SUCCEEDED = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  workspaceId: "ws-1",
  workflowId: WORKFLOW_1.id,
  workflowVersionId: "ver-2",
  triggerType: "WEBHOOK" as const,
  status: "COMPLETED" as const,
  errorCode: null,
  errorMessage: null,
  correlationId: "corr-1",
  triggeredById: null,
  queuedAt: fiveMinAgoIso,
  startedAt: fiveMinAgoIso,
  finishedAt: new Date(Date.parse(fiveMinAgoIso) + 2340).toISOString(),
  resumeAt: null,
  durationMs: 2340,
};

const EXEC_FAILED = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  workspaceId: "ws-1",
  workflowId: "99999999-9999-4999-8999-999999999999",
  workflowVersionId: "ver-1",
  triggerType: "SCHEDULE" as const,
  status: "FAILED" as const,
  errorCode: "HTTP_TIMEOUT",
  errorMessage: "Upstream endpoint timed out after 30s.",
  correlationId: "corr-2",
  triggeredById: null,
  queuedAt: nowIso,
  startedAt: nowIso,
  finishedAt: nowIso,
  resumeAt: null,
  durationMs: 30000,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderOverview() {
  return render(
    <SignedInProviders>
      <MemoryRouter initialEntries={["/"]}>
        <AppRoutes />
      </MemoryRouter>
    </SignedInProviders>,
  );
}

describe("OverviewPage (Phase 13)", () => {
  beforeEach(() => {
    clearOverviewCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders all sections in order with real API data and resolves workflow names", async () => {
    const workflowsPayload: WorkflowListResponse = {
      items: [WORKFLOW_1, WORKFLOW_2],
      pageInfo: { hasMore: false, nextCursor: null },
    };
    const executionsPayload: ExecutionListResponse = {
      items: [EXEC_FAILED, EXEC_SUCCEEDED],
      pageInfo: { hasMore: false, nextCursor: null },
    };

    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/workflows")) {
        return Promise.resolve(jsonResponse(workflowsPayload));
      }
      return Promise.resolve(jsonResponse(executionsPayload));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderOverview();

    // Header
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
    expect(screen.getAllByText("Your workflow operations at a glance.").length).toBeGreaterThan(0);

    // Loading skeletons appear before resolution
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);

    // Needs Attention shows failed execution with short UUID fallback & error message
    const attention = await screen.findByRole("region", { name: "Needs Attention" });
    expect(await within(attention).findByText("Upstream endpoint timed out after 30s.")).toBeInTheDocument();
    expect(within(attention).getByText("HTTP_TIMEOUT")).toBeInTheDocument();
    expect(within(attention).getByText("99999999…")).toBeInTheDocument();
    expect(within(attention).getByRole("link", { name: "Open Executions" })).toHaveAttribute(
      "href",
      "/executions",
    );

    // Operational Summary shows exact counts per metric label
    const summary = screen.getByRole("region", { name: "Operational Summary" });
    const metricValue = (label: string) =>
      within(summary).getByText(label).parentElement?.querySelector("dd")?.textContent;
    expect(metricValue("Workflows")).toBe("2");
    expect(metricValue("Active workflows")).toBe("1");
    expect(metricValue("Executions")).toBe("2");
    expect(metricValue("Succeeded")).toBe("1");
    expect(metricValue("Failed")).toBe("1");

    // Recent Executions resolves known workflow name and formats duration
    const recentExecs = screen.getByRole("region", { name: "Recent Executions" });
    expect(within(recentExecs).getByText("Customer Onboarding Sync")).toBeInTheDocument();
    expect(within(recentExecs).getByText("2.3 s")).toBeInTheDocument();
    expect(within(recentExecs).getByText("Webhook")).toBeInTheDocument();
    expect(within(recentExecs).getByText("Schedule")).toBeInTheDocument();

    // Recently Updated Workflows shows status and version/draft revision
    const recentWfs = screen.getByRole("region", { name: "Recently Updated Workflows" });
    expect(within(recentWfs).getByText("Customer Onboarding Sync")).toBeInTheDocument();
    expect(within(recentWfs).getByText("v2")).toBeInTheDocument();
    expect(within(recentWfs).getByText("Draft r1")).toBeInTheDocument();

    // Only 2 API calls (no redundant status=FAILED request when hasMore === false)
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("status=FAILED"))).toBe(true);

    // Section ordering
    const headings = screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent);
    expect(headings).toEqual([
      "Needs Attention",
      "Operational Summary",
      "Recent Executions",
      "Recently Updated Workflows",
    ]);
  });

  it("shows restrained healthy state and empty states when workspace has no failures or rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/workflows")) {
          return Promise.resolve(jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }));
        }
        return Promise.resolve(jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }));
      }),
    );

    renderOverview();

    expect(await screen.findByText("No failed executions")).toBeInTheDocument();
    expect(
      screen.getByText(/Trigger health warnings are not exposed by a workspace-wide API/i),
    ).toBeInTheDocument();
    expect(screen.getByText("No executions yet")).toBeInTheDocument();
    expect(screen.getByText("No workflows yet")).toBeInTheDocument();
  });

  it("displays truncated count indicator and fetches failed executions when hasMore is true", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/workflows")) {
        return Promise.resolve(
          jsonResponse({ items: [WORKFLOW_1], pageInfo: { hasMore: true, nextCursor: "next-w" } }),
        );
      }
      if (url.includes("status=FAILED")) {
        return Promise.resolve(
          jsonResponse({ items: [EXEC_FAILED], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(
        jsonResponse({ items: [EXEC_SUCCEEDED], pageInfo: { hasMore: true, nextCursor: "next-e" } }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderOverview();

    const attention = await screen.findByRole("region", { name: "Needs Attention" });
    expect(await within(attention).findByText("Upstream endpoint timed out after 30s.")).toBeInTheDocument();

    const summary = screen.getByRole("region", { name: "Operational Summary" });
    expect(within(summary).getAllByText("1+").length).toBeGreaterThanOrEqual(2);
    expect(within(summary).getAllByText("First 100 loaded")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows unified authentication-required state on 401 without fabricating zero metrics", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({ code: "UNAUTHENTICATED", message: "Authentication is required." }, 401),
        ),
      ),
    );

    renderOverview();

    expect(await screen.findByText("Authentication required")).toBeInTheDocument();
    expect(screen.getByText("Not signed in")).toBeInTheDocument();
    expect(screen.queryByText("Operational Summary")).not.toBeInTheDocument();
  });

  it("isolates partial API failures and supports retrying failed sections", async () => {
    let failExecutions = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/workflows")) {
          return Promise.resolve(
            jsonResponse({ items: [WORKFLOW_1], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        if (failExecutions) {
          return Promise.resolve(
            jsonResponse({ code: "INTERNAL_ERROR", message: "Executions service unavailable." }, 500),
          );
        }
        return Promise.resolve(
          jsonResponse({ items: [EXEC_SUCCEEDED], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }),
    );

    renderOverview();

    // Workflow section still renders accurately
    const recentWfs = await screen.findByRole("region", { name: "Recently Updated Workflows" });
    expect(await within(recentWfs).findByText("Customer Onboarding Sync")).toBeInTheDocument();

    // Execution metrics clearly show Unavailable instead of 0
    const summary = screen.getByRole("region", { name: "Operational Summary" });
    expect(within(summary).getAllByText("Unavailable")).toHaveLength(3);

    // Retry execution fetch
    failExecutions = false;
    const recentExecs = screen.getByRole("region", { name: "Recent Executions" });
    fireEvent.click(within(recentExecs).getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(within(recentExecs).getByText("2.3 s")).toBeInTheDocument();
    });
  });

  it("refreshes data when clicking the header Refresh button", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        callCount += 1;
        if (url.includes("/workflows")) {
          return Promise.resolve(
            jsonResponse({ items: [WORKFLOW_1], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(
          jsonResponse({ items: [EXEC_SUCCEEDED], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }),
    );

    renderOverview();
    expect(await screen.findByText("No failed executions")).toBeInTheDocument();
    expect(callCount).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Refresh overview data" }));
    await waitFor(() => {
      expect(callCount).toBe(4);
    });
  });
});
