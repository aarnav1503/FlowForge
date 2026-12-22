import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowDefinitionV1,
  type WorkflowNode,
} from "@flowforge/workflow-schema";
import { EditorInspector } from "./components/editor-inspector";
import {
  createNodeFromManifest,
  parseDraftGraph,
  validateEditorGraph,
} from "./graph-utils";
import { getNodeConfigStatus } from "./node-status";

function renderInspector(
  node: WorkflowNode,
  handlers: {
    onUpdateConfig?: (id: string, config: Record<string, unknown>) => void;
    onUpdateMeta?: (id: string, patch: { label?: string; description?: string }) => void;
    onUpdateExecutionPolicy?: (id: string, patch: Record<string, unknown>) => void;
    onDeleteNode?: (id: string) => void;
  } = {},
) {
  const graph: WorkflowDefinitionV1 = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    nodes: [node],
    edges: [],
  };
  const summary = validateEditorGraph(graph);
  const issues = summary.issuesByNodeId.get(node.id) ?? [];
  const isUnknown = summary.unknownNodeIds.has(node.id);

  return render(
    <EditorInspector
      node={node}
      issues={issues}
      isUnknown={isUnknown}
      onUpdateMeta={handlers.onUpdateMeta ?? vi.fn()}
      onUpdateConfig={handlers.onUpdateConfig ?? vi.fn()}
      onUpdateExecutionPolicy={handlers.onUpdateExecutionPolicy ?? vi.fn()}
      onDeleteNode={handlers.onDeleteNode ?? vi.fn()}
      onOpenNodePicker={vi.fn()}
    />,
  );
}

describe("Phase 16 — Advanced Node Configuration & Validation UX", () => {
  it("renders dedicated forms for all seven canonical node types", () => {
    const types = [
      { type: "manual_trigger", expectedText: /starts manually/i },
      { type: "webhook_trigger", expectedText: /incoming webhook contract/i },
      { type: "http_request", expectedText: /Max redirects/i },
      { type: "condition", expectedText: /Condition rule tree/i },
      { type: "transform", expectedText: /No field mappings defined yet/i },
      { type: "delay", expectedText: /Total wait:/i },
      { type: "merge", expectedText: /two input ports/i },
    ];

    for (const item of types) {
      const node = createNodeFromManifest(item.type, 1, { x: 0, y: 0 }, new Set());
      const { unmount } = renderInspector(node);
      expect(screen.getByText(item.expectedText)).toBeInTheDocument();
      unmount();
    }
  });

  it("distinguishes configured, incomplete, invalid, and unsupported node statuses", () => {
    const manual = createNodeFromManifest("manual_trigger", 1, { x: 0, y: 0 }, new Set());
    expect(getNodeConfigStatus(manual, [], false).status).toBe("configured");

    const httpEmpty = createNodeFromManifest("http_request", 1, { x: 0, y: 0 }, new Set());
    expect(getNodeConfigStatus(httpEmpty, [], false).status).toBe("incomplete");

    const httpBad = { ...httpEmpty, config: { ...httpEmpty.config, url: "ftp://invalid" } };
    const httpBadIssues = validateEditorGraph({
      schemaVersion: "1.0",
      nodes: [httpBad],
      edges: [],
    }).issuesByNodeId.get(httpBad.id) ?? [];
    expect(getNodeConfigStatus(httpBad, httpBadIssues, false).status).toBe("invalid");

    const unknown: WorkflowNode = {
      id: "legacy_1",
      type: "legacy_type",
      version: 1,
      position: { x: 0, y: 0 },
      config: { keep: true },
    };
    expect(getNodeConfigStatus(unknown, [], true).status).toBe("unsupported");
  });

  it("supports HTTP structured headers key/value editing and warns on literal secrets", () => {
    const node = createNodeFromManifest("http_request", 1, { x: 0, y: 0 }, new Set());
    node.config = {
      ...node.config,
      url: "https://api.example.com/v1/items",
      headers: { Authorization: "Bearer raw-token-should-warn" },
    };

    const onUpdateConfig = vi.fn();
    renderInspector(node, { onUpdateConfig });

    expect(
      screen.getByText(/Avoid storing literal secrets or API tokens inside workflow headers/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByLabelText("Headers key 2"), { target: { value: "Accept" } });
    fireEvent.change(screen.getByLabelText("Headers value 2"), {
      target: { value: "application/json" },
    });

    const lastCall = onUpdateConfig.mock.calls.at(-1);
    expect(lastCall?.[1].headers).toEqual({
      Authorization: "Bearer raw-token-should-warn",
      Accept: "application/json",
    });
  });

  it("preserves nested condition groups and supports adding/removing rules", () => {
    const node = createNodeFromManifest("condition", 1, { x: 0, y: 0 }, new Set());
    node.config = {
      combinator: "and",
      rules: [
        { left: "{{trigger.body.active}}", operator: "is_true" },
        {
          combinator: "or",
          rules: [{ left: "{{trigger.body.total}}", operator: "gt", right: 5000 }],
        },
      ],
    };

    const onUpdateConfig = vi.fn();
    renderInspector(node, { onUpdateConfig });

    // Nested group is displayed and NOT flattened
    expect(screen.getByText("Group (depth 2)")).toBeInTheDocument();
    expect(screen.getByDisplayValue("5000")).toBeInTheDocument();

    // Updating the nested operand preserves the full tree structure & numeric type
    fireEvent.change(screen.getByLabelText("Root item 2 item 1 right operand"), {
      target: { value: "7500" },
    });
    const lastCall = onUpdateConfig.mock.calls.at(-1);
    expect(lastCall?.[1]).toEqual({
      combinator: "and",
      rules: [
        { left: "{{trigger.body.active}}", operator: "is_true" },
        {
          combinator: "or",
          rules: [{ left: "{{trigger.body.total}}", operator: "gt", right: 7500 }],
        },
      ],
    });
  });

  it("validates delay duration range against canonical WORKFLOW_LIMITS", () => {
    const node = createNodeFromManifest("delay", 1, { x: 0, y: 0 }, new Set());
    node.config = { duration: 10, unit: "ms" };
    renderInspector(node);
    expect(screen.getByText(/at least 100 ms/i)).toBeInTheDocument();
  });

  it("preserves transform mappings, credentialRefs, retryPolicy, timeoutMs, and unknown config keys", () => {
    const rawGraph: WorkflowDefinitionV1 = {
      schemaVersion: "1.0",
      nodes: [
        {
          id: "tx_1",
          type: "transform",
          version: 1,
          position: { x: 10, y: 20 },
          timeoutMs: 15_000,
          retryPolicy: { maxAttempts: 3, backoffMs: 500, backoffStrategy: "exponential" },
          credentialRefs: { auth: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
          config: {
            mode: "merge",
            mappings: [{ targetKey: "orderId", valueType: "template", value: "{{trigger.body.id}}" }],
            legacyUnknownKey: "preserve-me",
          },
        },
      ],
      edges: [],
    };

    const parsed = parseDraftGraph(JSON.parse(JSON.stringify(rawGraph)));
    const node = parsed.nodes[0]!;
    const onUpdateConfig = vi.fn();

    renderInspector(node, { onUpdateConfig });

    // Edit mapping value -> legacyUnknownKey MUST be preserved
    fireEvent.change(screen.getByLabelText("Mapping 1 value"), {
      target: { value: "{{trigger.body.orderId}}" },
    });
    const lastConfig = onUpdateConfig.mock.calls.at(-1)?.[1];
    expect(lastConfig.legacyUnknownKey).toBe("preserve-me");
    expect(lastConfig.mode).toBe("merge");

    // Check Policy & Access tab displays credential reference honestly as Unresolved
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Policy & Access" }));
    fireEvent.click(screen.getByRole("tab", { name: "Policy & Access" }));
    expect(screen.getByText("Unresolved")).toBeInTheDocument();
    expect(screen.getByText("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).toBeInTheDocument();
  });

  it("preserves Transform literal types (string, number, boolean, null, preserved JSON) and validates numbers", () => {
    const node: WorkflowNode = {
      id: "tx_types_1",
      type: "transform",
      version: 1,
      position: { x: 0, y: 0 },
      config: {
        mode: "replace",
        mappings: [
          { targetKey: "label", valueType: "literal", value: "hello" },
          { targetKey: "amount", valueType: "literal", value: 42 },
          { targetKey: "enabled", valueType: "literal", value: true },
          { targetKey: "emptyVal", valueType: "literal", value: null },
          { targetKey: "objVal", valueType: "literal", value: { nested: [1, 2] } },
          { targetKey: "expr", valueType: "template", value: "{{trigger.body.name}}" },
        ],
      },
    };

    const onUpdateConfig = vi.fn();
    renderInspector(node, { onUpdateConfig });

    // Number literal: valid update stays number; invalid input shows inline error and does NOT emit
    const amountInput = screen.getByLabelText("Mapping 2 value");
    fireEvent.change(amountInput, { target: { value: "99.5" } });
    expect(onUpdateConfig.mock.calls.at(-1)?.[1].mappings[1].value).toBe(99.5);
    expect(typeof onUpdateConfig.mock.calls.at(-1)?.[1].mappings[1].value).toBe("number");

    const callsBeforeInvalid = onUpdateConfig.mock.calls.length;
    fireEvent.change(amountInput, { target: { value: "not-a-number" } });
    expect(screen.getByText("Enter a valid finite number.")).toBeInTheDocument();
    expect(onUpdateConfig.mock.calls.length).toBe(callsBeforeInvalid);

    // Boolean literal: switching true -> false emits boolean false, never string "false"
    fireEvent.click(screen.getByRole("combobox", { name: "Mapping 3 value" }));
    fireEvent.click(screen.getByRole("option", { name: "false" }));
    expect(onUpdateConfig.mock.calls.at(-1)?.[1].mappings[2].value).toBe(false);
    expect(typeof onUpdateConfig.mock.calls.at(-1)?.[1].mappings[2].value).toBe("boolean");

    // Null literal displays genuine null
    expect(screen.getByLabelText("Mapping 4 value")).toHaveTextContent("null");

    // Non-primitive JSON literal is preserved read-only without string coercion
    expect(screen.getByLabelText("Mapping 5 preserved value")).toHaveTextContent('"nested"');

    // Template expression remains plain string
    fireEvent.change(screen.getByLabelText("Mapping 6 value"), {
      target: { value: "{{trigger.body.email}}" },
    });
    expect(onUpdateConfig.mock.calls.at(-1)?.[1].mappings[5].value).toBe("{{trigger.body.email}}");
    expect(onUpdateConfig.mock.calls.at(-1)?.[1].mappings[5].valueType).toBe("template");
  });

  it("preserves unknown nested properties and sibling keys across edits and JSON round-trip", () => {
    const originalCond: WorkflowNode = {
      id: "cond_nested_1",
      type: "condition",
      version: 1,
      position: { x: 0, y: 0 },
      config: {
        combinator: "and",
        unknownRootNested: { version: 2, flags: ["a", "b"] },
        rules: [
          {
            combinator: "or",
            groupMeta: { note: "keep-group-meta" },
            rules: [
              {
                left: "{{trigger.body.score}}",
                operator: "gte",
                right: 100,
                ruleMeta: { source: "legacy" },
              },
            ],
          },
        ],
      },
    };

    const onCondUpdate = vi.fn();
    const { unmount } = renderInspector(originalCond, { onUpdateConfig: onCondUpdate });
    fireEvent.change(screen.getByLabelText("Root item 1 item 1 right operand"), {
      target: { value: "250" },
    });
    const roundTrippedCond = JSON.parse(JSON.stringify(onCondUpdate.mock.calls.at(-1)?.[1]));
    expect(roundTrippedCond).toEqual({
      combinator: "and",
      unknownRootNested: { version: 2, flags: ["a", "b"] },
      rules: [
        {
          combinator: "or",
          groupMeta: { note: "keep-group-meta" },
          rules: [
            {
              left: "{{trigger.body.score}}",
              operator: "gte",
              right: 250,
              ruleMeta: { source: "legacy" },
            },
          ],
        },
      ],
    });
    unmount();

    const originalTx: WorkflowNode = {
      id: "tx_nested_1",
      type: "transform",
      version: 1,
      position: { x: 0, y: 0 },
      config: {
        mode: "merge",
        unknownTxNested: { retained: true, count: 7 },
        mappings: [
          {
            targetKey: "total",
            valueType: "literal",
            value: 50,
            extraMeta: { origin: "import" },
          },
        ],
      },
    };

    const onTxUpdate = vi.fn();
    renderInspector(originalTx, { onUpdateConfig: onTxUpdate });
    fireEvent.change(screen.getByLabelText("Mapping 1 value"), { target: { value: "75" } });
    const roundTrippedTx = JSON.parse(JSON.stringify(onTxUpdate.mock.calls.at(-1)?.[1]));
    expect(roundTrippedTx).toEqual({
      mode: "merge",
      unknownTxNested: { retained: true, count: 7 },
      mappings: [
        {
          targetKey: "total",
          valueType: "literal",
          value: 75,
          extraMeta: { origin: "import" },
        },
      ],
    });
  });

  it("warns when webhook_trigger manifest uses GET or url_secret unsupported by live Triggers API", () => {
    const node = createNodeFromManifest("webhook_trigger", 1, { x: 0, y: 0 }, new Set());
    node.config = {
      ...node.config,
      expectedMethod: "GET",
      authMode: "url_secret",
    };
    renderInspector(node);
    expect(
      screen.getByText(/GET and url_secret are manifest-only/i),
    ).toBeInTheDocument();
  });
});
