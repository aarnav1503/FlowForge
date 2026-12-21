import {
  redactSensitiveValue,
  type EdgeDiffEntryDto,
  type FieldDiffEntryDto,
  type MetadataDiffEntryDto,
  type NodeDiffEntryDto,
  type WorkflowDiffResponseDto,
} from "@flowforge/shared";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|set-cookie|api[-_]?key|secret|token|password|credential|private[-_]?key)/i;

const MAX_DIFF_DEPTH = 16;

export interface VersionSnapshotForDiff {
  id: string;
  workflowId: string;
  versionNumber: number;
  snapshotName: string;
  schemaVersion: string;
  label: string | null;
  changeDescription: string | null;
  graphHash: string;
  graphJson: unknown;
  createdAt: Date;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSensitivePath(path: string): boolean {
  const segments = path.split(/[.[\]]/).filter(Boolean);
  return segments.some((seg) => SENSITIVE_KEY_PATTERN.test(seg));
}

function safeRedact(value: unknown, path: string): { value: unknown; redacted: boolean } {
  if (value === undefined) return { value: undefined, redacted: false };
  if (isSensitivePath(path)) {
    return { value: "[REDACTED]", redacted: true };
  }
  const redacted = redactSensitiveValue(value);
  return { value: redacted, redacted: false };
}

/**
 * Deterministic deep equality that ignores object key ordering, preserves array
 * order strictly, distinguishes explicit `null` from `undefined`/absent, and skips
 * prototype-pollution keys safely.
 */
function deepEqualCanonical(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > MAX_DIFF_DEPTH) return false;
  if (typeof a !== typeof b || a === null || b === null) return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualCanonical(a[i], b[i], depth + 1)) return false;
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
      const k = keysA[i]!;
      if (k !== keysB[i]) return false;
      const hasA = Object.prototype.hasOwnProperty.call(a, k);
      const hasB = Object.prototype.hasOwnProperty.call(b, k);
      if (hasA !== hasB) return false;
      if (!deepEqualCanonical(a[k], b[k], depth + 1)) return false;
    }
    return true;
  }

  return false;
}

/**
 * Computes deterministic, field-level differences between two JSON-like values.
 * Never mutates either input value.
 */
export function diffStructuredValues(
  before: unknown,
  after: unknown,
  basePath = "",
  depth = 0,
): FieldDiffEntryDto[] {
  const entries: FieldDiffEntryDto[] = [];

  if (depth > MAX_DIFF_DEPTH) {
    if (!deepEqualCanonical(before, after, depth)) {
      const rb = safeRedact(before, basePath);
      const ra = safeRedact(after, basePath);
      entries.push({
        path: basePath || "$",
        kind: "MODIFIED",
        hasBefore: true,
        hasAfter: true,
        before: rb.value,
        after: ra.value,
        redacted: rb.redacted || ra.redacted,
      });
    }
    return entries;
  }

  // Ordered arrays: compare element-by-element so ordering changes are never hidden.
  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i += 1) {
      const nextPath = `${basePath}[${i}]`;
      const hasBefore = i < before.length;
      const hasAfter = i < after.length;
      if (!hasBefore && hasAfter) {
        const ra = safeRedact(after[i], nextPath);
        entries.push({
          path: nextPath,
          kind: "ADDED",
          hasBefore: false,
          hasAfter: true,
          before: undefined,
          after: ra.value,
          redacted: ra.redacted,
        });
      } else if (hasBefore && !hasAfter) {
        const rb = safeRedact(before[i], nextPath);
        entries.push({
          path: nextPath,
          kind: "REMOVED",
          hasBefore: true,
          hasAfter: false,
          before: rb.value,
          after: undefined,
          redacted: rb.redacted,
        });
      } else if (!deepEqualCanonical(before[i], after[i], depth + 1)) {
        if (
          (isPlainObject(before[i]) && isPlainObject(after[i])) ||
          (Array.isArray(before[i]) && Array.isArray(after[i]))
        ) {
          entries.push(...diffStructuredValues(before[i], after[i], nextPath, depth + 1));
        } else {
          const rb = safeRedact(before[i], nextPath);
          const ra = safeRedact(after[i], nextPath);
          entries.push({
            path: nextPath,
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: rb.value,
            after: ra.value,
            redacted: rb.redacted || ra.redacted,
          });
        }
      }
    }
    return entries;
  }

  // Plain objects: sort keys deterministically, distinguish absent vs explicit null.
  if (isPlainObject(before) && isPlainObject(after)) {
    const allKeys = new Set<string>();
    for (const k of Object.keys(before)) {
      if (!FORBIDDEN_KEYS.has(k)) allKeys.add(k);
    }
    for (const k of Object.keys(after)) {
      if (!FORBIDDEN_KEYS.has(k)) allKeys.add(k);
    }

    for (const key of [...allKeys].sort()) {
      const nextPath = basePath ? `${basePath}.${key}` : key;
      const hasBefore = Object.prototype.hasOwnProperty.call(before, key) && before[key] !== undefined;
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key) && after[key] !== undefined;

      if (!hasBefore && hasAfter) {
        const ra = safeRedact(after[key], nextPath);
        entries.push({
          path: nextPath,
          kind: "ADDED",
          hasBefore: false,
          hasAfter: true,
          before: undefined,
          after: ra.value,
          redacted: ra.redacted,
        });
      } else if (hasBefore && !hasAfter) {
        const rb = safeRedact(before[key], nextPath);
        entries.push({
          path: nextPath,
          kind: "REMOVED",
          hasBefore: true,
          hasAfter: false,
          before: rb.value,
          after: undefined,
          redacted: rb.redacted,
        });
      } else if (hasBefore && hasAfter && !deepEqualCanonical(before[key], after[key], depth + 1)) {
        if (
          (isPlainObject(before[key]) && isPlainObject(after[key])) ||
          (Array.isArray(before[key]) && Array.isArray(after[key]))
        ) {
          entries.push(...diffStructuredValues(before[key], after[key], nextPath, depth + 1));
        } else {
          const rb = safeRedact(before[key], nextPath);
          const ra = safeRedact(after[key], nextPath);
          entries.push({
            path: nextPath,
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: rb.value,
            after: ra.value,
            redacted: rb.redacted || ra.redacted,
          });
        }
      }
    }
    return entries;
  }

  if (!deepEqualCanonical(before, after, depth)) {
    const rb = safeRedact(before, basePath);
    const ra = safeRedact(after, basePath);
    entries.push({
      path: basePath || "$",
      kind: "MODIFIED",
      hasBefore: before !== undefined,
      hasAfter: after !== undefined,
      before: rb.value,
      after: ra.value,
      redacted: rb.redacted || ra.redacted,
    });
  }

  return entries;
}

function normalizePosition(value: unknown): { x: number; y: number } | null {
  if (!isPlainObject(value)) return null;
  if (typeof value.x !== "number" || typeof value.y !== "number") return null;
  return { x: value.x, y: value.y };
}

function extractNodeMetadata(node: Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  for (const key of Object.keys(node)) {
    if (
      key === "id" ||
      key === "type" ||
      key === "version" ||
      key === "position" ||
      key === "config" ||
      FORBIDDEN_KEYS.has(key)
    ) {
      continue;
    }
    meta[key] = node[key];
  }
  return meta;
}

function sanitizeNodeSnapshot(node: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!node) return null;
  return redactSensitiveValue(node) as Record<string, unknown>;
}

/**
 * Pure, deterministic, provider-independent diff between two immutable WorkflowVersion snapshots.
 * Never mutates either input snapshot.
 */
export function diffWorkflowVersions(
  fromVer: VersionSnapshotForDiff,
  toVer: VersionSnapshotForDiff,
): WorkflowDiffResponseDto {
  const warnings: string[] = [];

  const fromGraph = isPlainObject(fromVer.graphJson) ? fromVer.graphJson : {};
  const toGraph = isPlainObject(toVer.graphJson) ? toVer.graphJson : {};

  if (!Array.isArray(fromGraph.nodes) || !Array.isArray(toGraph.nodes)) {
    warnings.push("One or both version snapshots contain a malformed nodes array.");
  }
  if (!Array.isArray(fromGraph.edges) || !Array.isArray(toGraph.edges)) {
    warnings.push("One or both version snapshots contain a malformed edges array.");
  }

  const fromNodes = new Map<string, Record<string, unknown>>();
  const toNodes = new Map<string, Record<string, unknown>>();
  for (const n of Array.isArray(fromGraph.nodes) ? fromGraph.nodes : []) {
    if (isPlainObject(n) && typeof n.id === "string") fromNodes.set(n.id, n);
  }
  for (const n of Array.isArray(toGraph.nodes) ? toGraph.nodes : []) {
    if (isPlainObject(n) && typeof n.id === "string") toNodes.set(n.id, n);
  }

  const addedNodes: NodeDiffEntryDto[] = [];
  const removedNodes: NodeDiffEntryDto[] = [];
  const modifiedNodes: NodeDiffEntryDto[] = [];
  let unchangedNodes = 0;

  const allNodeIds = [...new Set([...fromNodes.keys(), ...toNodes.keys()])].sort();
  for (const nodeId of allNodeIds) {
    const before = fromNodes.get(nodeId) ?? null;
    const after = toNodes.get(nodeId) ?? null;

    if (!before && after) {
      addedNodes.push({
        nodeId,
        status: "ADDED",
        typeChanged: false,
        versionChanged: false,
        positionChanged: false,
        configChanged: false,
        metadataChanged: false,
        beforeType: null,
        afterType: typeof after.type === "string" ? after.type : null,
        beforeVersion: null,
        afterVersion: typeof after.version === "number" ? after.version : null,
        beforePosition: null,
        afterPosition: normalizePosition(after.position),
        configChanges: [],
        metadataChanges: [],
        before: null,
        after: sanitizeNodeSnapshot(after),
      });
      continue;
    }

    if (before && !after) {
      removedNodes.push({
        nodeId,
        status: "REMOVED",
        typeChanged: false,
        versionChanged: false,
        positionChanged: false,
        configChanged: false,
        metadataChanged: false,
        beforeType: typeof before.type === "string" ? before.type : null,
        afterType: null,
        beforeVersion: typeof before.version === "number" ? before.version : null,
        afterVersion: null,
        beforePosition: normalizePosition(before.position),
        afterPosition: null,
        configChanges: [],
        metadataChanges: [],
        before: sanitizeNodeSnapshot(before),
        after: null,
      });
      continue;
    }

    if (before && after) {
      const beforeType = typeof before.type === "string" ? before.type : null;
      const afterType = typeof after.type === "string" ? after.type : null;
      const beforeVersion = typeof before.version === "number" ? before.version : null;
      const afterVersion = typeof after.version === "number" ? after.version : null;
      const beforePos = normalizePosition(before.position);
      const afterPos = normalizePosition(after.position);

      const typeChanged = beforeType !== afterType;
      const versionChanged = beforeVersion !== afterVersion;
      const positionChanged = !deepEqualCanonical(beforePos, afterPos);
      const configChanges = diffStructuredValues(before.config ?? {}, after.config ?? {}, "");
      const metadataChanges = diffStructuredValues(
        extractNodeMetadata(before),
        extractNodeMetadata(after),
        "",
      );

      const configChanged = configChanges.length > 0;
      const metadataChanged = metadataChanges.length > 0;

      if (typeChanged || versionChanged || positionChanged || configChanged || metadataChanged) {
        modifiedNodes.push({
          nodeId,
          status: "MODIFIED",
          typeChanged,
          versionChanged,
          positionChanged,
          configChanged,
          metadataChanged,
          beforeType,
          afterType,
          beforeVersion,
          afterVersion,
          beforePosition: beforePos,
          afterPosition: afterPos,
          configChanges,
          metadataChanges,
          before: sanitizeNodeSnapshot(before),
          after: sanitizeNodeSnapshot(after),
        });
      } else {
        unchangedNodes += 1;
      }
    }
  }

  // Edge comparison by stable edge IDs (sorted ascending).
  const fromEdges = new Map<string, Record<string, unknown>>();
  const toEdges = new Map<string, Record<string, unknown>>();
  for (const e of Array.isArray(fromGraph.edges) ? fromGraph.edges : []) {
    if (isPlainObject(e) && typeof e.id === "string") fromEdges.set(e.id, e);
  }
  for (const e of Array.isArray(toGraph.edges) ? toGraph.edges : []) {
    if (isPlainObject(e) && typeof e.id === "string") toEdges.set(e.id, e);
  }

  const addedEdges: EdgeDiffEntryDto[] = [];
  const removedEdges: EdgeDiffEntryDto[] = [];
  const modifiedEdges: EdgeDiffEntryDto[] = [];
  let unchangedEdges = 0;

  const allEdgeIds = [...new Set([...fromEdges.keys(), ...toEdges.keys()])].sort();
  for (const edgeId of allEdgeIds) {
    const before = fromEdges.get(edgeId) ?? null;
    const after = toEdges.get(edgeId) ?? null;

    if (!before && after) {
      addedEdges.push({
        edgeId,
        status: "ADDED",
        changes: [],
        before: null,
        after: sanitizeNodeSnapshot(after),
      });
      continue;
    }

    if (before && !after) {
      removedEdges.push({
        edgeId,
        status: "REMOVED",
        changes: [],
        before: sanitizeNodeSnapshot(before),
        after: null,
      });
      continue;
    }

    if (before && after) {
      const changes = diffStructuredValues(before, after, "").filter((c) => c.path !== "id");
      if (changes.length > 0) {
        modifiedEdges.push({
          edgeId,
          status: "MODIFIED",
          changes,
          before: sanitizeNodeSnapshot(before),
          after: sanitizeNodeSnapshot(after),
        });
      } else {
        unchangedEdges += 1;
      }
    }
  }

  // Version-level metadata comparison (kept strictly distinct from graph changes).
  const metadataChanges: MetadataDiffEntryDto[] = [];
  const metadataFields: Array<{ field: string; before: unknown; after: unknown }> = [
    { field: "snapshotName", before: fromVer.snapshotName, after: toVer.snapshotName },
    { field: "schemaVersion", before: fromVer.schemaVersion, after: toVer.schemaVersion },
    { field: "label", before: fromVer.label, after: toVer.label },
    {
      field: "changeDescription",
      before: fromVer.changeDescription,
      after: toVer.changeDescription,
    },
  ];
  for (const item of metadataFields) {
    if (!Object.is(item.before, item.after)) {
      const hasBefore = item.before !== undefined && item.before !== null;
      const hasAfter = item.after !== undefined && item.after !== null;
      metadataChanges.push({
        field: item.field,
        kind: !hasBefore && hasAfter ? "ADDED" : hasBefore && !hasAfter ? "REMOVED" : "MODIFIED",
        hasBefore: item.before !== undefined,
        hasAfter: item.after !== undefined,
        before: item.before,
        after: item.after,
      });
    }
  }

  return {
    workflowId: fromVer.workflowId,
    from: {
      versionId: fromVer.id,
      versionNumber: fromVer.versionNumber,
      graphHash: fromVer.graphHash,
      createdAt: fromVer.createdAt.toISOString(),
    },
    to: {
      versionId: toVer.id,
      versionNumber: toVer.versionNumber,
      graphHash: toVer.graphHash,
      createdAt: toVer.createdAt.toISOString(),
    },
    summary: {
      addedNodes: addedNodes.length,
      removedNodes: removedNodes.length,
      modifiedNodes: modifiedNodes.length,
      unchangedNodes,
      addedEdges: addedEdges.length,
      removedEdges: removedEdges.length,
      modifiedEdges: modifiedEdges.length,
      unchangedEdges,
      metadataChanges: metadataChanges.length,
    },
    addedNodeIds: addedNodes.map((n) => n.nodeId),
    removedNodeIds: removedNodes.map((n) => n.nodeId),
    modifiedNodeIds: modifiedNodes.map((n) => n.nodeId),
    addedEdgeIds: addedEdges.map((e) => e.edgeId),
    removedEdgeIds: removedEdges.map((e) => e.edgeId),
    modifiedEdgeIds: modifiedEdges.map((e) => e.edgeId),
    nodes: {
      added: addedNodes,
      removed: removedNodes,
      modified: modifiedNodes,
    },
    edges: {
      added: addedEdges,
      removed: removedEdges,
      modified: modifiedEdges,
    },
    metadataChanges,
    warnings,
  };
}
