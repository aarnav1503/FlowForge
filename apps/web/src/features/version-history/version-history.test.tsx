import type { WorkflowDiffResponseDto } from "@flowforge/shared";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { WorkflowDetail } from "@/features/workflows/types";
import type { WorkflowVersionDetailDto, WorkflowVersionSummaryDto } from "./types";

const WF_ID = "11111111-1111-4111-8111-111111111111";
const V1_ID = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2_ID = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V3_ID = "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const WORKFLOW: WorkflowDetail = {
  id: WF_ID,
  workspaceId: "ws-1",
  createdById: "u-1",
  name: "Invoice Pipeline",
  description: "Automated billing workflow",
  status: "ACTIVE",
  schemaVersion: "1.0",
  draftRevision: 7,
  activeVersionId: V2_ID,
  latestVersionNumber: 3,
  createdAt: "2026-12-20T08:00:00.000Z",
  updatedAt: "2026-12-22T09:00:00.000Z",
  draftGraph: { schemaVersion: "1.0", nodes: [], edges: [] },
};

const VERSIONS: WorkflowVersionSummaryDto[] = [
  {
    id: V3_ID,
    workflowId: WF_ID,
    versionNumber: 3,
    label: "Add transform mapping",
    changeDescription: "Maps CRM fields after POST.",
    source: "MANUAL_SAVE",
    restoredFromVersionId: null,
    snapshotName: "Invoice Pipeline",
    graphHash: "hash-v3-abcdef",
    schemaVersion: "1.0",
    createdById: "u-1",
    createdBy: { id: "u-1", displayName: "Aarnav" },
    isActive: false,
    createdAt: "2026-12-22T09:00:00.000Z",
  },
  {
    id: V2_ID,
    workflowId: WF_ID,
    versionNumber: 2,
    label: "Production HTTP timeout update",
    changeDescription: "Increased timeout to 30s.",
    source: "AUTO_SNAPSHOT_ON_EXECUTE",
    restoredFromVersionId: null,
    snapshotName: "Invoice Pipeline",
    graphHash: "hash-v2-123456",
    schemaVersion: "1.0",
    createdById: "u-1",
    createdBy: { id: "u-1", displayName: "Aarnav" },
    isActive: true,
    createdAt: "2026-12-21T14:00:00.000Z",
  },
  {
    id: V1_ID,
    workflowId: WF_ID,
    versionNumber: 1,
    label: "Initial snapshot",
    changeDescription: null,
    source: "MANUAL_SAVE",
    restoredFromVersionId: null,
    snapshotName: "Invoice Pipeline",
    graphHash: "hash-v1-000000",
    schemaVersion: "1.0",
    createdById: "u-1",
    createdBy: { id: "u-1", displayName: "Aarnav" },
    isActive: false,
    createdAt: "2026-12-20T08:30:00.000Z",
  },
];

const V2_DETAIL: WorkflowVersionDetailDto = {
  ...VERSIONS[1]!,
  graphJson: {
    schemaVersion: "1.0",
    nodes: [
      { id: "manual_trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 200, y: 20 }, config: {} },
      {
        id: "http_request_1",
        type: "http_request",
        version: 1,
        label: "POST CRM",
        position: { x: 200, y: 150 },
        config: { method: "POST", url: "https://crm.example.com/v1", timeoutMs: 30000, nested: { retries: 2 } },
      },
    ],
    edges: [
      { id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" },
    ],
  },
};

const V3_DETAIL: WorkflowVersionDetailDto = {
  ...VERSIONS[0]!,
  graphJson: {
    schemaVersion: "1.0",
    nodes: [
      { id: "manual_trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 200, y: 20 }, config: {} },
      {
        id: "http_request_1",
        type: "http_request",
        version: 1,
        label: "POST CRM",
        position: { x: 200, y: 150 },
        config: { method: "POST", url: "https://crm.example.com/v2", timeoutMs: 45000, nested: { retries: 3 } },
      },
      {
        id: "transform_1",
        type: "transform",
        version: 1,
        label: "Format Output",
        position: { x: 200, y: 280 },
        config: { mode: "replace", mappings: [] },
      },
    ],
    edges: [
      { id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" },
      { id: "e2", source: "http_request_1", sourceHandle: "output", target: "transform_1", targetHandle: "input" },
    ],
  },
};

function makeBackendDiff(overrides: Partial<WorkflowDiffResponseDto> = {}): WorkflowDiffResponseDto {
  return {
    workflowId: WF_ID,
    from: {
      versionId: V2_ID,
      versionNumber: 2,
      graphHash: "hash-v2-123456",
      createdAt: "2026-12-21T14:00:00.000Z",
    },
    to: {
      versionId: V3_ID,
      versionNumber: 3,
      graphHash: "hash-v3-abcdef",
      createdAt: "2026-12-22T09:00:00.000Z",
    },
    summary: {
      addedNodes: 1,
      removedNodes: 0,
      modifiedNodes: 1,
      unchangedNodes: 1,
      addedEdges: 1,
      removedEdges: 0,
      modifiedEdges: 0,
      unchangedEdges: 1,
      metadataChanges: 1,
    },
    addedNodeIds: ["transform_1"],
    removedNodeIds: [],
    modifiedNodeIds: ["http_request_1"],
    addedEdgeIds: ["e2"],
    removedEdgeIds: [],
    modifiedEdgeIds: [],
    nodes: {
      added: [
        {
          nodeId: "transform_1",
          status: "ADDED",
          typeChanged: false,
          versionChanged: false,
          positionChanged: false,
          configChanged: false,
          metadataChanged: false,
          beforeType: null,
          afterType: "transform",
          beforeVersion: null,
          afterVersion: 1,
          beforePosition: null,
          afterPosition: { x: 200, y: 280 },
          configChanges: [],
          metadataChanges: [],
          before: null,
          after: {
            id: "transform_1",
            type: "transform",
            version: 1,
            label: "Format Output",
            position: { x: 200, y: 280 },
            config: { mode: "replace", mappings: [] },
          },
        },
      ],
      removed: [],
      modified: [
        {
          nodeId: "http_request_1",
          status: "MODIFIED",
          typeChanged: false,
          versionChanged: false,
          positionChanged: false,
          configChanged: true,
          metadataChanged: false,
          beforeType: "http_request",
          afterType: "http_request",
          beforeVersion: 1,
          afterVersion: 1,
          beforePosition: { x: 200, y: 150 },
          afterPosition: { x: 200, y: 150 },
          configChanges: [
            {
              path: "headers.apiKey",
              kind: "MODIFIED",
              hasBefore: true,
              hasAfter: true,
              before: "[REDACTED]",
              after: "[REDACTED]",
              redacted: true,
            },
            {
              path: "nested.retries",
              kind: "MODIFIED",
              hasBefore: true,
              hasAfter: true,
              before: 2,
              after: 3,
              redacted: false,
            },
            {
              path: "timeoutMs",
              kind: "MODIFIED",
              hasBefore: true,
              hasAfter: true,
              before: 30000,
              after: 45000,
              redacted: false,
            },
            {
              path: "url",
              kind: "MODIFIED",
              hasBefore: true,
              hasAfter: true,
              before: "https://crm.example.com/v1",
              after: "https://crm.example.com/v2",
              redacted: false,
            },
          ],
          metadataChanges: [],
          before: {
            id: "http_request_1",
            type: "http_request",
            version: 1,
            label: "POST CRM",
            position: { x: 200, y: 150 },
            config: { method: "POST", url: "https://crm.example.com/v1", timeoutMs: 30000 },
          },
          after: {
            id: "http_request_1",
            type: "http_request",
            version: 1,
            label: "POST CRM",
            position: { x: 200, y: 150 },
            config: { method: "POST", url: "https://crm.example.com/v2", timeoutMs: 45000 },
          },
        },
      ],
    },
    edges: {
      added: [
        {
          edgeId: "e2",
          status: "ADDED",
          changes: [],
          before: null,
          after: {
            id: "e2",
            source: "http_request_1",
            sourceHandle: "output",
            target: "transform_1",
            targetHandle: "input",
          },
        },
      ],
      removed: [],
      modified: [],
    },
    metadataChanges: [
      {
        field: "label",
        kind: "MODIFIED",
        hasBefore: true,
        hasAfter: true,
        before: "Production HTTP timeout update",
        after: "Add transform mapping",
      },
    ],
    warnings: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Phase 22 — Version History & Backend Compare Contract Alignment", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the authoritative compare endpoint with exact query params, renders diffs & redaction, and never mutates", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      void init;
      if (url.includes(`/workflows/${WF_ID}/versions/compare`)) {
        return Promise.resolve(jsonResponse(makeBackendDiff()));
      }
      if (url.endsWith(`/versions/${V3_ID}`)) return Promise.resolve(jsonResponse(V3_DETAIL));
      if (url.endsWith(`/versions/${V2_ID}`)) return Promise.resolve(jsonResponse(V2_DETAIL));
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({ items: VERSIONS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Invoice Pipeline — Version History")).toBeInTheDocument();
    expect(screen.getByText(/Current editable draft:/i)).toBeInTheDocument();
    expect(screen.getByText("r7")).toBeInTheDocument();
    const timeline = screen.getByRole("complementary", { name: "Version timeline" });
    expect(within(timeline).getByText("Active")).toBeInTheDocument();
    expect(within(timeline).getByText("Latest")).toBeInTheDocument();
    expect(within(timeline).getByText("Historical")).toBeInTheDocument();
    expect(await screen.findByText(/Read-only snapshot · v3 \(immutable\)/i)).toBeInTheDocument();

    // Clear initial detail calls count so we can verify compare fetches precisely.
    const callsBeforeCompare = fetchMock.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Compare versions" }));
    expect(await screen.findByText("+1 added nodes")).toBeInTheDocument();
    expect(screen.getByText("~1 modified nodes")).toBeInTheDocument();
    expect(screen.getByText("+1 added edges")).toBeInTheDocument();
    expect(screen.getByText("~1 metadata")).toBeInTheDocument();

    const compareCalls = fetchMock.mock.calls.slice(callsBeforeCompare).map(([u]) => String(u));
    const compareUrl = compareCalls.find((u) => u.includes("/versions/compare"));
    expect(compareUrl).toBeDefined();
    const parsedCompare = new URL(compareUrl!);
    expect(parsedCompare.pathname).toContain(`/workflows/${WF_ID}/versions/compare`);
    expect(parsedCompare.searchParams.get("from")).toBe(V2_ID);
    expect(parsedCompare.searchParams.get("to")).toBe(V3_ID);

    // Since unchangedNodes=1, only the base snapshot (v2) may be fetched for unchanged canvas context — never v3.
    await waitFor(() => {
      const postCompareUrls = fetchMock.mock.calls.slice(callsBeforeCompare).map(([u]) => String(u));
      expect(postCompareUrls.some((u) => u.endsWith(`/versions/${V2_ID}`))).toBe(true);
      expect(postCompareUrls.some((u) => u.endsWith(`/versions/${V3_ID}`))).toBe(false);
    });

    // Open Changes tab and verify version metadata changes + inspect config of http_request_1.
    const changesTab = screen.getByRole("tab", { name: /Changes/i });
    fireEvent.mouseDown(changesTab, { button: 0, ctrlKey: false });
    fireEvent.click(changesTab);
    expect(await screen.findByText("Version metadata changes")).toBeInTheDocument();
    const httpRow = (await screen.findByText("http_request_1")).closest("li")!;
    fireEvent.click(within(httpRow).getByRole("button", { name: "Inspect config" }));

    expect(await screen.findByText("headers.apiKey")).toBeInTheDocument();
    expect(screen.getByText(/MODIFIED · redacted/i)).toBeInTheDocument();
    expect(screen.getByText("nested.retries")).toBeInTheDocument();
    expect(screen.getByText("timeoutMs")).toBeInTheDocument();
    expect(screen.getByText("url")).toBeInTheDocument();

    // Strictly read-only: zero POST/PATCH/DELETE calls anywhere.
    expect(
      fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET"),
    ).toBe(true);
  });

  it("skips supplementary snapshot fetches when backend reports zero unchanged nodes and edges", async () => {
    const noUnchangedDiff = makeBackendDiff({
      summary: {
        addedNodes: 1,
        removedNodes: 0,
        modifiedNodes: 1,
        unchangedNodes: 0,
        addedEdges: 1,
        removedEdges: 0,
        modifiedEdges: 0,
        unchangedEdges: 0,
        metadataChanges: 0,
      },
      metadataChanges: [],
    });

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      void init;
      if (url.includes(`/workflows/${WF_ID}/versions/compare`)) {
        return Promise.resolve(jsonResponse(noUnchangedDiff));
      }
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({ items: VERSIONS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions?compareFrom=${V2_ID}&compareTo=${V3_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("+1 added nodes")).toBeInTheDocument();
    const calledUrls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(calledUrls.some((u) => u.includes("/versions/compare"))).toBe(true);
    expect(calledUrls.some((u) => u.endsWith(`/versions/${V2_ID}`))).toBe(false);
    expect(calledUrls.some((u) => u.endsWith(`/versions/${V3_ID}`))).toBe(false);
  });

  it("surfaces compare endpoint errors cleanly without displaying stale diff data", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      void init;
      if (url.includes(`/workflows/${WF_ID}/versions/compare`)) {
        return Promise.resolve(
          jsonResponse(
            {
              error: {
                code: "VERSION_NOT_FOUND",
                message: "One or both workflow versions were not found for this workflow.",
              },
            },
            404,
          ),
        );
      }
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({ items: VERSIONS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions?compareFrom=${V2_ID}&compareTo=${V3_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(
      await screen.findByText("One or both workflow versions were not found for this workflow."),
    ).toBeInTheDocument();
    expect(screen.queryByText("+1 added nodes")).not.toBeInTheDocument();
  });

  it("falls back gracefully with an informational note if supplementary unchanged context snapshot fails", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      void init;
      if (url.includes(`/workflows/${WF_ID}/versions/compare`)) {
        return Promise.resolve(jsonResponse(makeBackendDiff()));
      }
      if (url.endsWith(`/versions/${V2_ID}`)) {
        return Promise.resolve(
          jsonResponse({ error: { code: "SERVER_ERROR", message: "Snapshot unavailable" } }, 500),
        );
      }
      if (url.endsWith(`/versions/${V3_ID}`)) return Promise.resolve(jsonResponse(V3_DETAIL));
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({ items: VERSIONS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions?compareFrom=${V2_ID}&compareTo=${V3_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("+1 added nodes")).toBeInTheDocument();
    expect(
      await screen.findByText(/Unchanged context nodes could not be loaded/i),
    ).toBeInTheDocument();
  });

  it("ignores stale compare responses when versions are swapped before an earlier request resolves", async () => {
    const firstDiff = createDeferred<Response>();
    const secondDiff = createDeferred<Response>();

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      void init;
      if (url.includes(`/workflows/${WF_ID}/versions/compare`)) {
        if (url.includes(`from=${V2_ID}`) && url.includes(`to=${V3_ID}`)) {
          return firstDiff.promise;
        }
        return secondDiff.promise;
      }
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({ items: VERSIONS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions?compareFrom=${V2_ID}&compareTo=${V3_ID}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const swapButton = await screen.findByRole("button", {
      name: "Swap base and compared versions",
    });
    fireEvent.click(swapButton);

    // Resolve the NEW request (v3 -> v2) first.
    secondDiff.resolve(
      jsonResponse(
        makeBackendDiff({
          from: { versionId: V3_ID, versionNumber: 3, graphHash: "h3", createdAt: "2026-12-22T09:00:00.000Z" },
          to: { versionId: V2_ID, versionNumber: 2, graphHash: "h2", createdAt: "2026-12-21T14:00:00.000Z" },
          summary: {
            addedNodes: 0,
            removedNodes: 3,
            modifiedNodes: 0,
            unchangedNodes: 0,
            addedEdges: 0,
            removedEdges: 0,
            modifiedEdges: 0,
            unchangedEdges: 0,
            metadataChanges: 0,
          },
          nodes: { added: [], removed: [], modified: [] },
          edges: { added: [], removed: [], modified: [] },
          metadataChanges: [],
        }),
      ),
    );

    expect(await screen.findByText("−3 removed nodes")).toBeInTheDocument();

    // Now resolve the STALE first request (v2 -> v3); UI must NOT revert.
    firstDiff.resolve(
      jsonResponse(
        makeBackendDiff({
          summary: {
            addedNodes: 9,
            removedNodes: 0,
            modifiedNodes: 0,
            unchangedNodes: 0,
            addedEdges: 0,
            removedEdges: 0,
            modifiedEdges: 0,
            unchangedEdges: 0,
            metadataChanges: 0,
          },
          nodes: { added: [], removed: [], modified: [] },
          edges: { added: [], removed: [], modified: [] },
          metadataChanges: [],
        }),
      ),
    );

    await waitFor(() => {
      expect(screen.getByText("−3 removed nodes")).toBeInTheDocument();
      expect(screen.queryByText("+9 added nodes")).not.toBeInTheDocument();
    });
  });

  it("handles cursor pagination for version history", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("cursor=page-2")) {
        return Promise.resolve(
          jsonResponse({ items: [VERSIONS[2]], pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      if (url.endsWith(`/versions/${V3_ID}`)) return Promise.resolve(jsonResponse(V3_DETAIL));
      if (url.includes(`/workflows/${WF_ID}/versions`)) {
        return Promise.resolve(
          jsonResponse({
            items: [VERSIONS[0], VERSIONS[1]],
            pageInfo: { hasMore: true, nextCursor: "page-2" },
          }),
        );
      }
      return Promise.resolve(jsonResponse(WORKFLOW));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByRole("button", { name: "Load more versions" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more versions" }));
    await waitFor(() => expect(screen.getByText("Initial snapshot")).toBeInTheDocument());
  });

  it("shows empty state when workflow has no saved versions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/versions")) {
          return Promise.resolve(
            jsonResponse({ items: [], pageInfo: { hasMore: false, nextCursor: null } }),
          );
        }
        return Promise.resolve(jsonResponse({ ...WORKFLOW, latestVersionNumber: 0, activeVersionId: null }));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/workflows/${WF_ID}/versions`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("No saved versions yet")).toBeInTheDocument();
  });

  it("renders global /version-history selector page with links to each workflow's version history", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({ items: [WORKFLOW], pageInfo: { hasMore: false, nextCursor: null } }),
        ),
      ),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/version-history"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Invoice Pipeline")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /View history/i });
    expect(link).toHaveAttribute("href", `/workflows/${WF_ID}/versions`);
  });
});
