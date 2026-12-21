import { z } from "zod";
import { isValidIanaTimezone, parseCronExpression } from "@flowforge/shared";

export const createWebhookTriggerSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    enabled: z.boolean().default(true),
    authMode: z.enum(["HMAC_SHA256", "HEADER_TOKEN"]).default("HMAC_SHA256"),
    expectedMethod: z.enum(["POST", "PUT"]).default("POST"),
    signatureHeader: z.string().trim().toLowerCase().min(1).max(64).default("x-flowforge-signature"),
    timestampHeader: z.string().trim().toLowerCase().min(1).max(64).default("x-flowforge-timestamp"),
    tokenHeader: z.string().trim().toLowerCase().min(1).max(64).default("x-flowforge-token"),
    deliveryIdHeader: z.string().trim().toLowerCase().min(1).max(64).default("idempotency-key"),
    allowedContentTypes: z
      .array(z.string().trim().toLowerCase().min(3).max(64))
      .min(1)
      .max(5)
      .default(["application/json"]),
    workflowVersionId: z.string().uuid().optional(),
  })
  .strict();

export const createScheduleTriggerSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    enabled: z.boolean().default(true),
    cronExpression: z
      .string()
      .trim()
      .min(9)
      .max(128)
      .superRefine((expr, ctx) => {
        try {
          parseCronExpression(expr);
        } catch (err) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : "Invalid cron expression.",
          });
        }
      }),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine((tz) => isValidIanaTimezone(tz), "Invalid IANA timezone identifier."),
    catchUpPolicy: z.enum(["SKIP_MISSED", "RUN_ONCE"]).default("SKIP_MISSED"),
    payload: z.record(z.unknown()).default({}),
    workflowVersionId: z.string().uuid().optional(),
  })
  .strict();

export const updateTriggerSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    cronExpression: z
      .string()
      .trim()
      .min(9)
      .max(128)
      .superRefine((expr, ctx) => {
        try {
          parseCronExpression(expr);
        } catch (err) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : "Invalid cron expression.",
          });
        }
      })
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine((tz) => isValidIanaTimezone(tz), "Invalid IANA timezone identifier.")
      .optional(),
    catchUpPolicy: z.enum(["SKIP_MISSED", "RUN_ONCE"]).optional(),
    expectedMethod: z.enum(["POST", "PUT"]).optional(),
    allowedContentTypes: z.array(z.string().trim().toLowerCase().min(3).max(64)).min(1).max(5).optional(),
    payload: z.record(z.unknown()).optional(),
  })
  .strict();

export const listDeliveriesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();

export type CreateWebhookTriggerDto = z.infer<typeof createWebhookTriggerSchema>;
export type CreateScheduleTriggerDto = z.infer<typeof createScheduleTriggerSchema>;
export type UpdateTriggerDto = z.infer<typeof updateTriggerSchema>;
export type ListDeliveriesQueryDto = z.infer<typeof listDeliveriesQuerySchema>;
