import {
  WORKFLOW_SCHEMA_VERSION,
  createEmptyWorkflowDefinition,
  validateWorkflowGraph,
  type ValidationIssue,
  type WorkflowDefinitionV1,
  type WorkflowEdge,
  type WorkflowNode,
} from "@flowforge/workflow-schema";
import { coreNodeRegistry, getNodeManifest } from "./node-catalog";

export interface EditorValidationSummary {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  issuesByNodeId: Map<string, ValidationIssue[]>;
  graphLevelIssues: ValidationIssue[];
  unknownNodeIds: Set<string>;
}

/**
 * Generates a unique canonical node ID matching `/^[a-z][a-z0-9_]{1,63}$/`.
 */
export function generateNodeId(nodeType: string, existingIds: Set<string>): string {
  const sanitizedBase = nodeType
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^[^a-z]+/, "n_")
    .slice(0, 50);
  const base = sanitizedBase.length > 0 ? sanitizedBase : "node";

  let counter = 1;
  while (existingIds.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

/**
 * Generates a unique canonical edge ID matching `/^[a-zA-Z0-9_-]{1,64}$/`.
 */
export function generateEdgeId(
  source: string,
  target: string,
  existingIds: Set<string>,
): string {
  const rawBase = `e_${source}_${target}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 56);
  const base = rawBase.length > 0 ? rawBase : "edge";

  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base}_${counter}`;
    counter += 1;
  }
  return candidate;
}

/**
 * Safely parses a backend `draftGraph` into the canonical `WorkflowDefinitionV1` shape
 * without crashing on unknown/unsupported node types or stripping unknown node configs.
 */
export function parseDraftGraph(rawGraph: unknown): WorkflowDefinitionV1 {
  if (!rawGraph || typeof rawGraph !== "object" || Array.isArray(rawGraph)) {
    return createEmptyWorkflowDefinition();
  }

  const candidate = rawGraph as Partial<WorkflowDefinitionV1>;
  const nodes: WorkflowNode[] = Array.isArray(candidate.nodes)
    ? candidate.nodes
        .filter((node): node is WorkflowNode => Boolean(node && typeof node === "object"))
        .map((node) => ({
          ...node,
          position: {
            x: Number.isFinite(node.position?.x) ? node.position.x : 0,
            y: Number.isFinite(node.position?.y) ? node.position.y : 0,
          },
          config:
            node.config && typeof node.config === "object" && !Array.isArray(node.config)
              ? { ...node.config }
              : {},
        }))
    : [];

  const edges: WorkflowEdge[] = Array.isArray(candidate.edges)
    ? candidate.edges
        .filter((edge): edge is WorkflowEdge => Boolean(edge && typeof edge === "object"))
        .map((edge) => ({ ...edge }))
    : [];

  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    nodes,
    edges,
    ...(candidate.settings ? { settings: candidate.settings } : {}),
    ...(candidate.viewport ? { viewport: candidate.viewport } : {}),
  };
}

/**
 * Creates a canonical `WorkflowNode` initialized with manifest defaults.
 */
export function createNodeFromManifest(
  type: string,
  version: number,
  position: { x: number; y: number },
  existingIds: Set<string>,
): WorkflowNode {
  const manifest = coreNodeRegistry.getOrThrow(type, version);
  const id = generateNodeId(manifest.type, existingIds);

  return {
    id,
    type: manifest.type,
    version: manifest.version,
    label: manifest.displayName,
    position: {
      x: Math.round(position.x),
      y: Math.round(position.y),
    },
    config: structuredClone(manifest.defaultConfig) as Record<string, unknown>,
  };
}

/**
 * Runs canonical `validateWorkflowGraph` (draft mode) plus per-node Zod config validation
 * from the browser-safe `coreNodeRegistry`.
 */
export function validateEditorGraph(graph: WorkflowDefinitionV1): EditorValidationSummary {
  const graphResult = validateWorkflowGraph(graph, {
    mode: "draft",
    knownNodes: coreNodeRegistry.toKnownNodePortSpecs(),
  });

  const allIssues: ValidationIssue[] = [...graphResult.issues];
  const unknownNodeIds = new Set<string>();

  for (const node of graph.nodes) {
    const manifest = getNodeManifest(node.type, node.version);
    if (!manifest) {
      unknownNodeIds.add(node.id);
      continue;
    }

    const configResult = coreNodeRegistry.validateNodeConfig(node.type, node.version, node.config);
    for (const issue of configResult.errors) {
      allIssues.push({ ...issue, nodeId: node.id });
    }
    for (const issue of configResult.warnings) {
      allIssues.push({ ...issue, nodeId: node.id });
    }
  }

  const errors = allIssues.filter((issue) => issue.severity === "error");
  const warnings = allIssues.filter((issue) => issue.severity === "warning");

  const issuesByNodeId = new Map<string, ValidationIssue[]>();
  const graphLevelIssues: ValidationIssue[] = [];

  for (const issue of allIssues) {
    if (issue.nodeId) {
      const bucket = issuesByNodeId.get(issue.nodeId) ?? [];
      bucket.push(issue);
      issuesByNodeId.set(issue.nodeId, bucket);
    } else {
      graphLevelIssues.push(issue);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    issuesByNodeId,
    graphLevelIssues,
    unknownNodeIds,
  };
}

function wouldCreateCycle(
  edges: WorkflowEdge[],
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const next = adjacency.get(edge.source) ?? [];
    next.push(edge.target);
    adjacency.set(edge.source, next);
  }
  const visited = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === source) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const neighbor of adjacency.get(current) ?? []) {
      stack.push(neighbor);
    }
  }
  return false;
}

export interface ConnectionCheckResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates a proposed edge connection against canonical schema rules,
 * manifest ports/types, duplicate edges, self-loops, and DAG acyclicity.
 */
export function validateProposedConnection(
  graph: WorkflowDefinitionV1,
  params: {
    source: string | null | undefined;
    sourceHandle: string | null | undefined;
    target: string | null | undefined;
    targetHandle: string | null | undefined;
  },
): ConnectionCheckResult {
  const { source, sourceHandle, target, targetHandle } = params;
  if (!source || !target || !sourceHandle || !targetHandle) {
    return { valid: false, reason: "Connection must specify source and target ports." };
  }

  if (source === target) {
    return { valid: false, reason: "Self-connections are not permitted." };
  }

  const sourceNode = graph.nodes.find((n) => n.id === source);
  const targetNode = graph.nodes.find((n) => n.id === target);
  if (!sourceNode || !targetNode) {
    return { valid: false, reason: "Connection references a missing node." };
  }

  const duplicate = graph.edges.some(
    (edge) =>
      edge.source === source &&
      edge.sourceHandle === sourceHandle &&
      edge.target === target &&
      edge.targetHandle === targetHandle,
  );
  if (duplicate) {
    return { valid: false, reason: "This connection already exists." };
  }

  const portResult = coreNodeRegistry.validateConnection({
    sourceType: sourceNode.type,
    sourceVersion: sourceNode.version,
    sourceHandle,
    targetType: targetNode.type,
    targetVersion: targetNode.version,
    targetHandle,
  });
  if (!portResult.valid) {
    return {
      valid: false,
      reason: portResult.errors[0]?.message ?? "Incompatible port connection.",
    };
  }

  if (wouldCreateCycle(graph.edges, source, target)) {
    return { valid: false, reason: "Connection would create a cycle. Workflows must be acyclic (DAG)." };
  }

  return { valid: true };
}

/**
 * Generates a concise human-readable subtitle for a workflow node card from canonical config.
 */
export function getNodeSubtitle(node: WorkflowNode): string {
  const cfg = node.config ?? {};
  switch (node.type) {
    case "manual_trigger":
      return "Starts manually";
    case "webhook_trigger":
      return typeof cfg.expectedMethod === "string"
        ? `${cfg.expectedMethod} webhook`
        : "Incoming webhook";
    case "http_request": {
      const method = typeof cfg.method === "string" ? cfg.method : "GET";
      const url = typeof cfg.url === "string" && cfg.url.trim() ? cfg.url.trim() : "URL not set";
      return `${method} ${url}`;
    }
    case "condition": {
      const rules = Array.isArray(cfg.rules) ? cfg.rules.length : 0;
      const combinator = cfg.combinator === "or" ? "OR" : "AND";
      return rules === 0 ? "No rules configured" : `${rules} ${rules === 1 ? "rule" : "rules"} (${combinator})`;
    }
    case "transform": {
      const mappings = Array.isArray(cfg.mappings) ? cfg.mappings.length : 0;
      return mappings === 0
        ? "No mappings configured"
        : `${mappings} ${mappings === 1 ? "mapping" : "mappings"}`;
    }
    case "delay": {
      const duration = typeof cfg.duration === "number" ? cfg.duration : 5;
      const unit = typeof cfg.unit === "string" ? cfg.unit : "seconds";
      return `Wait ${duration} ${unit}`;
    }
    case "merge": {
      const policy = cfg.joinPolicy === "ALL_ACTIVE" ? "All active" : "Any active";
      return policy;
    }
    default:
      return `${node.type} v${node.version}`;
  }
}

export function isValidUuid(value: string | undefined): value is string {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
