import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  NodeRetryPolicy,
  WorkflowDefinitionV1,
  WorkflowEdge,
  WorkflowNode,
} from "@flowforge/workflow-schema";
import { ApiError } from "@/lib/api-client";
import { saveWorkflowDraft } from "./editor-api";
import {
  createNodeFromManifest,
  generateEdgeId,
  validateEditorGraph,
  validateProposedConnection,
  type EditorValidationSummary,
} from "./graph-utils";

export type EditorSaveState = "saved" | "unsaved" | "saving" | "error" | "conflict";

const MAX_HISTORY_ENTRIES = 50;
const AUTOSAVE_DEBOUNCE_MS = 1200;

interface HistoryState {
  past: WorkflowDefinitionV1[];
  present: WorkflowDefinitionV1;
  future: WorkflowDefinitionV1[];
}

export interface UseEditorStateOptions {
  workflowId: string;
  initialGraph: WorkflowDefinitionV1;
  initialRevision: number;
  workspaceId?: string;
}

export interface UseEditorStateResult {
  graph: WorkflowDefinitionV1;
  revision: number;
  saveState: EditorSaveState;
  saveError: string | null;
  lastSavedAt: string | null;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedNode: WorkflowNode | null;
  connectionError: string | null;
  validation: EditorValidationSummary;
  selectNode: (nodeId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  clearSelection: () => void;
  clearConnectionError: () => void;
  addNode: (type: string, version: number, position: { x: number; y: number }) => WorkflowNode;
  moveNodes: (updates: Array<{ id: string; position: { x: number; y: number } }>, recordHistory?: boolean) => void;
  updateNodeMeta: (nodeId: string, patch: { label?: string; description?: string; disabled?: boolean }) => void;
  updateNodeConfig: (nodeId: string, config: Record<string, unknown>) => void;
  updateNodeExecutionPolicy: (
    nodeId: string,
    patch: { retryPolicy?: NodeRetryPolicy | undefined; timeoutMs?: number | undefined },
  ) => void;
  deleteNode: (nodeId: string) => void;
  deleteEdge: (edgeId: string) => void;
  deleteSelected: () => void;
  connectNodes: (params: {
    source: string | null | undefined;
    sourceHandle: string | null | undefined;
    target: string | null | undefined;
    targetHandle: string | null | undefined;
  }) => boolean;
  undo: () => void;
  redo: () => void;
  saveNow: () => Promise<boolean>;
  replaceGraphFromServer: (graph: WorkflowDefinitionV1, revision: number) => void;
}

export function useEditorState({
  workflowId,
  initialGraph,
  initialRevision,
  workspaceId,
}: UseEditorStateOptions): UseEditorStateResult {
  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: initialGraph,
    future: [],
  }));
  const [revision, setRevision] = useState(initialRevision);
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify(initialGraph));
  const [saveState, setSaveState] = useState<EditorSaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const graphRef = useRef(history.present);
  graphRef.current = history.present;
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const savedSnapshotRef = useRef(savedSnapshot);
  savedSnapshotRef.current = savedSnapshot;
  const savedGraphRef = useRef<WorkflowDefinitionV1>(initialGraph);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;

  const isDirty = useMemo(() => {
    // O(1) short-circuit when graph reference matches last saved/loaded snapshot.
    if (history.present === savedGraphRef.current) {
      return false;
    }
    return JSON.stringify(history.present) !== savedSnapshot;
  }, [history.present, savedSnapshot]);

  const validation = useMemo(() => validateEditorGraph(history.present), [history.present]);

  const commitGraph = useCallback(
    (updater: (current: WorkflowDefinitionV1) => WorkflowDefinitionV1, recordHistory = true) => {
      setHistory((prev) => {
        const nextPresent = updater(prev.present);
        if (nextPresent === prev.present) {
          return prev;
        }
        const nextPast = recordHistory
          ? [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present]
          : prev.past;
        return {
          past: nextPast,
          present: nextPresent,
          future: recordHistory ? [] : prev.future,
        };
      });
      setSaveState((current) => (current === "conflict" ? "conflict" : "unsaved"));
      setSaveError((current) => (saveStateRef.current === "conflict" ? current : null));
    },
    [],
  );

  const executeSave = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return false;
    }

    const graphToSave = graphRef.current;
    const serialized = JSON.stringify(graphToSave);
    if (serialized === savedSnapshotRef.current) {
      setSaveState("saved");
      setSaveError(null);
      return true;
    }

    savingRef.current = true;
    pendingSaveRef.current = false;
    setSaveState("saving");
    setSaveError(null);

    try {
      const updated = await saveWorkflowDraft(workflowId, graphToSave, revisionRef.current, {
        workspaceId,
      });
      setRevision(updated.draftRevision);
      revisionRef.current = updated.draftRevision;
      setSavedSnapshot(serialized);
      savedSnapshotRef.current = serialized;
      savedGraphRef.current = graphToSave;
      setLastSavedAt(updated.updatedAt);

      const currentSerialized = JSON.stringify(graphRef.current);
      if (currentSerialized === serialized) {
        setSaveState("saved");
      } else {
        setSaveState("unsaved");
      }
      setSaveError(null);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setSaveState("conflict");
        setSaveError(
          "This workflow was modified in another session. Reload the latest version before saving.",
        );
      } else if (error instanceof ApiError && error.status === 401) {
        setSaveState("error");
        setSaveError("Authentication expired. Sign in again to save your changes.");
      } else if (error instanceof ApiError && error.status === 403) {
        setSaveState("error");
        setSaveError("You do not have permission to edit this workflow (requires EDITOR role).");
      } else if (error instanceof ApiError) {
        setSaveState("error");
        setSaveError(error.message);
      } else {
        setSaveState("error");
        setSaveError("Failed to save workflow changes. Local edits are preserved.");
      }
      return false;
    } finally {
      savingRef.current = false;
      if (pendingSaveRef.current && saveStateRef.current !== "conflict") {
        pendingSaveRef.current = false;
        void executeSave();
      }
    }
  }, [workflowId, workspaceId]);

  // Debounced autosave when graph is dirty (skipped while in conflict or error until retried).
  useEffect(() => {
    if (!isDirty || saveState !== "unsaved") {
      return;
    }
    const timer = window.setTimeout(() => {
      void executeSave();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [executeSave, history.present, isDirty, saveState]);

  // Protect against accidental tab close / reload when unsaved changes exist.
  useEffect(() => {
    if (!isDirty) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const selectNode = useCallback((nodeId: string | null) => {
    setSelectedNodeId(nodeId);
    if (nodeId !== null) setSelectedEdgeId(null);
  }, []);

  const selectEdge = useCallback((edgeId: string | null) => {
    setSelectedEdgeId(edgeId);
    if (edgeId !== null) setSelectedNodeId(null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  const clearConnectionError = useCallback(() => {
    setConnectionError(null);
  }, []);

  const addNode = useCallback(
    (type: string, version: number, position: { x: number; y: number }): WorkflowNode => {
      const existingIds = new Set(graphRef.current.nodes.map((node) => node.id));
      const newNode = createNodeFromManifest(type, version, position, existingIds);
      commitGraph((current) => ({
        ...current,
        nodes: [...current.nodes, newNode],
      }));
      setSelectedNodeId(newNode.id);
      setSelectedEdgeId(null);
      setConnectionError(null);
      return newNode;
    },
    [commitGraph],
  );

  const moveNodes = useCallback(
    (updates: Array<{ id: string; position: { x: number; y: number } }>, recordHistory = true) => {
      if (updates.length === 0) return;
      const updateMap = new Map(updates.map((u) => [u.id, u.position]));
      commitGraph((current) => {
        let changed = false;
        const nextNodes = current.nodes.map((node) => {
          const nextPos = updateMap.get(node.id);
          if (!nextPos) return node;
          const rx = Math.round(nextPos.x);
          const ry = Math.round(nextPos.y);
          if (node.position.x === rx && node.position.y === ry) return node;
          changed = true;
          return { ...node, position: { x: rx, y: ry } };
        });
        return changed ? { ...current, nodes: nextNodes } : current;
      }, recordHistory);
    },
    [commitGraph],
  );

  const updateNodeMeta = useCallback(
    (nodeId: string, patch: { label?: string; description?: string; disabled?: boolean }) => {
      commitGraph((current) => ({
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const next: WorkflowNode = { ...node };
          if (patch.label !== undefined) {
            if (patch.label.trim().length > 0) next.label = patch.label.slice(0, 80);
            else delete next.label;
          }
          if (patch.description !== undefined) {
            if (patch.description.length > 0) next.description = patch.description.slice(0, 500);
            else delete next.description;
          }
          if (patch.disabled !== undefined) {
            next.disabled = patch.disabled;
          }
          return next;
        }),
      }));
    },
    [commitGraph],
  );

  const updateNodeConfig = useCallback(
    (nodeId: string, config: Record<string, unknown>) => {
      commitGraph((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === nodeId ? { ...node, config } : node,
        ),
      }));
    },
    [commitGraph],
  );

  const updateNodeExecutionPolicy = useCallback(
    (
      nodeId: string,
      patch: { retryPolicy?: NodeRetryPolicy | undefined; timeoutMs?: number | undefined },
    ) => {
      commitGraph((current) => ({
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const next: WorkflowNode = { ...node };
          if ("retryPolicy" in patch) {
            if (patch.retryPolicy !== undefined) next.retryPolicy = patch.retryPolicy;
            else delete next.retryPolicy;
          }
          if ("timeoutMs" in patch) {
            if (patch.timeoutMs !== undefined && Number.isFinite(patch.timeoutMs)) {
              next.timeoutMs = patch.timeoutMs;
            } else {
              delete next.timeoutMs;
            }
          }
          return next;
        }),
      }));
    },
    [commitGraph],
  );

  const deleteNode = useCallback(
    (nodeId: string) => {
      commitGraph((current) => ({
        ...current,
        nodes: current.nodes.filter((node) => node.id !== nodeId),
        edges: current.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
      }));
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [commitGraph],
  );

  const deleteEdge = useCallback(
    (edgeId: string) => {
      commitGraph((current) => ({
        ...current,
        edges: current.edges.filter((edge) => edge.id !== edgeId),
      }));
      setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
    },
    [commitGraph],
  );

  const deleteSelected = useCallback(() => {
    if (selectedNodeId) {
      deleteNode(selectedNodeId);
    } else if (selectedEdgeId) {
      deleteEdge(selectedEdgeId);
    }
  }, [deleteEdge, deleteNode, selectedEdgeId, selectedNodeId]);

  const connectNodes = useCallback(
    (params: {
      source: string | null | undefined;
      sourceHandle: string | null | undefined;
      target: string | null | undefined;
      targetHandle: string | null | undefined;
    }): boolean => {
      const check = validateProposedConnection(graphRef.current, params);
      if (!check.valid) {
        setConnectionError(check.reason ?? "Invalid connection.");
        return false;
      }

      const source = params.source!;
      const target = params.target!;
      const sourceHandle = params.sourceHandle!;
      const targetHandle = params.targetHandle!;

      const existingEdgeIds = new Set(graphRef.current.edges.map((e) => e.id));
      const newEdge: WorkflowEdge = {
        id: generateEdgeId(source, target, existingEdgeIds),
        source,
        sourceHandle,
        target,
        targetHandle,
      };

      commitGraph((current) => ({
        ...current,
        edges: [...current.edges, newEdge],
      }));
      setConnectionError(null);
      return true;
    },
    [commitGraph],
  );

  const undo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1]!;
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future.slice(0, MAX_HISTORY_ENTRIES - 1)],
      };
    });
    setSaveState((current) => (current === "conflict" ? "conflict" : "unsaved"));
  }, []);

  const redo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0]!;
      return {
        past: [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
    setSaveState((current) => (current === "conflict" ? "conflict" : "unsaved"));
  }, []);

  const replaceGraphFromServer = useCallback((nextGraph: WorkflowDefinitionV1, nextRevision: number) => {
    const serialized = JSON.stringify(nextGraph);
    setHistory({ past: [], present: nextGraph, future: [] });
    setRevision(nextRevision);
    revisionRef.current = nextRevision;
    setSavedSnapshot(serialized);
    savedSnapshotRef.current = serialized;
    savedGraphRef.current = nextGraph;
    setSaveState("saved");
    setSaveError(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setConnectionError(null);
  }, []);

  const selectedNode = useMemo(
    () => history.present.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [history.present.nodes, selectedNodeId],
  );

  return {
    graph: history.present,
    revision,
    saveState,
    saveError,
    lastSavedAt,
    isDirty,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    selectedNodeId,
    selectedEdgeId,
    selectedNode,
    connectionError,
    validation,
    selectNode,
    selectEdge,
    clearSelection,
    clearConnectionError,
    addNode,
    moveNodes,
    updateNodeMeta,
    updateNodeConfig,
    updateNodeExecutionPolicy,
    deleteNode,
    deleteEdge,
    deleteSelected,
    connectNodes,
    undo,
    redo,
    saveNow: executeSave,
    replaceGraphFromServer,
  };
}
