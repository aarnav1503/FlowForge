import type {
  EdgeDiffItem,
  FieldDiffItem,
  GraphDiffResult,
  NodeDiffItem,
} from "@/features/ai-builder/proposal-diff";
import type {
  EdgeDiffEntryDto,
  FieldDiffEntryDto,
  NodeDiffEntryDto,
  WorkflowDiffResponseDto,
} from "@flowforge/shared";

export interface MappedVersionDiff {
  graphDiff: GraphDiffResult;
  missingUnchangedNodes: number;
  missingUnchangedEdges: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mapFieldEntry(entry: FieldDiffEntryDto): FieldDiffItem {
  return {
    path: entry.path,
    kind: entry.kind,
    hasBefore: entry.hasBefore,
    hasAfter: entry.hasAfter,
    before: entry.before,
    after: entry.after,
    redacted: entry.redacted,
  };
}

function mapNodeEntry(entry: NodeDiffEntryDto): NodeDiffItem {
  return {
    id: entry.nodeId,
    kind: entry.status,
    beforeNode: entry.before,
    afterNode: entry.after,
    configChanges: entry.configChanges.map(mapFieldEntry),
    metaChanges: entry.metadataChanges.map(mapFieldEntry),
    positionChanged: entry.positionChanged,
  };
}

function mapEdgeEntry(entry: EdgeDiffEntryDto): EdgeDiffItem {
  return {
    id: entry.edgeId,
    kind: entry.status,
    beforeEdge: entry.before,
    afterEdge: entry.after,
    fieldChanges: entry.changes.map(mapFieldEntry),
  };
}

/**
 * Adapts the authoritative backend `WorkflowDiffResponseDto` to `GraphDiffResult`
 * so `ProposalDiffCanvas` can render it without duplicating any diff logic.
 *
 * Because `WorkflowDiffResponseDto` intentionally omits unchanged node/edge
 * objects (providing only summary counts), an optional single `baseGraphJson`
 * snapshot may be supplied strictly to provide read-only canvas context for
 * unchanged IDs not already present in the backend's added/removed/modified sets.
 * Backend classifications, field diffs, redaction flags, and summary counts are
 * always preserved verbatim.
 */
export function mapWorkflowDiffToGraphDiff(
  diff: WorkflowDiffResponseDto,
  baseGraphJson?: unknown,
): MappedVersionDiff {
  const nodes: NodeDiffItem[] = [];
  const edges: EdgeDiffItem[] = [];

  const changedNodeIds = new Set<string>();
  for (const entry of [
    ...diff.nodes.added,
    ...diff.nodes.removed,
    ...diff.nodes.modified,
  ]) {
    changedNodeIds.add(entry.nodeId);
    nodes.push(mapNodeEntry(entry));
  }

  const changedEdgeIds = new Set<string>();
  for (const entry of [
    ...diff.edges.added,
    ...diff.edges.removed,
    ...diff.edges.modified,
  ]) {
    changedEdgeIds.add(entry.edgeId);
    edges.push(mapEdgeEntry(entry));
  }

  let suppliedUnchangedNodes = 0;
  let suppliedUnchangedEdges = 0;

  if (isPlainObject(baseGraphJson)) {
    if (Array.isArray(baseGraphJson.nodes)) {
      for (const rawNode of baseGraphJson.nodes) {
        if (!isPlainObject(rawNode) || typeof rawNode.id !== "string") continue;
        if (changedNodeIds.has(rawNode.id)) continue;
        changedNodeIds.add(rawNode.id);
        suppliedUnchangedNodes += 1;
        nodes.push({
          id: rawNode.id,
          kind: "UNCHANGED",
          beforeNode: rawNode,
          afterNode: rawNode,
          configChanges: [],
          metaChanges: [],
          positionChanged: false,
        });
      }
    }

    if (Array.isArray(baseGraphJson.edges)) {
      for (const rawEdge of baseGraphJson.edges) {
        if (!isPlainObject(rawEdge) || typeof rawEdge.id !== "string") continue;
        if (changedEdgeIds.has(rawEdge.id)) continue;
        changedEdgeIds.add(rawEdge.id);
        suppliedUnchangedEdges += 1;
        edges.push({
          id: rawEdge.id,
          kind: "UNCHANGED",
          beforeEdge: rawEdge,
          afterEdge: rawEdge,
          fieldChanges: [],
        });
      }
    }
  }

  nodes.sort((a, b) => a.id.localeCompare(b.id));
  edges.sort((a, b) => a.id.localeCompare(b.id));

  const {
    addedNodes,
    modifiedNodes,
    removedNodes,
    unchangedNodes,
    addedEdges,
    modifiedEdges,
    removedEdges,
    unchangedEdges,
  } = diff.summary;

  return {
    graphDiff: {
      hasStableIdentity: diff.warnings.length === 0,
      identityWarnings: diff.warnings,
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
        totalChanges:
          addedNodes +
          modifiedNodes +
          removedNodes +
          addedEdges +
          modifiedEdges +
          removedEdges,
      },
    },
    missingUnchangedNodes: Math.max(0, unchangedNodes - suppliedUnchangedNodes),
    missingUnchangedEdges: Math.max(0, unchangedEdges - suppliedUnchangedEdges),
  };
}
