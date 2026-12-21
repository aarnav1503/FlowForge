import { z } from "zod";
import { EXECUTION_EVENT_TYPES, EXECUTION_STATUSES } from "@flowforge/shared";

export const executeWorkflowSchema = z
  .object({
    triggerInput: z.record(z.unknown()).default({}),
    triggerType: z.enum(["MANUAL", "WEBHOOK"]).default("MANUAL"),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .default({ triggerInput: {}, triggerType: "MANUAL" });

export const listExecutionsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(512).optional(),
    workflowId: z.string().uuid().optional(),
    status: z.enum(EXECUTION_STATUSES).optional(),
    triggerType: z.enum(["MANUAL", "WEBHOOK", "RETRY", "SCHEDULE"]).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .strict();

export const listExecutionLogsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(100),
    afterSeq: z.coerce.number().int().min(0).default(0),
    level: z.enum(["DEBUG", "INFO", "WARN", "ERROR"]).optional(),
    nodeId: z.string().min(1).max(64).optional(),
  })
  .strict();

export const listExecutionEventsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(100),
    afterSeq: z.coerce.number().int().min(0).default(0),
    eventType: z.enum(EXECUTION_EVENT_TYPES).optional(),
    nodeId: z.string().min(1).max(64).optional(),
  })
  .strict();

export type ExecuteWorkflowDto = z.infer<typeof executeWorkflowSchema>;
export type ListExecutionsQueryDto = z.infer<typeof listExecutionsQuerySchema>;
export type ListExecutionLogsQueryDto = z.infer<typeof listExecutionLogsQuerySchema>;
export type ListExecutionEventsQueryDto = z.infer<typeof listExecutionEventsQuerySchema>;
