import {
  resolveExpressionValue,
  type ExpressionContext,
} from "@flowforge/shared";
import type { ConditionConfig, ConditionLeafRule, ConditionRuleGroup } from "../core-nodes/condition.js";

function toComparableNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return null;
}

function evaluateLeaf(rule: ConditionLeafRule, ctx: ExpressionContext): boolean {
  const left = resolveExpressionValue(rule.left, ctx, { strict: false });
  const right = resolveExpressionValue(rule.right, ctx, { strict: false });

  switch (rule.operator) {
    case "eq":
      return left === right;
    case "neq":
      return left !== right;
    case "gt": {
      const a = toComparableNumber(left);
      const b = toComparableNumber(right);
      return a !== null && b !== null ? a > b : false;
    }
    case "gte": {
      const a = toComparableNumber(left);
      const b = toComparableNumber(right);
      return a !== null && b !== null ? a >= b : false;
    }
    case "lt": {
      const a = toComparableNumber(left);
      const b = toComparableNumber(right);
      return a !== null && b !== null ? a < b : false;
    }
    case "lte": {
      const a = toComparableNumber(left);
      const b = toComparableNumber(right);
      return a !== null && b !== null ? a <= b : false;
    }
    case "contains":
      if (typeof left === "string") return left.includes(String(right ?? ""));
      if (Array.isArray(left)) return left.includes(right);
      return false;
    case "not_contains":
      if (typeof left === "string") return !left.includes(String(right ?? ""));
      if (Array.isArray(left)) return !left.includes(right);
      return true;
    case "starts_with":
      return typeof left === "string" && typeof right === "string" && left.startsWith(right);
    case "ends_with":
      return typeof left === "string" && typeof right === "string" && left.endsWith(right);
    case "in":
      return Array.isArray(right) && right.includes(left);
    case "not_in":
      return Array.isArray(right) ? !right.includes(left) : true;
    case "exists":
      return left !== undefined && left !== null;
    case "not_exists":
      return left === undefined || left === null;
    case "is_empty":
      if (left === undefined || left === null || left === "") return true;
      if (Array.isArray(left)) return left.length === 0;
      if (typeof left === "object") return Object.keys(left).length === 0;
      return false;
    case "is_not_empty":
      if (left === undefined || left === null || left === "") return false;
      if (Array.isArray(left)) return left.length > 0;
      if (typeof left === "object") return Object.keys(left).length > 0;
      return true;
    case "is_true":
      return left === true;
    case "is_false":
      return left === false;
  }
}

function evaluateNode(
  node: ConditionLeafRule | ConditionRuleGroup,
  ctx: ExpressionContext,
): boolean {
  if (!("combinator" in node)) {
    return evaluateLeaf(node, ctx);
  }
  if (node.rules.length === 0) {
    return node.combinator === "and";
  }
  return node.combinator === "and"
    ? node.rules.every((child) => evaluateNode(child, ctx))
    : node.rules.some((child) => evaluateNode(child, ctx));
}

export function evaluateConditionConfig(
  config: ConditionConfig,
  ctx: ExpressionContext,
): { result: boolean; matchedBranch: "true" | "false" } {
  const result = evaluateNode(config, ctx);
  return {
    result,
    matchedBranch: result ? "true" : "false",
  };
}
