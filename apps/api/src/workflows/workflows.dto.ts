import { z } from "zod";
import { WORKFLOW_SCHEMA_VERSION } from "@flowforge/workflow-schema";

export const workflowStatusEnum = z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]);

export const createWorkflowSchema = z
  .object({
    name: z.string().trim().min(1, "Workflow name is required.").max(160),
    description: z.string().trim().max(2000).nullable().optional(),
    draftGraph: z.unknown().optional(),
  })
  .strict();

export const updateWorkflowSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["DRAFT", "PAUSED", "ARCHIVED"]).optional(),
    draftGraph: z.unknown().optional(),
    expectedRevision: z.number().int().min(1),
  })
  .strict();

export const validateWorkflowRequestSchema = z
  .object({
    graph: z.unknown(),
    mode: z.enum(["draft", "execute"]).default("draft"),
  })
  .strict();

export const listWorkflowsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(512).optional(),
    search: z.string().trim().max(160).optional(),
    status: workflowStatusEnum.optional(),
  })
  .strict();

export const createVersionSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    changeDescription: z.string().trim().max(2000).optional(),
  })
  .strict()
  .optional();

export const listVersionsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();

export type CreateWorkflowDto = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowDto = z.infer<typeof updateWorkflowSchema>;
export type ValidateWorkflowRequestDto = z.infer<typeof validateWorkflowRequestSchema>;
export type ListWorkflowsQueryDto = z.infer<typeof listWorkflowsQuerySchema>;
export type CreateVersionDto = z.infer<typeof createVersionSchema>;
export type ListVersionsQueryDto = z.infer<typeof listVersionsQuerySchema>;

export const DEFAULT_WORKFLOW_SCHEMA_VERSION = WORKFLOW_SCHEMA_VERSION;
