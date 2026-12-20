import { z, type ZodTypeDef } from "zod";
import type { NodeManifest } from "../manifest.js";

export const CONDITION_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "in",
  "not_in",
  "exists",
  "not_exists",
  "is_empty",
  "is_not_empty",
  "is_true",
  "is_false",
] as const;

export const conditionLeafRuleSchema = z
  .object({
    left: z.unknown(),
    operator: z.enum(CONDITION_OPERATORS),
    right: z.unknown().optional(),
  })
  .strict();

export type ConditionLeafRule = z.infer<typeof conditionLeafRuleSchema>;

export interface ConditionRuleGroup {
  combinator: "and" | "or";
  rules: Array<ConditionLeafRule | ConditionRuleGroup>;
}

const MAX_RULE_DEPTH = 4;

function countDepth(node: ConditionLeafRule | ConditionRuleGroup, current = 1): number {
  if (!("combinator" in node)) return current;
  if (node.rules.length === 0) return current;
  return Math.max(...node.rules.map((child) => countDepth(child, current + 1)));
}

function countRules(node: ConditionLeafRule | ConditionRuleGroup): number {
  if (!("combinator" in node)) return 1;
  return node.rules.reduce((sum, child) => sum + countRules(child), 0);
}

const conditionNodeSchema: z.ZodType<ConditionLeafRule | ConditionRuleGroup, ZodTypeDef, unknown> =
  z.lazy(() => z.union([conditionLeafRuleSchema, conditionGroupSchema]));

const conditionGroupSchema: z.ZodType<ConditionRuleGroup, ZodTypeDef, unknown> = z
  .object({
    combinator: z.enum(["and", "or"]).default("and"),
    rules: z.array(conditionNodeSchema).default([]),
  })
  .strict();

export const conditionConfigSchema = z
  .object({
    combinator: z.enum(["and", "or"]).default("and"),
    rules: z.array(conditionNodeSchema).default([]),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (countDepth(val) > MAX_RULE_DEPTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rules"],
        message: `Condition rule nesting exceeds maximum depth of ${MAX_RULE_DEPTH}.`,
      });
    }
    if (countRules(val) > 25) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rules"],
        message: "Condition node supports at most 25 leaf rules.",
      });
    }
  });

export type ConditionConfig = z.infer<typeof conditionConfigSchema>;

export const conditionManifest: NodeManifest<ConditionConfig> = {
  type: "condition",
  version: 1,
  displayName: "Condition",
  description: "Evaluates deterministic structured rules and routes execution to true or false.",
  category: "logic",
  icon: "git-branch",
  isTrigger: false,
  inputs: [
    {
      id: "input",
      label: "Input",
      dataType: "json",
      required: false,
      multiple: true,
    },
  ],
  outputs: [
    {
      id: "true",
      label: "True",
      dataType: "json",
      multiple: true,
      description: "Activated when the structured rule tree evaluates to true.",
    },
    {
      id: "false",
      label: "False",
      dataType: "json",
      multiple: true,
      description: "Activated when the structured rule tree evaluates to false.",
    },
  ],
  configSchema: conditionConfigSchema,
  defaultConfig: {
    combinator: "and",
    rules: [],
  },
  defaultTimeoutMs: 5_000,
  maxTimeoutMs: 10_000,
  defaultRetryPolicy: {
    maxAttempts: 1,
    backoffMs: 1_000,
    backoffStrategy: "fixed",
    idempotentByDefault: true,
  },
  sideEffectClass: "none",
  simulationPolicy: "execute_pure",
  documentation: {
    summary: "Deterministic branching using structured operators (never executes JavaScript or eval).",
    examples: [
      {
        title: "Order total above 5000",
        config: {
          combinator: "and",
          rules: [{ left: "{{trigger.body.total}}", operator: "gt", right: 5000 }],
        },
      },
    ],
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
