import { z } from "zod";
import { NODE_CATEGORIES } from "@flowforge/node-sdk/manifest";

export const listNodesQuerySchema = z
  .object({
    category: z.enum(NODE_CATEGORIES).optional(),
    includeDeprecated: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
  })
  .strict();

export const nodeTypeParamSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,63}$/, "Node type must be snake_case (2..64 chars).");

export const nodeVersionParamSchema = z.coerce
  .number()
  .int("Version must be an integer.")
  .min(1, "Version must be at least 1.")
  .max(1000, "Version is out of range.");

export const validateNodeRequestSchema = z
  .object({
    type: nodeTypeParamSchema,
    version: z.number().int().min(1).max(1000),
    config: z.unknown(),
    connection: z
      .object({
        sourceType: nodeTypeParamSchema,
        sourceVersion: z.number().int().min(1).max(1000),
        sourceHandle: z.string().min(1).max(64),
        targetType: nodeTypeParamSchema,
        targetVersion: z.number().int().min(1).max(1000),
        targetHandle: z.string().min(1).max(64),
      })
      .strict()
      .optional(),
  })
  .strict();

export type ListNodesQueryDto = z.infer<typeof listNodesQuerySchema>;
export type ValidateNodeRequestDto = z.infer<typeof validateNodeRequestSchema>;
