import { z } from "zod";
import { WORKFLOW_LIMITS } from "@flowforge/shared";

/**
 * Phase 1 baseline export of the canonical Workflow Schema v1.0 identifier and
 * minimal structural types. Full graph validation, DAG checks, expression AST,
 * semantic diff, and AI patch schemas are scheduled for Phase 2+.
 */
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

export const workflowNodeBaseSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  type: z.string().min(1).max(64),
  version: z.number().int().min(1),
  label: z.string().max(80).optional(),
  description: z.string().max(500).optional(),
  position: workflowPositionSchema,
  disabled: z.boolean().optional(),
  config: z.record(z.unknown()),
});

export const workflowEdgeSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  source: z.string().min(1),
  sourceHandle: z.string().min(1),
  target: z.string().min(1),
  targetHandle: z.string().min(1),
  label: z.string().max(64).optional(),
});

export const workflowDefinitionShellSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  nodes: z.array(workflowNodeBaseSchema).max(WORKFLOW_LIMITS.maxNodes),
  edges: z.array(workflowEdgeSchema).max(WORKFLOW_LIMITS.maxEdges),
});

export type WorkflowNodeBase = z.infer<typeof workflowNodeBaseSchema>;
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;
export type WorkflowDefinitionShell = z.infer<typeof workflowDefinitionShellSchema>;
