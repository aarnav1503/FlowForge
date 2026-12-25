import { coreNodeRegistry } from "@/features/editor/node-catalog";
import type { WorkflowSummary } from "@/features/workflows/types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { TriggerDto, TriggerWithOneTimeSecretDto, WebhookDeliveryDto } from "./types";

const WF_1 = "11111111-1111-4111-8111-111111111111";
const WF_2 = "22222222-2222-4222-8222-222222222222";
const TR_WH = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TR_SCH = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const WORKFLOWS: WorkflowSummary[] = [
  {
    id: WF_1,
    workspaceId: "ws-1",
    createdById: "u-1",
    name: "Order Intake",
    description: "Processes orders",
    status: "ACTIVE",
    schemaVersion: "1.0",
    draftRevision: 3,
    activeVersionId: "vvvvvvv1-vvvv-4vvv-8vvv-vvvvvvvvvvvv",
    latestVersionNumber: 2,
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-22T09:00:00.000Z",
  },
  {
    id: WF_2,
    workspaceId: "ws-1",
    createdById: "u-1",
    name: "Nightly Report",
    description: null,
    status: "DRAFT",
    schemaVersion: "1.0",
    draftRevision: 1,
    activeVersionId: null,
    latestVersionNumber: 0,
    createdAt: "2026-12-21T08:00:00.000Z",
    updatedAt: "2026-12-21T09:00:00.000Z",
  },
];

const WEBHOOK_TRIGGER: TriggerDto = {
  id: TR_WH,
  workspaceId: "ws-1",
  workflowId: WF_1,
  workflowVersionId: "vvvvvvv1-vvvv-4vvv-8vvv-vvvvvvvvvvvv",
  type: "WEBHOOK",
  name: "Order Created Webhook",
  enabled: true,
  config: {
    expectedMethod: "POST",
    signatureHeader: "x-flowforge-signature",
    timestampHeader: "x-flowforge-timestamp",
    tokenHeader: "x-flowforge-token",
    deliveryIdHeader: "idempotency-key",
    allowedContentTypes: ["application/json"],
  },
  pathToken: "tok_abc123",
  webhookAuthMode: "HMAC_SHA256",
  secretHint: "••••9f2a",
  webhookUrl: "/api/v1/webhooks/tok_abc123",
  nextRunAt: null,
  lastTriggeredAt: "2026-12-22T08:30:00.000Z",
  lastFailureAt: null,
  lastErrorCode: null,
  createdById: "u-1",
  createdAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-22T08:30:00.000Z",
};

const SCHEDULE_TRIGGER: TriggerDto = {
  id: TR_SCH,
  workspaceId: "ws-1",
  workflowId: WF_1,
  workflowVersionId: "vvvvvvv1-vvvv-4vvv-8vvv-vvvvvvvvvvvv",
  type: "SCHEDULE",
  name: "Hourly Sync",
  enabled: false,
  config: {
    cronExpression: "0 * * * *",
    timezone: "UTC",
    catchUpPolicy: "SKIP_MISSED",
    payload: { scope: "delta" },
  },
  pathToken: null,
  webhookAuthMode: null,
  secretHint: null,
  webhookUrl: null,
  nextRunAt: null,
  lastTriggeredAt: null,
  lastFailureAt: null,
  lastErrorCode: null,
  createdById: "u-1",
  createdAt: "2026-12-21T11:00:00.000Z",
  updatedAt: "2026-12-21T11:00:00.000Z",
};

const CREATED_WEBHOOK_WITH_SECRET: TriggerWithOneTimeSecretDto = {
  ...WEBHOOK_TRIGGER,
  id: "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "New Hook",
  secretHint: "••••7777",
  webhookSecret: "whsec_one_time_secret_do_not_persist",
};

const DELIVERY: WebhookDeliveryDto = {
  id: "ddddddd1-dddd-4ddd-8ddd-dddddddddddd",
  triggerId: TR_WH,
  executionId: "eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee",
  deliveryId: "idem-001",
  status: "ACCEPTED",
  httpMethod: "POST",
  contentType: "application/json",
  payloadBytes: 128,
  headersRedacted: { "x-flowforge-signature": "[REDACTED]", "content-type": "application/json" },
  errorCode: null,
  receivedAt: "2026-12-22T08:30:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("Phase 23 — Triggers, Integrations & Connection Management UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders honest Integrations overview with 0 external providers and vault unavailable state", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse({ items: [], total: 0 }))));

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/integrations"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Integrations" })).toBeInTheDocument();
    expect(screen.getByText("0 external providers registered")).toBeInTheDocument();
    expect(
      screen.getByText("No concrete integration providers registered"),
    ).toBeInTheDocument();
    expect(screen.getByText("Vault unavailable")).toBeInTheDocument();
    expect(screen.getByText("webhook_trigger")).toBeInTheDocument();
    expect(screen.getByText("http_request")).toBeInTheDocument();
  });

  it("loads live GET /api/v1/nodes registry and supports category & search filtering", async () => {
    const items = coreNodeRegistry.toSerializableList();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/nodes")) {
          return Promise.resolve(jsonResponse({ items, total: items.length }));
        }
        return Promise.resolve(jsonResponse({ items: [] }));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/integrations?tab=registry"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Live API registry")).toBeInTheDocument();
    expect(screen.getByText("Manual Trigger")).toBeInTheDocument();
    expect(screen.getByText("HTTP Request")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));
    expect(screen.getByText("Manual Trigger")).toBeInTheDocument();
    expect(screen.getByText("Webhook Trigger")).toBeInTheDocument();
    expect(screen.queryByText("HTTP Request")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search node manifests"), {
      target: { value: "manual" },
    });
    expect(screen.getByText("Manual Trigger")).toBeInTheDocument();
    expect(screen.queryByText("Webhook Trigger")).not.toBeInTheDocument();
  });

  it("falls back transparently to static @flowforge/node-sdk/manifest when /nodes returns 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({ error: { code: "UNAUTHENTICATED", message: "Sign in required." } }, 401),
        ),
      ),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/integrations?tab=registry"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Static manifest package")).toBeInTheDocument();
    expect(screen.getByText(/Sign in to query the live GET \/api\/v1\/nodes registry/i)).toBeInTheDocument();
    expect(screen.getByText("Manual Trigger")).toBeInTheDocument();
  });

  it("manages webhook/schedule triggers, reveals secret once without persisting it, and shows redacted deliveries", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url.includes(`/workflows/${WF_1}/triggers/webhook`) && method === "POST") {
        return Promise.resolve(jsonResponse(CREATED_WEBHOOK_WITH_SECRET, 201));
      }
      if (url.includes(`/workflows/${WF_1}/triggers/schedule`) && method === "POST") {
        return Promise.resolve(jsonResponse(SCHEDULE_TRIGGER, 201));
      }
      if (url.includes(`/workflows/${WF_1}/triggers`)) {
        return Promise.resolve(jsonResponse({ items: [WEBHOOK_TRIGGER, SCHEDULE_TRIGGER] }));
      }
      if (url.includes(`/triggers/${TR_WH}/deliveries`)) {
        return Promise.resolve(jsonResponse({ items: [DELIVERY], pageInfo: { hasMore: false } }));
      }
      if (url.includes(`/triggers/${TR_SCH}/enable`) && method === "POST") {
        return Promise.resolve(jsonResponse({ ...SCHEDULE_TRIGGER, enabled: true }));
      }
      if (url.includes(`/triggers/${TR_WH}/rotate-secret`) && method === "POST") {
        return Promise.resolve(
          jsonResponse({ ...CREATED_WEBHOOK_WITH_SECRET, webhookSecret: "whsec_rotated_once" }),
        );
      }
      if (url.includes(`/triggers/${TR_WH}`) && method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.includes("/workflows")) {
        return Promise.resolve(
          jsonResponse({ items: WORKFLOWS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/integrations?tab=triggers&workflowId=${WF_1}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Order Created Webhook")).toBeInTheDocument();
    expect(screen.getByText("Hourly Sync")).toBeInTheDocument();
    expect(screen.getByText("••••9f2a (encrypted)")).toBeInTheDocument();

    // Open Deliveries dialog and verify redacted headers are displayed
    fireEvent.click(screen.getByRole("button", { name: "Deliveries" }));
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText(/\[REDACTED\]/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Create a webhook trigger -> shows one-time secret dialog, never stored in web storage
    fireEvent.click(screen.getByRole("button", { name: "New webhook" }));
    fireEvent.change(screen.getByLabelText(/Trigger name/i), { target: { value: "New Hook" } });
    fireEvent.click(screen.getByRole("button", { name: "Create webhook" }));

    expect(await screen.findByTestId("one-time-webhook-secret")).toHaveTextContent(
      "whsec_one_time_secret_do_not_persist",
    );
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "I've stored this secret" }));
    expect(screen.queryByTestId("one-time-webhook-secret")).not.toBeInTheDocument();

    // Enable schedule trigger
    const scheduleCard = screen.getByText("Hourly Sync").closest("li")!;
    fireEvent.click(within(scheduleCard).getByRole("button", { name: "Enable" }));
    await waitFor(() => {
      expect(within(scheduleCard).getByText("Enabled")).toBeInTheDocument();
    });

    // Delete webhook trigger with confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete Order Created Webhook" }));
    const deleteDialog = screen.getByRole("dialog", { name: "Delete trigger?" });
    fireEvent.click(within(deleteDialog).getByRole("button", { name: "Delete trigger" }));
    await waitFor(() => {
      expect(screen.queryByText("Order Created Webhook")).not.toBeInTheDocument();
    });
  });

  it("validates cron expression and IANA timezone when creating a schedule trigger", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/triggers")) return Promise.resolve(jsonResponse({ items: [] }));
        return Promise.resolve(
          jsonResponse({ items: WORKFLOWS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/integrations?tab=triggers&workflowId=${WF_1}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("No live triggers registered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText(/Trigger name/i), { target: { value: "Bad Cron" } });
    fireEvent.change(screen.getByLabelText(/Cron expression/i), { target: { value: "not a cron" } });
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Cron expression/i), { target: { value: "0 * * * *" } });
    fireEvent.change(screen.getByLabelText(/IANA timezone/i), { target: { value: "Mars/Phobos" } });
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));

    expect(await screen.findByText(/valid IANA timezone/i)).toBeInTheDocument();
  });

  it("protects against stale trigger responses when switching workflows rapidly", async () => {
    const first = createDeferred<Response>();
    const second = createDeferred<Response>();

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes(`/workflows/${WF_1}/triggers`)) return first.promise;
        if (url.includes(`/workflows/${WF_2}/triggers`)) return second.promise;
        return Promise.resolve(
          jsonResponse({ items: WORKFLOWS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/integrations?tab=triggers&workflowId=${WF_1}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const select = await screen.findByRole("combobox", { name: "Workflow" });
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole("option", { name: "Nightly Report" }));

    second.resolve(jsonResponse({ items: [{ ...SCHEDULE_TRIGGER, workflowId: WF_2, name: "Nightly Job" }] }));
    expect(await screen.findByText("Nightly Job")).toBeInTheDocument();

    // Resolve stale first response; UI must NOT show Order Created Webhook.
    first.resolve(jsonResponse({ items: [WEBHOOK_TRIGGER] }));
    await waitFor(() => {
      expect(screen.getByText("Nightly Job")).toBeInTheDocument();
      expect(screen.queryByText("Order Created Webhook")).not.toBeInTheDocument();
    });
  });

  it("surfaces API errors when loading workflow triggers fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/triggers")) {
          return Promise.resolve(
            jsonResponse({ error: { code: "FORBIDDEN", message: "Insufficient permissions." } }, 403),
          );
        }
        return Promise.resolve(
          jsonResponse({ items: WORKFLOWS, pageInfo: { hasMore: false, nextCursor: null } }),
        );
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={[`/integrations?tab=triggers&workflowId=${WF_1}`]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByText("Access denied")).toBeInTheDocument();
    expect(screen.getByText("Insufficient permissions.")).toBeInTheDocument();
  });
});
