import { z } from "zod";
import { WORKFLOW_LIMITS } from "@flowforge/shared";
import { buildKnownNodeMap, type KnownNodePortSpec } from "./node-specs.js";

export const WORKFLOW_SCHEMA_VERSION = "1.0" as const;

export const validationIssueSchema = z.object({
  severity: z.enum(["error", "warning"]),
  code: z.string().min(1),
  message: z.string().min(1),
  nodeId: z.string().optional(),
  edgeId: z.string().optional(),
  fieldPath: z.string().optional(),
});

export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const workflowPositionSchema = z.object({
  x: z.number().finite().min(-50000).max(50000),
  y: z.number().finite().min(-50000).max(50000),
});

export const workflowRetryPolicySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(5),
    backoffMs: z.number().int().min(100).max(60_000),
    backoffStrategy: z.enum(["fixed", "exponential"]),
    allowUnsafeRetry: z.boolean().optional(),
  })
  .strict();

export type NodeRetryPolicy = z.infer<typeof workflowRetryPolicySchema>;

export const workflowNodeBaseSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,63}$/, "Node id must match ^[a-z][a-z0-9_]{1,63}$"),
    type: z.string().min(1).max(64),
    version: z.number().int().min(1),
    label: z.string().max(80).optional(),
    description: z.string().max(500).optional(),
    position: workflowPositionSchema,
    disabled: z.boolean().optional(),
    config: z.record(z.unknown()),
  })
  .strict();

export const workflowNodeSchema = workflowNodeBaseSchema
  .extend({
    retryPolicy: workflowRetryPolicySchema.optional(),
    timeoutMs: z.number().int().min(100).max(WORKFLOW_LIMITS.maxHttpTimeoutMs).optional(),
    credentialRefs: z.record(z.string().uuid()).optional(),
  })
  .strict();

export type WorkflowNodeBase = z.infer<typeof workflowNodeBaseSchema>;
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/, "Edge id must match ^[a-zA-Z0-9_-]{1,64}$"),
    source: z.string().min(1),
    sourceHandle: z.string().min(1),
    target: z.string().min(1),
    targetHandle: z.string().min(1),
    label: z.string().max(64).optional(),
  })
  .strict();

export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowSettingsSchema = z
  .object({
    maxExecutionMs: z.number().int().min(1000).max(1_800_000).optional(),
    timezone: z.string().min(1).max(64).optional(),
    joinPolicy: z.enum(["ALL_ACTIVE", "ANY_ACTIVE"]).optional(),
    redactOutputs: z.boolean().optional(),
  })
  .strict();

export type WorkflowSettings = z.infer<typeof workflowSettingsSchema>;

export const workflowViewportSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    zoom: z.number().finite().positive().max(10),
  })
  .strict();

export const workflowDefinitionShellSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  nodes: z.array(workflowNodeBaseSchema).max(WORKFLOW_LIMITS.maxNodes),
  edges: z.array(workflowEdgeSchema).max(WORKFLOW_LIMITS.maxEdges),
});

export type WorkflowDefinitionShell = z.infer<typeof workflowDefinitionShellSchema>;

export const workflowDefinitionSchema = z
  .object({
    schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
    nodes: z.array(workflowNodeSchema),
    edges: z.array(workflowEdgeSchema),
    settings: workflowSettingsSchema.optional(),
    viewport: workflowViewportSchema.optional(),
  })
  .strict();

export type WorkflowDefinitionV1 = z.infer<typeof workflowDefinitionSchema>;

export type ValidationMode = "draft" | "execute";

export interface WorkflowValidationOptions {
  mode?: ValidationMode;
  knownNodes?: readonly KnownNodePortSpec[];
}

export interface WorkflowValidationResult {
  valid: boolean;
  mode: ValidationMode;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  issues: ValidationIssue[];
}

export function createEmptyWorkflowDefinition(): WorkflowDefinitionV1 {
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    nodes: [],
    edges: [],
  };
}

/**
 * Produces a deterministic JSON string (sorted object keys recursively)
 * suitable for SHA-256 content hashing across runtimes (browser-safe).
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(obj[key])}`).join(",")}}`;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Detects whether the directed graph defined by nodeIds and edges contains any cycle.
 * Returns a list of node IDs participating in or unreachable due to a cycle (Kahn's algorithm).
 */
function findCycleNodeIds(nodeIds: string[], edges: WorkflowEdge[]): string[] {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const id of nodeIds) {
    inDegree.set(id, 0);
    adjacency.set(id, []);
  }

  for (const edge of edges) {
    if (!inDegree.has(edge.source) || !inDegree.has(edge.target)) continue;
    adjacency.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, degree] of inDegree.entries()) {
    if (degree === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited += 1;
    for (const next of adjacency.get(current) ?? []) {
      const nextDegree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDegree);
      if (nextDegree === 0) queue.push(next);
    }
  }

  if (visited === nodeIds.length) {
    return [];
  }

  const cyclic: string[] = [];
  for (const [id, degree] of inDegree.entries()) {
    if (degree > 0) cyclic.push(id);
  }
  return cyclic;
}

/**
 * Validates a workflow definition against canonical v1.0 schema, limits,
 * known node types/ports, strict DAG acyclicity, trigger rules, and reachability.
 */
export function validateWorkflowGraph(
  input: unknown,
  options: WorkflowValidationOptions = {},
): WorkflowValidationResult {
  const mode: ValidationMode = options.mode ?? "draft";
  const issues: ValidationIssue[] = [];

  const finalize = (): WorkflowValidationResult => {
    const errors = issues.filter((issue) => issue.severity === "error");
    const warnings = issues.filter((issue) => issue.severity === "warning");
    return {
      valid: errors.length === 0,
      mode,
      errors,
      warnings,
      issues,
    };
  };

  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    issues.push({
      severity: "error",
      code: "GRAPH_INVALID_SHAPE",
      message: "Workflow graph must be a JSON object.",
    });
    return finalize();
  }

  const raw = input as Record<string, unknown>;
  if ("schemaVersion" in raw && raw.schemaVersion !== WORKFLOW_SCHEMA_VERSION) {
    issues.push({
      severity: "error",
      code: "SCHEMA_VERSION_UNSUPPORTED",
      message: `Unsupported schemaVersion "${String(raw.schemaVersion)}". Expected "${WORKFLOW_SCHEMA_VERSION}".`,
      fieldPath: "schemaVersion",
    });
    return finalize();
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(input);
  } catch {
    issues.push({
      severity: "error",
      code: "GRAPH_INVALID_SHAPE",
      message: "Workflow graph must be JSON-serializable.",
    });
    return finalize();
  }

  if (utf8ByteLength(serialized) > WORKFLOW_LIMITS.maxGraphBytes) {
    issues.push({
      severity: "error",
      code: "GRAPH_LIMIT_EXCEEDED",
      message: `Workflow graph exceeds maximum size of ${WORKFLOW_LIMITS.maxGraphBytes} bytes.`,
    });
    return finalize();
  }

  const parsed = workflowDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        severity: "error",
        code: "GRAPH_SCHEMA_INVALID",
        message: issue.message,
        fieldPath: issue.path.join(".") || undefined,
      });
    }
    return finalize();
  }

  const graph = parsed.data;
  const knownNodes = buildKnownNodeMap(options.knownNodes);

  if (graph.nodes.length > WORKFLOW_LIMITS.maxNodes) {
    issues.push({
      severity: "error",
      code: "GRAPH_LIMIT_EXCEEDED",
      message: `Workflow has ${graph.nodes.length} nodes; maximum allowed is ${WORKFLOW_LIMITS.maxNodes}.`,
      fieldPath: "nodes",
    });
  }

  if (graph.edges.length > WORKFLOW_LIMITS.maxEdges) {
    issues.push({
      severity: "error",
      code: "GRAPH_LIMIT_EXCEEDED",
      message: `Workflow has ${graph.edges.length} edges; maximum allowed is ${WORKFLOW_LIMITS.maxEdges}.`,
      fieldPath: "edges",
    });
  }

  const nodeMap = new Map<string, WorkflowNode>();
  const triggerNodeIds: string[] = [];

  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_NODE_ID",
        message: `Duplicate node id "${node.id}".`,
        nodeId: node.id,
      });
      continue;
    }
    nodeMap.set(node.id, node);

    const configBytes = utf8ByteLength(JSON.stringify(node.config));
    if (configBytes > WORKFLOW_LIMITS.maxNodeConfigBytes) {
      issues.push({
        severity: "error",
        code: "GRAPH_LIMIT_EXCEEDED",
        message: `Node "${node.id}" config exceeds maximum size of ${WORKFLOW_LIMITS.maxNodeConfigBytes} bytes.`,
        nodeId: node.id,
        fieldPath: "config",
      });
    }

    const spec = knownNodes.get(`${node.type}@${node.version}`);
    if (!spec) {
      issues.push({
        severity: "error",
        code: "UNKNOWN_NODE_TYPE",
        message: `Unsupported node type "${node.type}" version ${node.version}.`,
        nodeId: node.id,
        fieldPath: "type",
      });
    } else if (spec.isTrigger) {
      triggerNodeIds.push(node.id);
    }
  }

  const edgeIdSet = new Set<string>();
  const connectionSet = new Set<string>();
  const validDagEdges: WorkflowEdge[] = [];

  for (const edge of graph.edges) {
    if (edgeIdSet.has(edge.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_EDGE_ID",
        message: `Duplicate edge id "${edge.id}".`,
        edgeId: edge.id,
      });
      continue;
    }
    edgeIdSet.add(edge.id);

    const connectionKey = `${edge.source}:${edge.sourceHandle}->${edge.target}:${edge.targetHandle}`;
    if (connectionSet.has(connectionKey)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_EDGE_CONNECTION",
        message: `Duplicate edge connection from "${edge.source}.${edge.sourceHandle}" to "${edge.target}.${edge.targetHandle}".`,
        edgeId: edge.id,
      });
      continue;
    }
    connectionSet.add(connectionKey);

    if (edge.source === edge.target) {
      issues.push({
        severity: "error",
        code: "EDGE_SELF_LOOP",
        message: `Edge "${edge.id}" creates a self-loop on node "${edge.source}".`,
        edgeId: edge.id,
        nodeId: edge.source,
      });
      continue;
    }

    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);

    if (!sourceNode) {
      issues.push({
        severity: "error",
        code: "EDGE_MISSING_NODE",
        message: `Edge "${edge.id}" references missing source node "${edge.source}".`,
        edgeId: edge.id,
        fieldPath: "source",
      });
    }
    if (!targetNode) {
      issues.push({
        severity: "error",
        code: "EDGE_MISSING_NODE",
        message: `Edge "${edge.id}" references missing target node "${edge.target}".`,
        edgeId: edge.id,
        fieldPath: "target",
      });
    }

    if (!sourceNode || !targetNode) {
      continue;
    }

    const sourceSpec = knownNodes.get(`${sourceNode.type}@${sourceNode.version}`);
    const targetSpec = knownNodes.get(`${targetNode.type}@${targetNode.version}`);

    if (sourceSpec && !sourceSpec.outputs.includes(edge.sourceHandle)) {
      issues.push({
        severity: "error",
        code: "EDGE_INVALID_PORT",
        message: `Node "${sourceNode.id}" (${sourceNode.type}@${sourceNode.version}) does not declare output handle "${edge.sourceHandle}".`,
        edgeId: edge.id,
        nodeId: sourceNode.id,
        fieldPath: "sourceHandle",
      });
    }

    if (targetSpec && !targetSpec.inputs.includes(edge.targetHandle)) {
      issues.push({
        severity: "error",
        code: "EDGE_INVALID_PORT",
        message: `Node "${targetNode.id}" (${targetNode.type}@${targetNode.version}) does not declare input handle "${edge.targetHandle}".`,
        edgeId: edge.id,
        nodeId: targetNode.id,
        fieldPath: "targetHandle",
      });
    }

    validDagEdges.push(edge);
  }

  // Strict DAG enforcement (cycles are always an error in both draft and execute modes).
  const cycleNodeIds = findCycleNodeIds([...nodeMap.keys()], validDagEdges);
  if (cycleNodeIds.length > 0) {
    issues.push({
      severity: "error",
      code: "GRAPH_CYCLE_DETECTED",
      message: `Workflow graph must be a DAG; cycle detected involving nodes: ${cycleNodeIds.join(", ")}.`,
    });
  }

  // Trigger cardinality rules.
  const triggerSeverity = mode === "execute" ? "error" : "warning";
  if (triggerNodeIds.length === 0) {
    issues.push({
      severity: triggerSeverity,
      code: "TRIGGER_MISSING",
      message: "Workflow has no trigger node.",
    });
  } else if (triggerNodeIds.length > WORKFLOW_LIMITS.maxTriggers) {
    issues.push({
      severity: triggerSeverity,
      code: "MULTIPLE_TRIGGERS",
      message: `Workflow has ${triggerNodeIds.length} trigger nodes; v1 supports at most ${WORKFLOW_LIMITS.maxTriggers}.`,
    });
  }

  // Reachability warnings when at least one trigger exists.
  if (triggerNodeIds.length > 0) {
    const adjacency = new Map<string, string[]>();
    for (const id of nodeMap.keys()) {
      adjacency.set(id, []);
    }
    for (const edge of validDagEdges) {
      adjacency.get(edge.source)?.push(edge.target);
    }

    const reachable = new Set<string>();
    const queue = [...triggerNodeIds];
    for (const id of queue) reachable.add(id);

    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of adjacency.get(current) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }

    for (const id of nodeMap.keys()) {
      if (!reachable.has(id)) {
        issues.push({
          severity: "warning",
          code: "NODE_UNREACHABLE",
          message: `Node "${id}" is not reachable from any trigger node.`,
          nodeId: id,
        });
      }
    }
  }

  return finalize();
}

export * from "./node-specs.js";
