import { hasUnsafeObjectKeys, redactSensitiveValue } from "@flowforge/shared";

export type DiffChangeKind = "ADDED" | "MODIFIED" | "REMOVED" | "UNCHANGED";

export type ProposalLifecycleStatus =
  | "generating"
  | "ready"
  | "invalid"
  | "stale"
  | "approved"
  | "rejected"
  | "failed";

export interface FieldDiffItem {
  path: string;
  kind: Exclude<DiffChangeKind, "UNCHANGED">;
  hasBefore: boolean;
  hasAfter: boolean;
  before: unknown;
  after: unknown;
  redacted: boolean;
}

export interface NodeDiffItem {
  id: string;
  kind: DiffChangeKind;
  beforeNode: Record<string, unknown> | null;
  afterNode: Record<string, unknown> | null;
  configChanges: FieldDiffItem[];
  metaChanges: FieldDiffItem[];
  positionChanged: boolean;
}

export interface EdgeDiffItem {
  id: string;
  kind: DiffChangeKind;
  beforeEdge: Record<string, unknown> | null;
  afterEdge: Record<string, unknown> | null;
  fieldChanges: FieldDiffItem[];
}

export interface GraphDiffResult {
  hasStableIdentity: boolean;
  identityWarnings: string[];
  nodes: NodeDiffItem[];
  edges: EdgeDiffItem[];
  summary: {
    addedNodes: number;
    modifiedNodes: number;
    removedNodes: number;
    unchangedNodes: number;
    addedEdges: number;
    modifiedEdges: number;
    removedEdges: number;
    totalChanges: number;
  };
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|set-cookie|api[-_]?key|secret|token|password|credential|private[-_]?key)/i;
const MAX_DEPTH = 16;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSensitivePath(path: string): boolean {
  return path
    .split(/[.[\]]/)
    .filter(Boolean)
    .some((seg) => SENSITIVE_KEY_PATTERN.test(seg));
}

function redactField(value: unknown, path: string): { value: unknown; redacted: boolean } {
  if (value === undefined) return { value: undefined, redacted: false };
  if (isSensitivePath(path)) return { value: "[REDACTED]", redacted: true };
  if (hasUnsafeObjectKeys(value)) return { value: "[UNSAFE_OBJECT_OMITTED]", redacted: true };
  return { value: redactSensitiveValue(value), redacted: false };
}

export function deepEqualJson(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > MAX_DEPTH) return false;
  if (typeof a !== typeof b || a === null || b === null) return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualJson(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a)
      .filter((k) => !FORBIDDEN_KEYS.has(k))
      .sort();
    const keysB = Object.keys(b)
      .filter((k) => !FORBIDDEN_KEYS.has(k))
      .sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i += 1) {
      const k = keysA[i];
      if (k === undefined || k !== keysB[i]) return false;
      if (
        Object.prototype.hasOwnProperty.call(a, k) !==
        Object.prototype.hasOwnProperty.call(b, k)
      ) {
        return false;
      }
      if (!deepEqualJson(a[k], b[k], depth + 1)) return false;
    }
    return true;
  }

  return false;
}

/**
 * Computes recursive field-level differences between two JSON structures.
 * Preserves nested objects/arrays strictly (never flattens them into strings),
 * distinguishes absent vs `null`, and redacts sensitive keys.
 */
export function diffStructuredFields(
  before: unknown,
  after: unknown,
  basePath = "",
  depth = 0,
): FieldDiffItem[] {
  if (deepEqualJson(before, after, depth)) {
    return [];
  }

  if (depth > MAX_DEPTH) {
    const rb = redactField(before, basePath);
    const ra = redactField(after, basePath);
    return [
      {
        path: basePath || "$",
        kind: "MODIFIED",
        hasBefore: before !== undefined,
        hasAfter: after !== undefined,
        before: rb.value,
        after: ra.value,
        redacted: rb.redacted || ra.redacted,
      },
    ];
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const out: FieldDiffItem[] = [];
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i += 1) {
      const path = `${basePath}[${i}]`;
      const hasBefore = i < before.length;
      const hasAfter = i < after.length;
      if (!hasBefore && hasAfter) {
        const ra = redactField(after[i], path);
        out.push({
          path,
          kind: "ADDED",
          hasBefore: false,
          hasAfter: true,
          before: undefined,
          after: ra.value,
          redacted: ra.redacted,
        });
      } else if (hasBefore && !hasAfter) {
        const rb = redactField(before[i], path);
        out.push({
          path,
          kind: "REMOVED",
          hasBefore: true,
          hasAfter: false,
          before: rb.value,
          after: undefined,
          redacted: rb.redacted,
        });
      } else {
        out.push(...diffStructuredFields(before[i], after[i], path, depth + 1));
      }
    }
    return out;
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const out: FieldDiffItem[] = [];
    const keys = new Set([
      ...Object.keys(before).filter((k) => !FORBIDDEN_KEYS.has(k)),
      ...Object.keys(after).filter((k) => !FORBIDDEN_KEYS.has(k)),
    ]);
    for (const key of [...keys].sort()) {
      const path = basePath ? `${basePath}.${key}` : key;
      const hasBefore = Object.prototype.hasOwnProperty.call(before, key);
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
      if (!hasBefore && hasAfter) {
        const ra = redactField(after[key], path);
        out.push({
          path,
          kind: "ADDED",
          hasBefore: false,
          hasAfter: true,
          before: undefined,
          after: ra.value,
          redacted: ra.redacted,
        });
      } else if (hasBefore && !hasAfter) {
        const rb = redactField(before[key], path);
        out.push({
          path,
          kind: "REMOVED",
          hasBefore: true,
          hasAfter: false,
          before: rb.value,
          after: undefined,
          redacted: rb.redacted,
        });
      } else {
        out.push(...diffStructuredFields(before[key], after[key], path, depth + 1));
      }
    }
    return out;
  }

  const rb = redactField(before, basePath);
  const ra = redactField(after, basePath);
  return [
    {
      path: basePath || "$",
      kind: before === undefined ? "ADDED" : after === undefined ? "REMOVED" : "MODIFIED",
      hasBefore: before !== undefined,
      hasAfter: after !== undefined,
      before: rb.value,
      after: ra.value,
      redacted: rb.redacted || ra.redacted,
    },
  ];
}

function indexByStableId(
  items: unknown,
  label: string,
  warnings: string[],
): { map: Map<string, Record<string, unknown>>; valid: boolean } {
  const map = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(items)) return { map, valid: true };
  let valid = true;

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    if (!isPlainObject(raw)) {
      warnings.push(`${label} entry at index ${i} is not an object.`);
      valid = false;
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id) {
      warnings.push(`${label} entry at index ${i} is missing a stable "id".`);
      valid = false;
      continue;
    }
    if (map.has(id)) {
      warnings.push(`Duplicate ${label.toLowerCase()} ID "${id}" detected.`);
      valid = false;
      continue;
    }
    map.set(id, raw);
  }
  return { map, valid };
}

/**
 * Computes a deterministic graph diff between two workflow graphs strictly by
 * stable node and edge IDs (never inferred from labels).
 * Neither input graph is ever mutated.
 */
export function computeGraphDiff(
  beforeGraph: { nodes?: unknown[]; edges?: unknown[] } | null | undefined,
  afterGraph: { nodes?: unknown[]; edges?: unknown[] } | null | undefined,
): GraphDiffResult {
  const identityWarnings: string[] = [];

  const beforeNodesIdx = indexByStableId(beforeGraph?.nodes, "Base node", identityWarnings);
  const afterNodesIdx = indexByStableId(afterGraph?.nodes, "Proposed node", identityWarnings);
  const beforeEdgesIdx = indexByStableId(beforeGraph?.edges, "Base edge", identityWarnings);
  const afterEdgesIdx = indexByStableId(afterGraph?.edges, "Proposed edge", identityWarnings);

  const hasStableIdentity =
    beforeNodesIdx.valid && afterNodesIdx.valid && beforeEdgesIdx.valid && afterEdgesIdx.valid;

  const nodeIds = [...new Set([...beforeNodesIdx.map.keys(), ...afterNodesIdx.map.keys()])].sort();
  const nodes: NodeDiffItem[] = [];

  let addedNodes = 0;
  let modifiedNodes = 0;
  let removedNodes = 0;
  let unchangedNodes = 0;

  for (const id of nodeIds) {
    const b = beforeNodesIdx.map.get(id) ?? null;
    const a = afterNodesIdx.map.get(id) ?? null;

    if (!b && a) {
      addedNodes += 1;
      nodes.push({
        id,
        kind: "ADDED",
        beforeNode: null,
        afterNode: a,
        configChanges: [],
        metaChanges: [],
        positionChanged: false,
      });
      continue;
    }

    if (b && !a) {
      removedNodes += 1;
      nodes.push({
        id,
        kind: "REMOVED",
        beforeNode: b,
        afterNode: null,
        configChanges: [],
        metaChanges: [],
        positionChanged: false,
      });
      continue;
    }

    if (b && a) {
      const configChanges = diffStructuredFields(b.config ?? {}, a.config ?? {}, "config");
      const metaBefore: Record<string, unknown> = {};
      const metaAfter: Record<string, unknown> = {};
      for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (k === "config" || k === "position" || FORBIDDEN_KEYS.has(k)) continue;
        if (Object.prototype.hasOwnProperty.call(b, k)) metaBefore[k] = b[k];
        if (Object.prototype.hasOwnProperty.call(a, k)) metaAfter[k] = a[k];
      }
      const metaChanges = diffStructuredFields(metaBefore, metaAfter, "");
      const positionChanged = !deepEqualJson(b.position, a.position);

      if (configChanges.length > 0 || metaChanges.length > 0 || positionChanged) {
        modifiedNodes += 1;
        nodes.push({
          id,
          kind: "MODIFIED",
          beforeNode: b,
          afterNode: a,
          configChanges,
          metaChanges,
          positionChanged,
        });
      } else {
        unchangedNodes += 1;
        nodes.push({
          id,
          kind: "UNCHANGED",
          beforeNode: b,
          afterNode: a,
          configChanges: [],
          metaChanges: [],
          positionChanged: false,
        });
      }
    }
  }

  const edgeIds = [...new Set([...beforeEdgesIdx.map.keys(), ...afterEdgesIdx.map.keys()])].sort();
  const edges: EdgeDiffItem[] = [];
  let addedEdges = 0;
  let modifiedEdges = 0;
  let removedEdges = 0;

  for (const id of edgeIds) {
    const b = beforeEdgesIdx.map.get(id) ?? null;
    const a = afterEdgesIdx.map.get(id) ?? null;

    if (!b && a) {
      addedEdges += 1;
      edges.push({ id, kind: "ADDED", beforeEdge: null, afterEdge: a, fieldChanges: [] });
    } else if (b && !a) {
      removedEdges += 1;
      edges.push({ id, kind: "REMOVED", beforeEdge: b, afterEdge: null, fieldChanges: [] });
    } else if (b && a) {
      const fieldChanges = diffStructuredFields(b, a, "");
      if (fieldChanges.length > 0) {
        modifiedEdges += 1;
        edges.push({ id, kind: "MODIFIED", beforeEdge: b, afterEdge: a, fieldChanges });
      } else {
        edges.push({ id, kind: "UNCHANGED", beforeEdge: b, afterEdge: a, fieldChanges: [] });
      }
    }
  }

  return {
    hasStableIdentity,
    identityWarnings,
    nodes,
    edges,
    summary: {
      addedNodes,
      modifiedNodes,
      removedNodes,
      unchangedNodes,
      addedEdges,
      modifiedEdges,
      removedEdges,
      totalChanges: addedNodes + modifiedNodes + removedNodes + addedEdges + modifiedEdges + removedEdges,
    },
  };
}
