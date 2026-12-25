import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "@/app/router";
import type { AiWorkflowProposalDto } from "./types";

const CREATED_WF_ID = "99999999-9999-4999-8999-999999999999";

const SAMPLE_PROPOSAL: AiWorkflowProposalDto = {
  proposalId: "prop-1",
  suggestedName: "Order Notification Flow",
  description: "When a webhook receives an order, post to CRM.",
  graph: {
    schemaVersion: "1.0",
    nodes: [
      {
        id: "webhook_trigger_1",
        type: "webhook_trigger",
        version: 1,
        label: "Order Webhook",
        position: { x: 200, y: 20 },
        config: {
          expectedMethod: "POST",
          authMode: "hmac_sha256",
          signatureHeader: "x-flowforge-signature",
          idempotencyHeader: "idempotency-key",
          dedupWindowSeconds: 86400,
        },
      },
      {
        id: "http_request_1",
        type: "http_request",
        version: 1,
        label: "POST to CRM",
        position: { x: 200, y: 150 },
        config: {
          method: "POST",
          url: "",
          headers: {},
          queryParams: {},
          bodyType: "json",
          body: "{}",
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
        source: "webhook_trigger_1",
        sourceHandle: "output",
        target: "http_request_1",
        targetHandle: "input",
      },
    ],
  },
  explanation: "Receives incoming webhook events and forwards them to a CRM HTTP endpoint.",
  nodeExplanations: [
    { nodeId: "webhook_trigger_1", reason: "Listens for incoming order webhooks." },
    { nodeId: "http_request_1", reason: "Sends the order payload to the CRM API." },
  ],
  assumptions: ["CRM expects a JSON POST body."],
  warnings: ["Configure authentication credentials before production use."],
  requiredInputs: [
    {
      nodeId: "http_request_1",
      field: "url",
      reason: "Destination HTTP/HTTPS endpoint URL must be supplied before execution.",
      requiredBeforeExecution: true,
    },
  ],
  validation: {
    valid: true,
    errors: [],
    warnings: [],
  },
  provider: {
    name: "openai_compatible",
    model: "gpt-test",
  },
  generatedAt: "2026-12-22T10:15:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 19 — AI Workflow Builder", () => {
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

  it("renders /ai-builder, validates prompt length, populates example prompts, generates preview, and inspects nodes", async () => {
    let sentBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return Promise.resolve(jsonResponse(SAMPLE_PROPOSAL, 200));
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/ai-builder"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    expect(await screen.findByRole("heading", { name: "AI Workflow Builder" })).toBeInTheDocument();
    const generateBtn = screen.getByRole("button", { name: "Generate workflow" });
    expect(generateBtn).toBeDisabled();

    // Too short shows inline validation error.
    const input = screen.getByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "short" } });
    expect(screen.getByText(/at least 10 characters/i)).toBeInTheDocument();
    expect(generateBtn).toBeDisabled();

    // Clicking example prompt populates textarea and enables Generate.
    fireEvent.click(screen.getByRole("button", { name: /Fetch & transform data/i }));
    expect((input as HTMLTextAreaElement).value).toContain("GET HTTP request");
    expect(generateBtn).not.toBeDisabled();

    // Submit generation.
    fireEvent.click(generateBtn);
    await waitFor(() => {
      expect(sentBody).toMatchObject({
        clarifications: [],
      });
    });

    // Proposal preview and summary render.
    expect(await screen.findByText("Order Notification Flow")).toBeInTheDocument();
    expect(
      screen.getByText("Receives incoming webhook events and forwards them to a CRM HTTP endpoint."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Required before execution/i)).toBeInTheDocument();
    expect(screen.getByText(/Read-only preview · Not saved/i)).toBeInTheDocument();

    // Clicking required input node ID navigates directly to Node inspector tab.
    fireEvent.click(screen.getByRole("button", { name: "http_request_1" }));
    expect(await screen.findByText("Why this node exists")).toBeInTheDocument();
    expect(screen.getByText("Sends the order payload to the CRM API.")).toBeInTheDocument();
    expect(screen.getByText("Configuration (read-only)")).toBeInTheDocument();
  });

  it("handles provider unavailable (503) and preserves last successful result after a subsequent failure", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          callCount += 1;
          if (callCount === 1) {
            return Promise.resolve(jsonResponse(SAMPLE_PROPOSAL, 200));
          }
          return Promise.resolve(
            jsonResponse(
              {
                error: {
                  code: "AI_NOT_CONFIGURED",
                  message: "AI workflow generation is not configured on this server.",
                },
              },
              503,
            ),
          );
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/ai-builder"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const input = await screen.findByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "When a webhook fires, post data to my CRM." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));
    expect(await screen.findByText("Order Notification Flow")).toBeInTheDocument();

    // Second request fails with AI_NOT_CONFIGURED -> prompt & previous result preserved.
    fireEvent.change(input, { target: { value: "Create a delayed retry webhook pipeline." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));

    expect(await screen.findByText("AI provider not configured")).toBeInTheDocument();
    expect(screen.getByText("AI_NOT_CONFIGURED")).toBeInTheDocument();
    expect(screen.getByText("Previous result")).toBeInTheDocument();
    expect((input as HTMLTextAreaElement).value).toBe("Create a delayed retry webhook pipeline.");
    expect(screen.getByText("Order Notification Flow")).toBeInTheDocument();
  });

  it("displays 422 AI_INVALID_PROPOSAL errors and prevents duplicate generate submissions", async () => {
    let resolveGen!: (res: Response) => void;
    let genCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          genCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveGen = resolve;
          });
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/ai-builder"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const input = await screen.findByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "Build an invalid cycle workflow for testing." } });
    const generateBtn = screen.getByRole("button", { name: "Generate workflow" });

    fireEvent.click(generateBtn);
    fireEvent.click(generateBtn);
    expect(genCalls).toBe(1);
    expect(await screen.findByText("Generating workflow proposal...")).toBeInTheDocument();

    resolveGen(
      jsonResponse(
        {
          error: {
            code: "AI_INVALID_PROPOSAL",
            message: "Generated workflow proposal failed canonical validation checks.",
            details: {
              validation: {
                valid: false,
                errors: [
                  {
                    code: "GRAPH_CYCLE_DETECTED",
                    severity: "error",
                    nodeId: "node_a",
                    message: "Cycle detected in generated graph.",
                  },
                ],
                warnings: [],
              },
            },
          },
        },
        422,
      ),
    );

    expect(await screen.findByText("Generated workflow failed validation")).toBeInTheDocument();
    expect(screen.getByText("GRAPH_CYCLE_DETECTED")).toBeInTheDocument();
    expect(screen.getByText("Cycle detected in generated graph.")).toBeInTheDocument();
  });

  it("transfers generated proposal into a new DRAFT workflow, prevents duplicate transfer, and navigates to the editor", async () => {
    let createCalls = 0;
    let createPayload: Record<string, unknown> | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/ai/workflows/generate") && init?.method === "POST") {
          return Promise.resolve(jsonResponse(SAMPLE_PROPOSAL, 200));
        }
        if (url.endsWith("/workflows") && init?.method === "POST") {
          createCalls += 1;
          createPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
          return Promise.resolve(
            jsonResponse(
              {
                id: CREATED_WF_ID,
                workspaceId: "ws-1",
                createdById: "u-1",
                name: String(createPayload.name),
                description: createPayload.description,
                status: "DRAFT",
                schemaVersion: "1.0",
                draftRevision: 1,
                activeVersionId: null,
                latestVersionNumber: 0,
                draftGraph: SAMPLE_PROPOSAL.graph,
                createdAt: "2026-12-22T10:20:00.000Z",
                updatedAt: "2026-12-22T10:20:00.000Z",
              },
              201,
            ),
          );
        }
        if (url.includes(`/workflows/${CREATED_WF_ID}`)) {
          return Promise.resolve(
            jsonResponse({
              id: CREATED_WF_ID,
              workspaceId: "ws-1",
              createdById: "u-1",
              name: "Order Notification Flow",
              description: SAMPLE_PROPOSAL.description,
              status: "DRAFT",
              schemaVersion: "1.0",
              draftRevision: 1,
              activeVersionId: null,
              latestVersionNumber: 0,
              draftGraph: SAMPLE_PROPOSAL.graph,
              createdAt: "2026-12-22T10:20:00.000Z",
              updatedAt: "2026-12-22T10:20:00.000Z",
            }),
          );
        }
        return Promise.resolve(jsonResponse({}));
      }),
    );

    render(
      <SignedInProviders>
        <MemoryRouter initialEntries={["/ai-builder"]}>
          <AppRoutes />
        </MemoryRouter>
      </SignedInProviders>,
    );

    const input = await screen.findByLabelText("Describe your automation");
    fireEvent.change(input, { target: { value: "When a webhook receives an order, post to CRM." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate workflow" }));
    expect(await screen.findByText("Order Notification Flow")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Open in Design editor/i }));
    const dialog = await screen.findByRole("dialog");
    const confirmBtn = within(dialog).getByRole("button", { name: /Create draft & open/i });

    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(createCalls).toBe(1));
    expect(createPayload).toMatchObject({
      name: "Order Notification Flow",
      draftGraph: SAMPLE_PROPOSAL.graph,
    });

    // Navigated directly to the Design editor with the created workflow.
    expect(await screen.findByRole("heading", { name: "Order Notification Flow" })).toBeInTheDocument();
  });
});
