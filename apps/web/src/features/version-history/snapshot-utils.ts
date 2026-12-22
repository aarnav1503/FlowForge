import { hasUnsafeObjectKeys } from "@flowforge/shared";
import { getNodeManifest } from "@/features/editor/node-catalog";

export interface SnapshotGraphInspection {
  valid: boolean;
  error: string | null;
  warnings: string[];
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  unknownNodeIds: string[];
  nodeCount: number;
  edgeCount: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Safely validates and extracts nodes/edges from an immutable `graphJson` snapshot.
 * Preserves unknown node types visibly rather than dropping them.
 * Rejects prototype-pollution keys and reports malformed structures explicitly.
 */
export function inspectSnapshotGraph(graphJson: unknown): SnapshotGraphInspection {
  if (!isPlainObject(graphJson)) {
    return {
      valid: false,
      error: "Snapshot graphJson is missing or not a valid JSON object.",
      warnings: [],
      nodes: [],
      edges: [],
      unknownNodeIds: [],
      nodeCount: 0,
      edgeCount: 0,
    };
  }

  if (hasUnsafeObjectKeys(graphJson)) {
    return {
      valid: false,
      error: "Snapshot graphJson contains forbidden prototype keys and cannot be rendered safely.",
      warnings: [],
      nodes: [],
      edges: [],
      unknownNodeIds: [],
      nodeCount: 0,
      edgeCount: 0,
    };
  }

  if (!Array.isArray(graphJson.nodes) || !Array.isArray(graphJson.edges)) {
    return {
      valid: false,
      error: "Snapshot graphJson must contain valid 'nodes' and 'edges' arrays.",
      warnings: [],
      nodes: [],
      edges: [],
      unknownNodeIds: [],
      nodeCount: 0,
      edgeCount: 0,
    };
  }

  const warnings: string[] = [];
  const nodes: Array<Record<string, unknown>> = [];
  const edges: Array<Record<string, unknown>> = [];
  const unknownNodeIds: string[] = [];

  graphJson.nodes.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      warnings.push(`Node entry at index ${index} is malformed and was skipped.`);
      return;
    }
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `unknown_${index}`;
    const type = typeof entry.type === "string" && entry.type.trim() ? entry.type.trim() : "unknown";
    const version = typeof entry.version === "number" ? entry.version : 1;
    if (!getNodeManifest(type, version)) {
      unknownNodeIds.push(id);
    }
    nodes.push(entry);
  });

  graphJson.edges.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      warnings.push(`Edge entry at index ${index} is malformed and was skipped.`);
      return;
    }
    if (typeof entry.source !== "string" || typeof entry.target !== "string") {
      warnings.push(`Edge entry at index ${index} is missing valid source or target references.`);
      return;
    }
    edges.push(entry);
  });

  return {
    valid: true,
    error: null,
    warnings,
    nodes,
    edges,
    unknownNodeIds,
    nodeCount: nodes.length,
    edgeCount: edges.length,
  };
}

export function formatVersionSource(source: string): string {
  switch (source) {
    case "MANUAL_SAVE":
      return "Manual snapshot";
    case "AUTO_SNAPSHOT_ON_EXECUTE":
      return "Auto snapshot (on execute)";
    case "RESTORED":
      return "Restored version";
    default:
      return source;
  }
}
