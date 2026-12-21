import type { Prisma, PrismaClient } from "@prisma/client";
import {
  capPersistedOutput,
  isTerminalExecutionStatus,
  isTerminalNodeStatus,
  redactSensitiveValue,
  sanitizeLogMessage,
  WORKFLOW_LIMITS,
  type ExecutionJobPayload,
  type ExecutionResumeJobPayload,
  type ExecutionStatus,
  type NodeExecutionStatus,
} from "@flowforge/shared";
import {
  createCoreRuntimeRegistry,
  NodeExecutionError,
  type NodeExecutionContext,
  type NodeRuntimeRegistry,
} from "@flowforge/node-sdk/runtime";
import {
  validateWorkflowGraph,
  type WorkflowDefinitionV1,
  type WorkflowEdge,
  type WorkflowNode,
} from "@flowforge/workflow-schema";

import type { ExecutionEventPublisher } from "./event-publisher.js";

export interface ExecutionEngineOptions {
  prisma: PrismaClient;
  workerId: string;
  maxNodeConcurrency?: number;
  runtimeRegistry?: NodeRuntimeRegistry;
  isCancelFlagSet?: (executionId: string) => Promise<boolean>;
  scheduleResume: (payload: ExecutionResumeJobPayload, delayMs: number) => Promise<string | void>;
  eventPublisher?: ExecutionEventPublisher;
}

type EdgeState = "PENDING" | "ACTIVE" | "INACTIVE";

interface TrackedNodeState {
  status: NodeExecutionStatus;
  output?: unknown;
  activeHandles: string[];
  attempt: number;
}

export interface ExecutionEngineResult {
  executionId: string;
  status: ExecutionStatus;
  errorCode?: string | null;
}

const MAX_INLINE_RETRY_BACKOFF_MS = 2_000;

export class DagExecutionEngine {
  private readonly prisma: PrismaClient;
  private readonly workerId: string;
  private readonly maxNodeConcurrency: number;
  private readonly runtimeRegistry: NodeRuntimeRegistry;
  private readonly isCancelFlagSet?: (executionId: string) => Promise<boolean>;
  private readonly scheduleResume: ExecutionEngineOptions["scheduleResume"];
  private readonly eventPublisher?: ExecutionEventPublisher;

  constructor(options: ExecutionEngineOptions) {
    this.prisma = options.prisma;
    this.workerId = options.workerId;
    this.maxNodeConcurrency = Math.max(1, Math.min(options.maxNodeConcurrency ?? 4, 16));
    this.runtimeRegistry = options.runtimeRegistry ?? createCoreRuntimeRegistry();
    this.isCancelFlagSet = options.isCancelFlagSet;
    this.scheduleResume = options.scheduleResume;
    this.eventPublisher = options.eventPublisher;
  }

  private async emitEvent(
    ctx: {
      executionId: string;
      workspaceId: string;
      workflowId: string;
      workflowVersionId: string;
    },
    eventType:
      | "EXECUTION_STARTED"
      | "EXECUTION_WAITING"
      | "EXECUTION_RESUMED"
      | "EXECUTION_PROGRESS"
      | "EXECUTION_COMPLETED"
      | "EXECUTION_FAILED"
      | "EXECUTION_CANCELLED"
      | "NODE_STARTED"
      | "NODE_WAITING"
      | "NODE_RETRY_SCHEDULED"
      | "NODE_COMPLETED"
      | "NODE_FAILED"
      | "NODE_SKIPPED"
      | "NODE_CANCELLED",
    options: {
      nodeId?: string;
      nodeExecutionId?: string;
      dedupKey?: string;
      payload?: Record<string, unknown>;
    } = {},
  ): Promise<void> {
    if (!this.eventPublisher) return;
    await this.eventPublisher.publish({
      executionId: ctx.executionId,
      workspaceId: ctx.workspaceId,
      workflowId: ctx.workflowId,
      workflowVersionId: ctx.workflowVersionId,
      nodeExecutionId: options.nodeExecutionId ?? null,
      nodeId: options.nodeId ?? null,
      eventType,
      dedupKey: options.dedupKey ?? null,
      payload: options.payload,
    });
  }

  private async appendLog(
    executionId: string,
    level: "DEBUG" | "INFO" | "WARN" | "ERROR",
    eventType: string,
    message: string,
    options: { nodeId?: string; nodeExecutionId?: string; meta?: Record<string, unknown> } = {},
  ): Promise<void> {
    const safeMessage = sanitizeLogMessage(message, 4096);
    const safeMeta = options.meta
      ? (redactSensitiveValue(options.meta) as Prisma.InputJsonValue)
      : undefined;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workflowExecution.update({
        where: { id: executionId },
        data: { lastSequence: { increment: 1 } },
        select: { lastSequence: true },
      });

      await tx.executionLog.create({
        data: {
          executionId,
          nodeExecutionId: options.nodeExecutionId ?? null,
          nodeId: options.nodeId ?? null,
          sequence: updated.lastSequence,
          level,
          eventType,
          message: safeMessage,
          meta: safeMeta,
        },
      });
    });
  }

  private async isCancelled(executionId: string): Promise<boolean> {
    if (this.isCancelFlagSet) {
      try {
        if (await this.isCancelFlagSet(executionId)) return true;
      } catch {
        // Fall through to authoritative PostgreSQL check.
      }
    }
    const row = await this.prisma.workflowExecution.findUnique({
      where: { id: executionId },
      select: { cancelRequestedAt: true, status: true },
    });
    if (!row) return true;
    return row.cancelRequestedAt !== null || row.status === "CANCELLED";
  }

  private async transitionExecutionTerminal(
    executionId: string,
    target: "COMPLETED" | "FAILED" | "CANCELLED",
    startedAt: Date,
    error?: { code: string; message: string },
  ): Promise<boolean> {
    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    const result = await this.prisma.workflowExecution.updateMany({
      where: {
        id: executionId,
        status: { in: ["QUEUED", "RUNNING", "WAITING"] },
      },
      data: {
        status: target,
        finishedAt,
        durationMs,
        resumeAt: null,
        ...(error ? { errorCode: error.code, errorMessage: sanitizeLogMessage(error.message, 2000) } : {}),
      },
    });
    return result.count === 1;
  }

  async execute(
    payload: ExecutionJobPayload,
    resume?: { resumeNodeId: string; resumeAttempt: number },
  ): Promise<ExecutionEngineResult> {
    const execution = await this.prisma.workflowExecution.findUnique({
      where: { id: payload.executionId },
      include: {
        workflowVersion: {
          select: {
            id: true,
            graphJson: true,
            schemaVersion: true,
          },
        },
      },
    });

    if (!execution) {
      return { executionId: payload.executionId, status: "FAILED", errorCode: "EXECUTION_NOT_FOUND" };
    }

    // Idempotent duplicate delivery guard: never re-run terminal executions.
    if (isTerminalExecutionStatus(execution.status)) {
      return {
        executionId: execution.id,
        status: execution.status,
        errorCode: execution.errorCode,
      };
    }

    const execCtx = {
      executionId: execution.id,
      workspaceId: execution.workspaceId,
      workflowId: execution.workflowId,
      workflowVersionId: execution.workflowVersionId,
    };

    const startedAt = execution.startedAt ?? new Date();

    if (execution.cancelRequestedAt !== null) {
      const transitioned = await this.transitionExecutionTerminal(execution.id, "CANCELLED", startedAt);
      if (transitioned) {
        await this.appendLog(execution.id, "INFO", "EXECUTION_CANCELLED", "Execution cancelled before starting.");
        await this.emitEvent(execCtx, "EXECUTION_CANCELLED", {
          dedupKey: "exec:cancelled",
          payload: { reason: "cancelled_before_start" },
        });
      }
      return { executionId: execution.id, status: "CANCELLED" };
    }

    if (resume) {
      const resumed = await this.prisma.workflowExecution.updateMany({
        where: { id: execution.id, status: "WAITING" },
        data: { status: "RUNNING", resumeAt: null, workerId: this.workerId },
      });
      if (resumed.count !== 1) {
        // Duplicate resume job or already cancelled/completed.
        const current = await this.prisma.workflowExecution.findUnique({
          where: { id: execution.id },
          select: { status: true, errorCode: true },
        });
        return {
          executionId: execution.id,
          status: current?.status ?? execution.status,
          errorCode: current?.errorCode,
        };
      }

      await this.emitEvent(execCtx, "EXECUTION_RESUMED", {
        nodeId: resume.resumeNodeId,
        payload: { workerId: this.workerId, resumeAttempt: resume.resumeAttempt },
      });

      // Mark waiting delay node COMPLETED cleanly.
      const existingDelay = await this.prisma.nodeExecution.findUnique({
        where: {
          executionId_nodeId_attempt: {
            executionId: execution.id,
            nodeId: resume.resumeNodeId,
            attempt: resume.resumeAttempt,
          },
        },
      });
      if (existingDelay && existingDelay.status === "WAITING") {
        const now = new Date();
        const prevOutput =
          existingDelay.output && typeof existingDelay.output === "object"
            ? (existingDelay.output as Record<string, unknown>)
            : {};
        await this.prisma.nodeExecution.updateMany({
          where: { id: existingDelay.id, status: "WAITING" },
          data: {
            status: "COMPLETED",
            finishedAt: now,
            durationMs: existingDelay.startedAt
              ? Math.max(0, now.getTime() - existingDelay.startedAt.getTime())
              : 0,
            activeHandles: ["output"],
            output: { ...prevOutput, resumedAt: now.toISOString() },
          },
        });
        await this.appendLog(
          execution.id,
          "INFO",
          "DELAY_RESUMED",
          `Delay node "${resume.resumeNodeId}" resumed execution.`,
          { nodeId: resume.resumeNodeId, nodeExecutionId: existingDelay.id },
        );
        await this.emitEvent(execCtx, "NODE_COMPLETED", {
          nodeId: resume.resumeNodeId,
          nodeExecutionId: existingDelay.id,
          dedupKey: `node:${resume.resumeNodeId}:${resume.resumeAttempt}:completed`,
          payload: { activeHandles: ["output"], resumed: true },
        });
      }
    } else if (execution.status === "QUEUED") {
      const claimed = await this.prisma.workflowExecution.updateMany({
        where: { id: execution.id, status: "QUEUED" },
        data: { status: "RUNNING", startedAt, workerId: this.workerId },
      });
      if (claimed.count !== 1) {
        // Another worker already claimed this job.
        const current = await this.prisma.workflowExecution.findUnique({
          where: { id: execution.id },
          select: { status: true, errorCode: true },
        });
        return {
          executionId: execution.id,
          status: current?.status ?? execution.status,
          errorCode: current?.errorCode,
        };
      }
      await this.appendLog(execution.id, "INFO", "EXECUTION_STARTED", "Execution started on worker.", {
        meta: { workerId: this.workerId, workflowVersionId: execution.workflowVersionId },
      });
      await this.emitEvent(execCtx, "EXECUTION_STARTED", {
        dedupKey: "exec:started",
        payload: { workerId: this.workerId, triggerType: execution.triggerType },
      });
    } else if (execution.status === "WAITING") {
      // Duplicate initial execution job delivered while already waiting for a delay.
      return { executionId: execution.id, status: "WAITING" };
    } else if (execution.status === "RUNNING") {
      // Worker crash/interruption recovery: mark stale RUNNING nodes safely.
      await this.prisma.workflowExecution.update({
        where: { id: execution.id },
        data: { workerId: this.workerId },
      });
      await this.appendLog(
        execution.id,
        "WARN",
        "EXECUTION_RECOVERING",
        "Recovering interrupted execution from persisted node states.",
        { meta: { workerId: this.workerId } },
      );
    }

    const graphRaw = execution.workflowVersion.graphJson;
    const validation = validateWorkflowGraph(graphRaw, {
      mode: "execute",
      knownNodes: this.runtimeRegistry.getManifestRegistry().toKnownNodePortSpecs(),
    });

    if (!validation.valid) {
      const errMsg = validation.errors.map((e) => e.message).join("; ");
      await this.transitionExecutionTerminal(execution.id, "FAILED", startedAt, {
        code: "WORKFLOW_VALIDATION_FAILED",
        message: errMsg,
      });
      await this.appendLog(execution.id, "ERROR", "EXECUTION_FAILED", `Graph validation failed: ${errMsg}`);
      await this.emitEvent(execCtx, "EXECUTION_FAILED", {
        dedupKey: "exec:failed",
        payload: {
          errorCode: "WORKFLOW_VALIDATION_FAILED",
          errorMessage: sanitizeLogMessage(errMsg, 500),
          durationMs: Math.max(0, Date.now() - startedAt.getTime()),
        },
      });
      return {
        executionId: execution.id,
        status: "FAILED",
        errorCode: "WORKFLOW_VALIDATION_FAILED",
      };
    }

    const graph = graphRaw as unknown as WorkflowDefinitionV1;
    const nodeMap = new Map<string, WorkflowNode>(graph.nodes.map((n) => [n.id, n]));
    const incomingEdges = new Map<string, WorkflowEdge[]>();
    const outgoingEdges = new Map<string, WorkflowEdge[]>();
    const edgeStates = new Map<string, EdgeState>();

    for (const node of graph.nodes) {
      incomingEdges.set(node.id, []);
      outgoingEdges.set(node.id, []);
    }
    for (const edge of graph.edges) {
      incomingEdges.get(edge.target)?.push(edge);
      outgoingEdges.get(edge.source)?.push(edge);
      edgeStates.set(edge.id, "PENDING");
    }

    const manifestRegistry = this.runtimeRegistry.getManifestRegistry();
    const triggerNodes = graph.nodes.filter(
      (n) => manifestRegistry.get(n.type, n.version)?.isTrigger,
    );
    const reachable = new Set<string>();
    const bfsQueue = triggerNodes.map((n) => n.id);
    for (const id of bfsQueue) reachable.add(id);
    while (bfsQueue.length > 0) {
      const currentId = bfsQueue.shift()!;
      for (const edge of outgoingEdges.get(currentId) ?? []) {
        if (!reachable.has(edge.target)) {
          reachable.add(edge.target);
          bfsQueue.push(edge.target);
        }
      }
    }

    // Hydrate node states from persisted NodeExecution rows (supports recovery & delay resume).
    const existingNodeRows = await this.prisma.nodeExecution.findMany({
      where: { executionId: execution.id },
      orderBy: [{ attempt: "asc" }],
    });

    const nodeStates = new Map<string, TrackedNodeState>();
    for (const node of graph.nodes) {
      nodeStates.set(node.id, { status: "PENDING", activeHandles: [], attempt: 0 });
    }

    let fatalError: { code: string; message: string } | undefined;

    for (const row of existingNodeRows) {
      const prev = nodeStates.get(row.nodeId);
      if (!prev) continue;

      if (row.status === "RUNNING") {
        // Interrupted mid-flight: fail non-idempotent/unknown interrupted nodes safely (do not blind-retry).
        const now = new Date();
        await this.prisma.nodeExecution.updateMany({
          where: { id: row.id, status: "RUNNING" },
          data: {
            status: "FAILED",
            errorCode: "WORKER_INTERRUPTED",
            errorMessage: "Worker stopped unexpectedly while this node was running.",
            finishedAt: now,
            durationMs: row.startedAt ? Math.max(0, now.getTime() - row.startedAt.getTime()) : 0,
          },
        });
        await this.appendLog(
          execution.id,
          "ERROR",
          "NODE_FAILED",
          `Node "${row.nodeId}" failed due to worker interruption.`,
          { nodeId: row.nodeId, nodeExecutionId: row.id, meta: { errorCode: "WORKER_INTERRUPTED" } },
        );
        await this.emitEvent(execCtx, "NODE_FAILED", {
          nodeId: row.nodeId,
          nodeExecutionId: row.id,
          dedupKey: `node:${row.nodeId}:${row.attempt}:interrupted`,
          payload: {
            nodeType: row.nodeType,
            attempt: row.attempt,
            errorCode: "WORKER_INTERRUPTED",
            errorMessage: "Worker stopped unexpectedly while this node was running.",
          },
        });
        nodeStates.set(row.nodeId, {
          status: "FAILED",
          output: row.output,
          activeHandles: [],
          attempt: row.attempt,
        });
        fatalError ??= {
          code: "WORKER_INTERRUPTED",
          message: `Node "${row.nodeId}" was interrupted by a worker restart.`,
        };
      } else {
        nodeStates.set(row.nodeId, {
          status: row.status,
          output: row.output,
          activeHandles: row.activeHandles,
          attempt: row.attempt,
        });
      }
    }

    // Reconstruct edge activation states for already-resolved nodes.
    const markOutgoingEdges = (nodeId: string, activeHandles: string[] | null) => {
      for (const edge of outgoingEdges.get(nodeId) ?? []) {
        if (activeHandles === null) {
          edgeStates.set(edge.id, "INACTIVE");
        } else {
          edgeStates.set(
            edge.id,
            activeHandles.includes(edge.sourceHandle) ? "ACTIVE" : "INACTIVE",
          );
        }
      }
    };

    for (const node of graph.nodes) {
      const state = nodeStates.get(node.id)!;
      if (state.status === "COMPLETED") {
        markOutgoingEdges(node.id, state.activeHandles);
      } else if (state.status === "SKIPPED" || state.status === "FAILED" || state.status === "CANCELLED") {
        markOutgoingEdges(node.id, null);
      } else if (!reachable.has(node.id)) {
        await this.persistSkippedNode(execution.id, node, "UNREACHABLE");
        nodeStates.set(node.id, { status: "SKIPPED", activeHandles: [], attempt: 1 });
        markOutgoingEdges(node.id, null);
      }
    }

    let enteredWaiting = false;
    let cancelled = false;
    let stepsExecuted = 0;

    while (stepsExecuted < WORKFLOW_LIMITS.maxExecutionSteps) {
      if (await this.isCancelled(execution.id)) {
        cancelled = true;
        break;
      }

      // Pass A: deterministically skip nodes whose incoming edges are all resolved.
      let propagatedSkip = true;
      while (propagatedSkip) {
        propagatedSkip = false;
        for (const node of graph.nodes) {
          const state = nodeStates.get(node.id)!;
          if (state.status !== "PENDING") continue;

          const incoming = incomingEdges.get(node.id) ?? [];
          if (incoming.length === 0) continue; // Trigger node

          const allResolved = incoming.every((e) => edgeStates.get(e.id) !== "PENDING");
          if (!allResolved) continue;

          const hasFailedSource = incoming.some(
            (e) => nodeStates.get(e.source)?.status === "FAILED",
          );
          const hasActiveEdge = incoming.some((e) => edgeStates.get(e.id) === "ACTIVE");
          const hasInactiveEdge = incoming.some((e) => edgeStates.get(e.id) === "INACTIVE");

          let skipReason: string | null = null;
          if (hasFailedSource && !hasActiveEdge) {
            skipReason = "UPSTREAM_FAILED";
          } else if (!hasActiveEdge) {
            skipReason = "BRANCH_NOT_TAKEN";
          } else if (node.disabled) {
            skipReason = "DISABLED";
          } else if (node.type === "merge") {
            const joinPolicy =
              typeof node.config.joinPolicy === "string" ? node.config.joinPolicy : "ANY_ACTIVE";
            if (joinPolicy === "ALL_ACTIVE" && hasInactiveEdge) {
              skipReason = "JOIN_NOT_SATISFIED";
            }
          }

          if (skipReason) {
            await this.persistSkippedNode(execution.id, node, skipReason);
            nodeStates.set(node.id, { status: "SKIPPED", activeHandles: [], attempt: 1 });
            markOutgoingEdges(node.id, null);
            propagatedSkip = true;
          }
        }
      }

      // Pass B: select ready nodes (deterministic alphabetical order).
      const readyNodes: WorkflowNode[] = [];
      for (const node of graph.nodes) {
        const state = nodeStates.get(node.id)!;
        if (state.status !== "PENDING") continue;

        const incoming = incomingEdges.get(node.id) ?? [];
        if (incoming.length === 0) {
          readyNodes.push(node);
          continue;
        }
        const allResolved = incoming.every((e) => edgeStates.get(e.id) !== "PENDING");
        const hasActiveEdge = incoming.some((e) => edgeStates.get(e.id) === "ACTIVE");
        if (allResolved && hasActiveEdge) {
          readyNodes.push(node);
        }
      }

      readyNodes.sort((a, b) => a.id.localeCompare(b.id));
      if (readyNodes.length === 0) break;

      const batch = readyNodes.slice(0, this.maxNodeConcurrency);
      stepsExecuted += batch.length;

      const outcomes = await Promise.all(
        batch.map((node) => {
          const upstreamOutputs: Record<string, unknown> = {};
          for (const edge of incomingEdges.get(node.id) ?? []) {
            if (edgeStates.get(edge.id) === "ACTIVE") {
              const sourceState = nodeStates.get(edge.source);
              if (sourceState && sourceState.status === "COMPLETED") {
                upstreamOutputs[edge.source] = sourceState.output;
              }
            }
          }

          // Collect all completed ancestor outputs along active paths for multi-hop template refs.
          const ancestorOutputs: Record<string, unknown> = {};
          const visited = new Set<string>();
          const stack = (incomingEdges.get(node.id) ?? [])
            .filter((e) => edgeStates.get(e.id) === "ACTIVE")
            .map((e) => e.source);
          while (stack.length > 0) {
            const ancestorId = stack.pop()!;
            if (visited.has(ancestorId)) continue;
            visited.add(ancestorId);
            const ancestorState = nodeStates.get(ancestorId);
            if (ancestorState && ancestorState.status === "COMPLETED") {
              ancestorOutputs[ancestorId] = ancestorState.output;
              for (const e of incomingEdges.get(ancestorId) ?? []) {
                if (edgeStates.get(e.id) === "ACTIVE") stack.push(e.source);
              }
            }
          }

          return this.runSingleNode({
            executionId: execution.id,
            workflowId: execution.workflowId,
            workflowVersionId: execution.workflowVersionId,
            workspaceId: execution.workspaceId,
            correlationId: execution.correlationId,
            triggerType: execution.triggerType,
            triggeredAt: execution.queuedAt.toISOString(),
            triggerPayload: execution.triggerPayload,
            node,
            upstreamOutputs,
            ancestorOutputs,
            startingAttempt: nodeStates.get(node.id)!.attempt,
            baseJobPayload: payload,
          });
        }),
      );

      for (const outcome of outcomes) {
        nodeStates.set(outcome.nodeId, {
          status: outcome.status,
          output: outcome.output,
          activeHandles: outcome.activeHandles,
          attempt: outcome.attempt,
        });

        if (outcome.status === "COMPLETED") {
          markOutgoingEdges(outcome.nodeId, outcome.activeHandles);
        } else if (outcome.status === "WAITING") {
          enteredWaiting = true;
        } else if (outcome.status === "CANCELLED") {
          cancelled = true;
          markOutgoingEdges(outcome.nodeId, null);
        } else if (outcome.status === "FAILED") {
          markOutgoingEdges(outcome.nodeId, null);
          fatalError ??= {
            code: outcome.errorCode ?? "NODE_FAILED",
            message: outcome.errorMessage ?? `Node "${outcome.nodeId}" failed.`,
          };
        }
      }

      if (cancelled || fatalError) break;

      const statusCounts = {
        totalNodes: graph.nodes.length,
        completedNodes: 0,
        failedNodes: 0,
        skippedNodes: 0,
        waitingNodes: 0,
        runningNodes: 0,
        pendingNodes: 0,
        cancelledNodes: 0,
      };
      for (const s of nodeStates.values()) {
        if (s.status === "COMPLETED") statusCounts.completedNodes += 1;
        else if (s.status === "FAILED") statusCounts.failedNodes += 1;
        else if (s.status === "SKIPPED") statusCounts.skippedNodes += 1;
        else if (s.status === "WAITING") statusCounts.waitingNodes += 1;
        else if (s.status === "RUNNING") statusCounts.runningNodes += 1;
        else if (s.status === "CANCELLED") statusCounts.cancelledNodes += 1;
        else statusCounts.pendingNodes += 1;
      }
      await this.emitEvent(execCtx, "EXECUTION_PROGRESS", { payload: statusCounts });
    }

    if (cancelled) {
      const transitioned = await this.transitionExecutionTerminal(execution.id, "CANCELLED", startedAt);
      if (transitioned) {
        await this.appendLog(execution.id, "INFO", "EXECUTION_CANCELLED", "Execution was cancelled.");
        await this.emitEvent(execCtx, "EXECUTION_CANCELLED", {
          dedupKey: "exec:cancelled",
          payload: { durationMs: Math.max(0, Date.now() - startedAt.getTime()) },
        });
      }
      return { executionId: execution.id, status: "CANCELLED" };
    }

    if (fatalError) {
      const transitioned = await this.transitionExecutionTerminal(
        execution.id,
        "FAILED",
        startedAt,
        fatalError,
      );
      if (transitioned) {
        await this.appendLog(
          execution.id,
          "ERROR",
          "EXECUTION_FAILED",
          `Execution failed: ${fatalError.message}`,
          { meta: { errorCode: fatalError.code } },
        );
        await this.emitEvent(execCtx, "EXECUTION_FAILED", {
          dedupKey: "exec:failed",
          payload: {
            errorCode: fatalError.code,
            errorMessage: sanitizeLogMessage(fatalError.message, 500),
            durationMs: Math.max(0, Date.now() - startedAt.getTime()),
          },
        });
      }
      return { executionId: execution.id, status: "FAILED", errorCode: fatalError.code };
    }

    // If a delay node entered WAITING (and no other node is still runnable right now), stay WAITING.
    const anyWaiting = [...nodeStates.values()].some((s) => s.status === "WAITING");
    if (enteredWaiting || anyWaiting) {
      return { executionId: execution.id, status: "WAITING" };
    }

    // Defense-in-depth step limit guard.
    if (stepsExecuted >= WORKFLOW_LIMITS.maxExecutionSteps) {
      const error = {
        code: "MAX_EXECUTION_STEPS_EXCEEDED",
        message: `Execution exceeded maximum step limit of ${WORKFLOW_LIMITS.maxExecutionSteps}.`,
      };
      await this.transitionExecutionTerminal(execution.id, "FAILED", startedAt, error);
      await this.appendLog(execution.id, "ERROR", "EXECUTION_FAILED", error.message);
      await this.emitEvent(execCtx, "EXECUTION_FAILED", {
        dedupKey: "exec:failed",
        payload: { errorCode: error.code, errorMessage: error.message },
      });
      return { executionId: execution.id, status: "FAILED", errorCode: error.code };
    }

    // Make sure nodeMap is referenced cleanly without unused lint warning.
    void nodeMap;

    const transitioned = await this.transitionExecutionTerminal(execution.id, "COMPLETED", startedAt);
    if (transitioned) {
      const durationMs = Math.max(0, Date.now() - startedAt.getTime());
      await this.appendLog(execution.id, "INFO", "EXECUTION_COMPLETED", "Workflow execution completed.", {
        meta: { durationMs },
      });
      await this.emitEvent(execCtx, "EXECUTION_COMPLETED", {
        dedupKey: "exec:completed",
        payload: { durationMs, totalNodes: graph.nodes.length },
      });
    }
    return { executionId: execution.id, status: "COMPLETED" };
  }

  private async persistSkippedNode(
    executionId: string,
    node: WorkflowNode,
    skipReason: string,
  ): Promise<void> {
    const now = new Date();
    const record = await this.prisma.nodeExecution.create({
      data: {
        executionId,
        nodeId: node.id,
        nodeType: node.type,
        nodeVersion: node.version,
        attempt: 1,
        status: "SKIPPED",
        skipReason,
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
      },
      select: {
        id: true,
        execution: { select: { workspaceId: true, workflowId: true, workflowVersionId: true } },
      },
    });
    await this.appendLog(executionId, "INFO", "NODE_SKIPPED", `Node "${node.id}" skipped (${skipReason}).`, {
      nodeId: node.id,
      nodeExecutionId: record.id,
      meta: { skipReason },
    });
    await this.emitEvent(
      {
        executionId,
        workspaceId: record.execution.workspaceId,
        workflowId: record.execution.workflowId,
        workflowVersionId: record.execution.workflowVersionId,
      },
      "NODE_SKIPPED",
      {
        nodeId: node.id,
        nodeExecutionId: record.id,
        dedupKey: `node:${node.id}:1:skipped`,
        payload: { nodeType: node.type, skipReason },
      },
    );
  }

  private async runSingleNode(args: {
    executionId: string;
    workflowId: string;
    workflowVersionId: string;
    workspaceId: string;
    correlationId: string;
    triggerType: "MANUAL" | "WEBHOOK" | "RETRY" | "SCHEDULE";
    triggeredAt: string;
    triggerPayload: unknown;
    node: WorkflowNode;
    upstreamOutputs: Record<string, unknown>;
    ancestorOutputs: Record<string, unknown>;
    startingAttempt: number;
    baseJobPayload: ExecutionJobPayload;
  }): Promise<{
    nodeId: string;
    status: NodeExecutionStatus;
    output?: unknown;
    activeHandles: string[];
    attempt: number;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const { node } = args;
    const manifestRegistry = this.runtimeRegistry.getManifestRegistry();
    const configValidation = manifestRegistry.validateNodeConfig(node.type, node.version, node.config);

    if (!configValidation.valid) {
      const message = configValidation.errors.map((e) => e.message).join("; ");
      const now = new Date();
      const attempt = args.startingAttempt + 1;
      const failedRow = await this.prisma.nodeExecution.create({
        data: {
          executionId: args.executionId,
          nodeId: node.id,
          nodeType: node.type,
          nodeVersion: node.version,
          attempt,
          status: "FAILED",
          errorCode: "NODE_CONFIG_INVALID",
          errorMessage: sanitizeLogMessage(message, 2000),
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
        },
        select: { id: true },
      });
      await this.appendLog(args.executionId, "ERROR", "NODE_FAILED", message, {
        nodeId: node.id,
        nodeExecutionId: failedRow.id,
        meta: { errorCode: "NODE_CONFIG_INVALID" },
      });
      await this.emitEvent(args, "NODE_FAILED", {
        nodeId: node.id,
        nodeExecutionId: failedRow.id,
        dedupKey: `node:${node.id}:${attempt}:config_invalid`,
        payload: {
          nodeType: node.type,
          attempt,
          errorCode: "NODE_CONFIG_INVALID",
          errorMessage: sanitizeLogMessage(message, 500),
        },
      });
      return {
        nodeId: node.id,
        status: "FAILED",
        activeHandles: [],
        attempt,
        errorCode: "NODE_CONFIG_INVALID",
        errorMessage: message,
      };
    }

    const runtimeDef = this.runtimeRegistry.getRuntime(node.type, node.version);
    const normalizedConfig = configValidation.normalizedConfig ?? {};
    const manifest = runtimeDef.manifest;

    const isIdempotent =
      runtimeDef.isIdempotent?.(normalizedConfig) ?? manifest.defaultRetryPolicy.idempotentByDefault;
    const allowUnsafeRetry = node.retryPolicy?.allowUnsafeRetry === true;
    // Strict Phase 4 safety rule: non-idempotent operations never auto-retry by default.
    const maxAttempts =
      !isIdempotent && !allowUnsafeRetry
        ? 1
        : Math.min(
            node.retryPolicy?.maxAttempts ?? manifest.defaultRetryPolicy.maxAttempts,
            5,
          );
    const backoffMs = node.retryPolicy?.backoffMs ?? manifest.defaultRetryPolicy.backoffMs;
    const backoffStrategy =
      node.retryPolicy?.backoffStrategy ?? manifest.defaultRetryPolicy.backoffStrategy;

    const rawTimeoutMs = Math.min(
      node.timeoutMs ?? manifest.defaultTimeoutMs,
      manifest.maxTimeoutMs,
    );
    const effectiveTimeoutMs =
      node.type === "http_request" ? Math.min(rawTimeoutMs, 30_000) : rawTimeoutMs;

    const safeInputSummary = capPersistedOutput(args.upstreamOutputs, 8 * 1024);

    for (let attempt = args.startingAttempt + 1; attempt <= maxAttempts; attempt += 1) {
      if (await this.isCancelled(args.executionId)) {
        const now = new Date();
        await this.prisma.nodeExecution.create({
          data: {
            executionId: args.executionId,
            nodeId: node.id,
            nodeType: node.type,
            nodeVersion: node.version,
            attempt,
            status: "CANCELLED",
            startedAt: now,
            finishedAt: now,
            durationMs: 0,
          },
        });
        return { nodeId: node.id, status: "CANCELLED", activeHandles: [], attempt };
      }

      const nodeStart = new Date();
      const nodeRow = await this.prisma.nodeExecution.create({
        data: {
          executionId: args.executionId,
          nodeId: node.id,
          nodeType: node.type,
          nodeVersion: node.version,
          attempt,
          status: "RUNNING",
          inputSummary: safeInputSummary.value as Prisma.InputJsonValue,
          startedAt: nodeStart,
        },
        select: { id: true },
      });

      await this.appendLog(
        args.executionId,
        "INFO",
        "NODE_STARTED",
        `Node "${node.id}" (${node.type}@${node.version}) started (attempt ${attempt}/${maxAttempts}).`,
        { nodeId: node.id, nodeExecutionId: nodeRow.id, meta: { attempt, maxAttempts } },
      );
      await this.emitEvent(args, "NODE_STARTED", {
        nodeId: node.id,
        nodeExecutionId: nodeRow.id,
        dedupKey: `node:${node.id}:${attempt}:started`,
        payload: { nodeType: node.type, nodeVersion: node.version, attempt, maxAttempts },
      });

      const abortController = new AbortController();
      const timeoutHandle = setTimeout(() => abortController.abort(), effectiveTimeoutMs);
      const cancelPoll = setInterval(() => {
        void this.isCancelled(args.executionId).then((flag) => {
          if (flag) abortController.abort();
        });
      }, 250);

      const ctx: NodeExecutionContext = {
        executionId: args.executionId,
        workflowId: args.workflowId,
        workflowVersionId: args.workflowVersionId,
        workspaceId: args.workspaceId,
        nodeId: node.id,
        attempt,
        isSimulation: false,
        trigger: args.triggerPayload,
        upstreamOutputs: args.upstreamOutputs,
        ancestorOutputs: args.ancestorOutputs,
        credentials: {
          // Production credential vault resolution is intentionally deferred to a later phase.
          get: async () => null,
        },
        logger: {
          debug: (msg, meta) =>
            void this.appendLog(args.executionId, "DEBUG", "NODE_LOG", msg, {
              nodeId: node.id,
              nodeExecutionId: nodeRow.id,
              meta,
            }),
          info: (msg, meta) =>
            void this.appendLog(args.executionId, "INFO", "NODE_LOG", msg, {
              nodeId: node.id,
              nodeExecutionId: nodeRow.id,
              meta,
            }),
          warn: (msg, meta) =>
            void this.appendLog(args.executionId, "WARN", "NODE_LOG", msg, {
              nodeId: node.id,
              nodeExecutionId: nodeRow.id,
              meta,
            }),
          error: (msg, meta) =>
            void this.appendLog(args.executionId, "ERROR", "NODE_LOG", msg, {
              nodeId: node.id,
              nodeExecutionId: nodeRow.id,
              meta,
            }),
        },
        limits: {
          maxResponseBytes: WORKFLOW_LIMITS.maxHttpResponseBytes,
          maxOutputBytes: WORKFLOW_LIMITS.maxNodeOutputBytes,
          maxRedirects: WORKFLOW_LIMITS.maxHttpRedirects,
          maxDelayMs: WORKFLOW_LIMITS.maxDelayMs,
          allowPrivateNetwork: false,
        },
        metadata: {
          correlationId: args.correlationId,
          triggerType: args.triggerType,
          triggeredAt: args.triggeredAt,
          retry: {
            attempt,
            maxAttempts,
            backoffMs,
            backoffStrategy,
            isRetryable: isIdempotent || allowUnsafeRetry,
          },
          timeout: {
            timeoutMs: effectiveTimeoutMs,
            startedAt: nodeStart.toISOString(),
            deadlineAt: new Date(nodeStart.getTime() + effectiveTimeoutMs).toISOString(),
          },
        },
        signal: abortController.signal,
      };

      try {
        const result = await runtimeDef.execute(normalizedConfig, ctx);
        clearTimeout(timeoutHandle);
        clearInterval(cancelPoll);

        if (result.status === "waiting") {
          const capped = capPersistedOutput(result.output ?? {});
          const resumeAt = new Date(Date.now() + result.resumeAfterMs);

          await this.prisma.nodeExecution.update({
            where: { id: nodeRow.id },
            data: {
              status: "WAITING",
              output: capped.value as Prisma.InputJsonValue,
              outputTruncated: capped.truncated,
              metadata: { resumeAfterMs: result.resumeAfterMs, resumeAt: resumeAt.toISOString() },
            },
          });

          await this.prisma.workflowExecution.updateMany({
            where: { id: args.executionId, status: "RUNNING" },
            data: { status: "WAITING", resumeAt },
          });

          await this.scheduleResume(
            {
              ...args.baseJobPayload,
              resumeNodeId: node.id,
              resumeAttempt: attempt,
            },
            result.resumeAfterMs,
          );

          await this.appendLog(
            args.executionId,
            "INFO",
            "DELAY_SCHEDULED",
            `Node "${node.id}" scheduled delayed resume in ${result.resumeAfterMs}ms.`,
            {
              nodeId: node.id,
              nodeExecutionId: nodeRow.id,
              meta: { resumeAfterMs: result.resumeAfterMs, resumeAt: resumeAt.toISOString() },
            },
          );
          await this.emitEvent(args, "NODE_WAITING", {
            nodeId: node.id,
            nodeExecutionId: nodeRow.id,
            payload: { attempt, resumeAfterMs: result.resumeAfterMs, resumeAt: resumeAt.toISOString() },
          });
          await this.emitEvent(args, "EXECUTION_WAITING", {
            nodeId: node.id,
            payload: { resumeAfterMs: result.resumeAfterMs, resumeAt: resumeAt.toISOString() },
          });

          return {
            nodeId: node.id,
            status: "WAITING",
            output: capped.value,
            activeHandles: [],
            attempt,
          };
        }

        const capped = capPersistedOutput(result.output);
        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - nodeStart.getTime());
        const activeHandles =
          result.activeOutputHandles ?? manifest.outputs.map((outputPort) => outputPort.id);

        await this.prisma.nodeExecution.update({
          where: { id: nodeRow.id },
          data: {
            status: "COMPLETED",
            output: capped.value as Prisma.InputJsonValue,
            outputTruncated: capped.truncated,
            activeHandles,
            finishedAt,
            durationMs,
            metadata: result.metadata
              ? (redactSensitiveValue(result.metadata) as Prisma.InputJsonValue)
              : undefined,
          },
        });

        await this.appendLog(
          args.executionId,
          "INFO",
          "NODE_COMPLETED",
          `Node "${node.id}" completed in ${durationMs}ms.`,
          {
            nodeId: node.id,
            nodeExecutionId: nodeRow.id,
            meta: { durationMs, outputTruncated: capped.truncated, activeHandles },
          },
        );
        await this.emitEvent(args, "NODE_COMPLETED", {
          nodeId: node.id,
          nodeExecutionId: nodeRow.id,
          dedupKey: `node:${node.id}:${attempt}:completed`,
          payload: { nodeType: node.type, attempt, durationMs, activeHandles, outputTruncated: capped.truncated },
        });

        return {
          nodeId: node.id,
          status: "COMPLETED",
          output: capped.value,
          activeHandles,
          attempt,
        };
      } catch (err) {
        clearTimeout(timeoutHandle);
        clearInterval(cancelPoll);

        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - nodeStart.getTime());
        const cancelledNow =
          (err instanceof NodeExecutionError && err.options.category === "cancelled") ||
          (await this.isCancelled(args.executionId));

        if (cancelledNow) {
          await this.prisma.nodeExecution.update({
            where: { id: nodeRow.id },
            data: {
              status: "CANCELLED",
              errorCode: "CANCELLED",
              errorMessage: "Node execution was cancelled.",
              finishedAt,
              durationMs,
            },
          });
          await this.emitEvent(args, "NODE_CANCELLED", {
            nodeId: node.id,
            nodeExecutionId: nodeRow.id,
            dedupKey: `node:${node.id}:${attempt}:cancelled`,
            payload: { attempt, durationMs },
          });
          return { nodeId: node.id, status: "CANCELLED", activeHandles: [], attempt };
        }

        const errorCode =
          err instanceof NodeExecutionError ? err.code : "NODE_EXECUTION_ERROR";
        const errorMessage = sanitizeLogMessage(
          err instanceof Error ? err.message : "Node execution failed.",
          2000,
        );
        const retryable =
          err instanceof NodeExecutionError && err.options.retryable && (isIdempotent || allowUnsafeRetry);

        await this.prisma.nodeExecution.update({
          where: { id: nodeRow.id },
          data: {
            status: "FAILED",
            errorCode,
            errorMessage,
            finishedAt,
            durationMs,
          },
        });

        if (retryable && attempt < maxAttempts) {
          const delayMs =
            backoffStrategy === "exponential"
              ? Math.min(backoffMs * 2 ** (attempt - 1), MAX_INLINE_RETRY_BACKOFF_MS)
              : Math.min(backoffMs, MAX_INLINE_RETRY_BACKOFF_MS);
          await this.appendLog(
            args.executionId,
            "WARN",
            "NODE_RETRY",
            `Node "${node.id}" attempt ${attempt} failed (${errorCode}); retrying in ${delayMs}ms.`,
            { nodeId: node.id, nodeExecutionId: nodeRow.id, meta: { attempt, delayMs, errorCode } },
          );
          await this.emitEvent(args, "NODE_RETRY_SCHEDULED", {
            nodeId: node.id,
            nodeExecutionId: nodeRow.id,
            payload: { attempt, nextAttempt: attempt + 1, delayMs, errorCode },
          });
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
          continue;
        }

        await this.appendLog(
          args.executionId,
          "ERROR",
          "NODE_FAILED",
          `Node "${node.id}" failed (${errorCode}): ${errorMessage}`,
          { nodeId: node.id, nodeExecutionId: nodeRow.id, meta: { attempt, errorCode } },
        );
        await this.emitEvent(args, "NODE_FAILED", {
          nodeId: node.id,
          nodeExecutionId: nodeRow.id,
          dedupKey: `node:${node.id}:${attempt}:failed`,
          payload: { nodeType: node.type, attempt, errorCode, errorMessage },
        });

        return {
          nodeId: node.id,
          status: "FAILED",
          activeHandles: [],
          attempt,
          errorCode,
          errorMessage,
        };
      }
    }

    // Defensive fallback (should never be reached).
    return {
      nodeId: node.id,
      status: "FAILED",
      activeHandles: [],
      attempt: maxAttempts,
      errorCode: "RETRY_EXHAUSTED",
      errorMessage: "Node exceeded maximum retry attempts.",
    };
  }
}

export { isTerminalNodeStatus };
