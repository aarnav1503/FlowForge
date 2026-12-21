import { WORKFLOW_LIMITS } from "./constants.js";

/**
 * Safe, deterministic, zero-eval expression & template resolver.
 *
 * Supported syntax:
 *   - `{{trigger.body.email}}`
 *   - `{{trigger.headers["x-order-id"]}}`
 *   - `{{nodes.http_1.output.customerId}}`
 *   - `{{trigger.body.items[0].sku}}` or `{{trigger.body.items.0.sku}}`
 *   - Multiple expressions embedded in a single string.
 *
 * Strictly forbids:
 *   - `eval`, `Function`, dynamic JS operators, assignments, method calls `(...)`
 *   - Prototype keys (`__proto__`, `constructor`, `prototype`)
 *   - Sensitive/runtime roots (`process`, `env`, `global`, `globalThis`, `credentials`, `secrets`, `fs`, `require`)
 */
export type ExpressionErrorCode =
  | "EXPRESSION_INVALID_SYNTAX"
  | "EXPRESSION_FORBIDDEN_ROOT"
  | "EXPRESSION_FORBIDDEN_KEY"
  | "EXPRESSION_TOO_LONG"
  | "EXPRESSION_MISSING_REFERENCE";

export class ExpressionResolutionError extends Error {
  constructor(
    public readonly code: ExpressionErrorCode,
    message: string,
    public readonly expression: string,
  ) {
    super(message);
    this.name = "ExpressionResolutionError";
  }
}

const ALLOWED_ROOTS = new Set(["trigger", "nodes", "execution"]);

const FORBIDDEN_ROOTS = new Set([
  "process",
  "env",
  "global",
  "globalthis",
  "window",
  "document",
  "require",
  "module",
  "exports",
  "fs",
  "child_process",
  "credentials",
  "credential",
  "secrets",
  "secret",
  "buffer",
  "function",
  "eval",
]);

const FORBIDDEN_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "__definegetter__",
  "__definesetter__",
  "__lookupgetter__",
  "__lookupsetter__",
]);

const SAFE_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const TEMPLATE_TOKEN_REGEX = /\{\{([\s\S]*?)\}\}/g;

export type PathSegment = string | number;

export interface ExpressionContext {
  trigger: unknown;
  nodes: Readonly<Record<string, { output: unknown } | undefined>>;
  execution?: {
    id: string;
    startedAt: string;
    mode: "live" | "simulation";
  };
}

export interface ResolveExpressionOptions {
  /** When true (default), missing references throw ExpressionResolutionError. */
  strict?: boolean;
}

/**
 * Parses a single expression path (without `{{ }}`) into validated path segments.
 * Rejects calls, assignments, operators, prototype keys, and disallowed roots.
 */
export function parseExpressionPath(rawExpression: string): PathSegment[] {
  const expr = rawExpression.trim();
  if (expr.length === 0) {
    throw new ExpressionResolutionError(
      "EXPRESSION_INVALID_SYNTAX",
      "Expression cannot be empty.",
      rawExpression,
    );
  }
  if (expr.length > WORKFLOW_LIMITS.maxExpressionLength) {
    throw new ExpressionResolutionError(
      "EXPRESSION_TOO_LONG",
      `Expression exceeds maximum length of ${WORKFLOW_LIMITS.maxExpressionLength} characters.`,
      expr.slice(0, 64),
    );
  }

  // Reject any attempt to invoke functions, use assignments, backticks, semicolons, or JS operators.
  if (/[()=;`&|!<>?+*%/\\^~]/.test(expr)) {
    throw new ExpressionResolutionError(
      "EXPRESSION_INVALID_SYNTAX",
      `Expression "${expr}" contains disallowed syntax or operator.`,
      expr,
    );
  }

  const segments: PathSegment[] = [];
  let i = 0;

  while (i < expr.length) {
    if (expr[i] === ".") {
      i += 1;
      if (i >= expr.length || expr[i] === ".") {
        throw new ExpressionResolutionError(
          "EXPRESSION_INVALID_SYNTAX",
          `Unexpected dot in expression "${expr}".`,
          expr,
        );
      }
    }

    if (expr[i] === "[") {
      i += 1;
      if (expr[i] === '"' || expr[i] === "'") {
        const quote = expr[i];
        i += 1;
        let key = "";
        while (i < expr.length && expr[i] !== quote) {
          key += expr[i];
          i += 1;
        }
        if (expr[i] !== quote || expr[i + 1] !== "]") {
          throw new ExpressionResolutionError(
            "EXPRESSION_INVALID_SYNTAX",
            `Unterminated bracket key in expression "${expr}".`,
            expr,
          );
        }
        if (key.length === 0) {
          throw new ExpressionResolutionError(
            "EXPRESSION_INVALID_SYNTAX",
            `Empty bracket key in expression "${expr}".`,
            expr,
          );
        }
        segments.push(key);
        i += 2;
      } else {
        let indexStr = "";
        while (i < expr.length && expr[i] !== "]") {
          indexStr += expr[i];
          i += 1;
        }
        if (expr[i] !== "]" || !/^\d+$/.test(indexStr)) {
          throw new ExpressionResolutionError(
            "EXPRESSION_INVALID_SYNTAX",
            `Bracket accessor must be a non-negative integer or quoted string in "${expr}".`,
            expr,
          );
        }
        segments.push(Number(indexStr));
        i += 1;
      }
      continue;
    }

    let ident = "";
    while (i < expr.length && expr[i] !== "." && expr[i] !== "[") {
      ident += expr[i];
      i += 1;
    }
    if (/^\d+$/.test(ident) && segments.length > 0) {
      segments.push(Number(ident));
    } else if (SAFE_IDENTIFIER_REGEX.test(ident)) {
      segments.push(ident);
    } else {
      throw new ExpressionResolutionError(
        "EXPRESSION_INVALID_SYNTAX",
        `Invalid identifier "${ident}" in expression "${expr}".`,
        expr,
      );
    }
  }

  if (segments.length === 0 || typeof segments[0] !== "string") {
    throw new ExpressionResolutionError(
      "EXPRESSION_INVALID_SYNTAX",
      `Expression "${expr}" must start with a valid root identifier.`,
      expr,
    );
  }

  const root = segments[0];
  if (FORBIDDEN_ROOTS.has(root.toLowerCase())) {
    throw new ExpressionResolutionError(
      "EXPRESSION_FORBIDDEN_ROOT",
      `Access to root "${root}" is forbidden in expressions.`,
      expr,
    );
  }
  if (!ALLOWED_ROOTS.has(root)) {
    throw new ExpressionResolutionError(
      "EXPRESSION_FORBIDDEN_ROOT",
      `Unknown expression root "${root}". Allowed roots: trigger, nodes, execution.`,
      expr,
    );
  }

  for (const segment of segments) {
    if (typeof segment === "string" && FORBIDDEN_KEYS.has(segment.toLowerCase())) {
      throw new ExpressionResolutionError(
        "EXPRESSION_FORBIDDEN_KEY",
        `Access to forbidden property "${segment}" is blocked.`,
        expr,
      );
    }
  }

  return segments;
}

function resolvePath(
  segments: PathSegment[],
  ctx: ExpressionContext,
  rawExpression: string,
  strict: boolean,
): unknown {
  let current: unknown = ctx;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (current === null || current === undefined) {
      if (strict) {
        throw new ExpressionResolutionError(
          "EXPRESSION_MISSING_REFERENCE",
          `Cannot resolve "${rawExpression}": segment "${String(segment)}" is unreachable because parent is ${current === null ? "null" : "undefined"}.`,
          rawExpression,
        );
      }
      return undefined;
    }

    if (typeof segment === "number") {
      if (!Array.isArray(current) || segment < 0 || segment >= current.length) {
        if (strict) {
          throw new ExpressionResolutionError(
            "EXPRESSION_MISSING_REFERENCE",
            `Cannot resolve "${rawExpression}": array index ${segment} is out of bounds.`,
            rawExpression,
          );
        }
        return undefined;
      }
      current = current[segment];
      continue;
    }

    if (typeof current !== "object" || Array.isArray(current)) {
      if (strict) {
        throw new ExpressionResolutionError(
          "EXPRESSION_MISSING_REFERENCE",
          `Cannot resolve "${rawExpression}": property "${segment}" does not exist on non-object value.`,
          rawExpression,
        );
      }
      return undefined;
    }

    // Only allow own properties—never traverse prototype chain.
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      if (strict) {
        throw new ExpressionResolutionError(
          "EXPRESSION_MISSING_REFERENCE",
          `Missing reference "${rawExpression}": property "${segment}" was not found.`,
          rawExpression,
        );
      }
      return undefined;
    }

    const next = (current as Record<string, unknown>)[segment];
    if (typeof next === "function") {
      throw new ExpressionResolutionError(
        "EXPRESSION_FORBIDDEN_KEY",
        `Expressions cannot access function property "${segment}".`,
        rawExpression,
      );
    }
    current = next;
  }

  return current;
}

/**
 * Checks balanced `{{` and `}}` delimiters before evaluating templates.
 */
function assertBalancedBraces(template: string): void {
  let index = 0;
  let openCount = 0;
  while (index < template.length) {
    if (template[index] === "{" && template[index + 1] === "{") {
      if (openCount > 0) {
        throw new ExpressionResolutionError(
          "EXPRESSION_INVALID_SYNTAX",
          `Nested "{{" is not allowed in template "${template}".`,
          template,
        );
      }
      openCount += 1;
      index += 2;
      continue;
    }
    if (template[index] === "}" && template[index + 1] === "}") {
      if (openCount === 0) {
        throw new ExpressionResolutionError(
          "EXPRESSION_INVALID_SYNTAX",
          `Unmatched "}}" in template "${template}".`,
          template,
        );
      }
      openCount -= 1;
      index += 2;
      continue;
    }
    index += 1;
  }
  if (openCount !== 0) {
    throw new ExpressionResolutionError(
      "EXPRESSION_INVALID_SYNTAX",
      `Unclosed "{{" in template "${template}".`,
      template,
    );
  }
}

function formatInterpolatedValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * Resolves a string containing zero, one, or multiple `{{ ... }}` expressions.
 * If the entire string is a single expression (ignoring outer whitespace? exact match),
 * returns the original typed value; otherwise returns an interpolated string.
 */
export function resolveExpressionValue(
  input: unknown,
  ctx: ExpressionContext,
  options: ResolveExpressionOptions = {},
): unknown {
  const strict = options.strict ?? true;

  if (typeof input !== "string") {
    if (Array.isArray(input)) {
      return input.map((item) => resolveExpressionValue(item, ctx, options));
    }
    if (input !== null && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        if (FORBIDDEN_KEYS.has(k.toLowerCase())) {
          throw new ExpressionResolutionError(
            "EXPRESSION_FORBIDDEN_KEY",
            `Forbidden key "${k}" encountered during resolution.`,
            k,
          );
        }
        out[k] = resolveExpressionValue(v, ctx, options);
      }
      return out;
    }
    return input;
  }

  if (!input.includes("{{") && !input.includes("}}")) {
    return input;
  }

  assertBalancedBraces(input);

  // Exact single expression preserves its native type (number, boolean, object, array, null).
  const singleMatch = /^\{\{([\s\S]*?)\}\}$/.exec(input);
  if (singleMatch && !singleMatch[1]!.includes("{{")) {
    const rawExpr = singleMatch[1]!;
    const segments = parseExpressionPath(rawExpr);
    return resolvePath(segments, ctx, rawExpr.trim(), strict);
  }

  return input.replace(TEMPLATE_TOKEN_REGEX, (_match, rawExpr: string) => {
    const segments = parseExpressionPath(rawExpr);
    const resolved = resolvePath(segments, ctx, rawExpr.trim(), strict);
    return formatInterpolatedValue(resolved);
  });
}

export function resolveTemplateString(
  template: string,
  ctx: ExpressionContext,
  options: ResolveExpressionOptions = {},
): string {
  const value = resolveExpressionValue(template, ctx, options);
  return formatInterpolatedValue(value);
}
