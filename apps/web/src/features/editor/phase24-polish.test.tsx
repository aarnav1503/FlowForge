import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { WorkflowDefinitionV1, WorkflowEdge, WorkflowNode } from "@flowforge/workflow-schema";
import { ErrorState, RouteErrorBoundary } from "@/components/feedback";
import { AppProviders } from "@/app/providers/app-providers";
import { AppShell } from "@/components/layout";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { ApiError, isAbortError } from "@/lib/api-client";
import { EditorCanvas } from "./components/editor-canvas";
import { validateEditorGraph } from "./graph-utils";

function buildChainGraph(nodeCount: number): WorkflowDefinitionV1 {
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];

  for (let i = 0; i < nodeCount; i += 1) {
    if (i === 0) {
      nodes.push({
        id: "manual_trigger_0",
        type: "manual_trigger",
        version: 1,
        label: "Start",
        position: { x: 100, y: 0 },
        config: { samplePayload: {} },
      });
    } else {
      const id = `transform_${i}`;
      nodes.push({
        id,
        type: "transform",
        version: 1,
        label: `Step ${i}`,
        position: { x: 100 + (i % 5) * 260, y: Math.floor(i / 5) * 140 },
        config: { mode: "merge", mappings: [] },
      });
      const prevId = i === 1 ? "manual_trigger_0" : `transform_${i - 1}`;
      edges.push({
        id: `e_${i}`,
        source: prevId,
        sourceHandle: "output",
        target: id,
        targetHandle: "input",
      });
    }
  }

  return { schemaVersion: "1.0", nodes, edges };
}

function ThrowOnRender({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("Simulated render crash");
  }
  return <div>Healthy route content</div>;
}

describe("Phase 24 — Performance, Reliability & Accessibility Polish", () => {
  it.each([25, 50, 100])(
    "validates and mounts EditorCanvas cleanly for a %d-node workflow graph",
    (nodeCount) => {
      const graph = buildChainGraph(nodeCount);
      const t0 = performance.now();
      const validation = validateEditorGraph(graph);
      const validationMs = performance.now() - t0;

      expect(validation.errors).toHaveLength(0);
      expect(validationMs).toBeLessThan(1000);

      const { rerender, container } = render(
        <AppProviders>
          <div style={{ width: 1200, height: 800 }}>
            <EditorCanvas
              graph={graph}
              mode="design"
              simulationTrace={null}
              executionTrace={null}
              validation={validation}
              selectedNodeId={null}
              selectedEdgeId={null}
              connectionError={null}
              onClearConnectionError={vi.fn()}
              onSelectNode={vi.fn()}
              onSelectEdge={vi.fn()}
              onClearSelection={vi.fn()}
              onMoveNodes={vi.fn()}
              onConnect={vi.fn(() => true)}
              onOpenNodePicker={vi.fn()}
            />
          </div>
        </AppProviders>,
      );

      expect(container.querySelector(".react-flow")).toBeInTheDocument();

      // Re-render with one node selected -> must remain intact without errors
      rerender(
        <AppProviders>
          <div style={{ width: 1200, height: 800 }}>
            <EditorCanvas
              graph={graph}
              mode="design"
              simulationTrace={null}
              executionTrace={null}
              validation={validation}
              selectedNodeId="transform_1"
              selectedEdgeId={null}
              connectionError={null}
              onClearConnectionError={vi.fn()}
              onSelectNode={vi.fn()}
              onSelectEdge={vi.fn()}
              onClearSelection={vi.fn()}
              onMoveNodes={vi.fn()}
              onConnect={vi.fn(() => true)}
              onOpenNodePicker={vi.fn()}
            />
          </div>
        </AppProviders>,
      );

      expect(container.querySelector(".react-flow")).toBeInTheDocument();
    },
  );

  it("catches route render errors with RouteErrorBoundary and recovers cleanly", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { rerender } = render(
        <MemoryRouter>
          <RouteErrorBoundary resetKey="/broken">
            <ThrowOnRender shouldThrow={true} />
          </RouteErrorBoundary>
        </MemoryRouter>,
      );

      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.getByText("Something went wrong")).toBeInTheDocument();
      expect(screen.getByText("Simulated render crash")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Back to Overview" })).toBeInTheDocument();

      // Navigating to a new route resets the boundary automatically
      rerender(
        <MemoryRouter>
          <RouteErrorBoundary resetKey="/recovered">
            <ThrowOnRender shouldThrow={false} />
          </RouteErrorBoundary>
        </MemoryRouter>,
      );
      expect(screen.getByText("Healthy route content")).toBeInTheDocument();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("renders correlationId discreetly in ErrorState when provided", () => {
    render(
      <ErrorState
        title="Server failure"
        description="Unexpected error."
        correlationId="corr-9988-abcd"
      />,
    );
    expect(screen.getByText("Ref: corr-9988-abcd")).toBeInTheDocument();
  });

  it("identifies AbortError safely without misclassifying ApiError", () => {
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    expect(isAbortError(abortErr)).toBe(true);
    expect(isAbortError(new ApiError(500, "INTERNAL", "Boom"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });

  it("exposes keyboard skip-to-main-content link targeting #main-content in AppShell", () => {
    render(
      <AppProviders>
        <MemoryRouter>
          <AppShell>
            <main>
              <h1>Test view</h1>
            </main>
          </AppShell>
        </MemoryRouter>
      </AppProviders>,
    );

    const skipLink = screen.getByRole("link", { name: "Skip to main content" });
    expect(skipLink).toHaveAttribute("href", "#main-content");
    expect(document.getElementById("main-content")).toBeInTheDocument();
  });

  it("handles circular JSON safely in JsonViewer without throwing", () => {
    const circular: Record<string, unknown> = { name: "loop" };
    circular.self = circular;
    render(
      <AppProviders>
        <JsonViewer label="Circular payload" value={circular} />
      </AppProviders>,
    );
    expect(screen.getByText("[Unserializable value]")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy Circular payload" }));
  });
});
