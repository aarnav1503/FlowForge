import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import {
  capPersistedOutput,
  redactSensitiveValue,
  SELF_HEALING_LIMITS,
  type DeterministicClassificationDto,
  type SelfHealingEvidenceRef,
} from "@flowforge/shared";
import type { WorkflowDefinitionV1, WorkflowEdge, WorkflowNode } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { PrismaService } from "../prisma/prisma.service";
import { classifyFailureDeterministically } from "./failure-classifier";

export interface ExtractedExecutionEvidence {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  executionVersionNumber: number;
  latestVersionNumber: number;
  isStaleVersion: boolean;
  staleMessage: string | null;
  executionStatus: string;
  executionErrorCode: string | null;
  executionErrorMessage: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  originalGraph: WorkflowDefinitionV1;
  failedNode: {
    nodeExecutionId: string;
    nodeId: string;
    nodeType: string;
    nodeVersion: number;
    attempt: number;
    status: string;
    sanitizedConfig: unknown;
    inputSummary: unknown;
    output: unknown;
    outputTruncated: boolean;
    errorCode: string | null;
    errorMessage: string | null;
  } | null;
  upstreamNodes: Array<{
    nodeExecutionId: string;
    nodeId: string;
    nodeType: string;
    status: string;
    output: unknown;
    outputTruncated: boolean;
  }>;
  triggerPayloadSanitized: unknown;
  logs: Array<{
    logId: string;
    nodeId: string | null;
    level: string;
    eventType: string;
    message: string;
    timestamp: string;
  }>;
  missingLogs: boolean;
  truncatedOutputs: boolean;
  evidenceRefs: SelfHealingEvidenceRef[];
  deterministicClassification: DeterministicClassificationDto;
}

function truncateText(value: string, maxLen: number): string {
  return value.length > maxLen ? `${value.slice(0, maxLen)}…[truncated]` : value;
}

@Injectable()
export class ExecutionContextService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async extractEvidence(
    workspaceId: string,
    executionId: string,
    focusNodeId?: string,
  ): Promise<ExtractedExecutionEvidence> {
    const execution = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, workspaceId },
      include: {
        workflow: {
          select: {
            id: true,
            activeVersionId: true,
            latestVersionNumber: true,
          },
        },
        workflowVersion: {
          select: {
            id: true,
            versionNumber: true,
            graphJson: true,
          },
        },
        nodeExecutions: {
          orderBy: [{ startedAt: "asc" }, { nodeId: "asc" }, { attempt: "asc" }],
        },
        logs: {
          orderBy: [{ sequence: "desc" }],
          take: SELF_HEALING_LIMITS.maxLogs,
          select: {
            id: true,
            nodeId: true,
            level: true,
            eventType: true,
            message: true,
            timestamp: true,
          },
        },
      },
    });

    if (!execution) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "EXECUTION_NOT_FOUND", "Execution not found.");
    }

    if (execution.status !== "FAILED" && execution.status !== "CANCELLED") {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        "EXECUTION_NOT_ELIGIBLE",
        `Only FAILED or CANCELLED executions can be diagnosed (current status: "${execution.status}").`,
      );
    }

    const originalGraph = execution.workflowVersion.graphJson as unknown as WorkflowDefinitionV1;
    const nodeMap = new Map<string, WorkflowNode>(
      (Array.isArray(originalGraph?.nodes) ? originalGraph.nodes : []).map((n) => [n.id, n]),
    );
    const edges: WorkflowEdge[] = Array.isArray(originalGraph?.edges) ? originalGraph.edges : [];

    // Pick focusNodeId if specified and present, else latest FAILED node attempt.
    let failedRow = focusNodeId
      ? [...execution.nodeExecutions]
          .reverse()
          .find((n) => n.nodeId === focusNodeId)
      : [...execution.nodeExecutions]
          .reverse()
          .find((n) => n.status === "FAILED");
    if (!failedRow && execution.nodeExecutions.length > 0 && !focusNodeId) {
      failedRow = execution.nodeExecutions[execution.nodeExecutions.length - 1];
    }

    let truncatedOutputs = false;

    const failedNode = failedRow
      ? (() => {
          const graphNode = nodeMap.get(failedRow.nodeId);
          const cappedIn = capPersistedOutput(
            redactSensitiveValue(failedRow.inputSummary),
            SELF_HEALING_LIMITS.maxNodeOutputBytes,
          );
          const cappedOut = capPersistedOutput(
            redactSensitiveValue(failedRow.output),
            SELF_HEALING_LIMITS.maxNodeOutputBytes,
          );
          if (failedRow.outputTruncated || cappedIn.truncated || cappedOut.truncated) {
            truncatedOutputs = true;
          }
          return {
            nodeExecutionId: failedRow.id,
            nodeId: failedRow.nodeId,
            nodeType: failedRow.nodeType,
            nodeVersion: failedRow.nodeVersion,
            attempt: failedRow.attempt,
            status: failedRow.status,
            sanitizedConfig: redactSensitiveValue(graphNode?.config ?? null),
            inputSummary: cappedIn.value,
            output: cappedOut.value,
            outputTruncated: failedRow.outputTruncated || cappedOut.truncated,
            errorCode: failedRow.errorCode,
            errorMessage: failedRow.errorMessage
              ? truncateText(String(redactSensitiveValue(failedRow.errorMessage)), 1000)
              : null,
          };
        })()
      : null;

    // Collect sanitized upstream node executions (bounded to maxUpstreamNodes).
    const upstreamIds = new Set<string>();
    if (failedNode) {
      const queue = edges.filter((e) => e.target === failedNode.nodeId).map((e) => e.source);
      while (queue.length > 0 && upstreamIds.size < SELF_HEALING_LIMITS.maxUpstreamNodes) {
        const curr = queue.shift()!;
        if (upstreamIds.has(curr)) continue;
        upstreamIds.add(curr);
        for (const e of edges) {
          if (e.target === curr && !upstreamIds.has(e.source)) queue.push(e.source);
        }
      }
    }

    const latestByNode = new Map<string, (typeof execution.nodeExecutions)[number]>();
    for (const row of execution.nodeExecutions) {
      latestByNode.set(row.nodeId, row);
    }

    const upstreamNodes = [...upstreamIds]
      .map((id) => latestByNode.get(id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .map((row) => {
        const capped = capPersistedOutput(
          redactSensitiveValue(row.output),
          SELF_HEALING_LIMITS.maxNodeOutputBytes,
        );
        if (row.outputTruncated || capped.truncated) truncatedOutputs = true;
        return {
          nodeExecutionId: row.id,
          nodeId: row.nodeId,
          nodeType: row.nodeType,
          status: row.status,
          output: capped.value,
          outputTruncated: row.outputTruncated || capped.truncated,
        };
      });

    const cappedTrigger = capPersistedOutput(
      redactSensitiveValue(execution.triggerPayload),
      SELF_HEALING_LIMITS.maxNodeOutputBytes,
    );
    if (cappedTrigger.truncated) truncatedOutputs = true;

    const orderedLogs = [...execution.logs].reverse().map((log) => ({
      logId: log.id,
      nodeId: log.nodeId,
      level: log.level,
      eventType: log.eventType,
      message: truncateText(
        typeof redactSensitiveValue(log.message) === "string"
          ? String(redactSensitiveValue(log.message))
          : log.message,
        SELF_HEALING_LIMITS.maxLogMessageLength,
      ),
      timestamp: log.timestamp.toISOString(),
    }));

    const errorCode = failedNode?.errorCode ?? execution.errorCode;
    const errorMessage = failedNode?.errorMessage ?? execution.errorMessage;
    const deterministicClassification = classifyFailureDeterministically({
      errorCode,
      errorMessage,
      nodeStatus: failedNode?.status,
      executionStatus: execution.status,
    });

    const evidenceRefs: SelfHealingEvidenceRef[] = [
      {
        kind: "execution",
        executionId: execution.id,
        errorCategory: deterministicClassification.category,
        timestamp: (execution.finishedAt ?? execution.queuedAt).toISOString(),
        detail: `Execution status=${execution.status}${errorCode ? ` code=${errorCode}` : ""}`,
      },
    ];
    if (failedNode) {
      evidenceRefs.push({
        kind: "node_execution",
        executionId: execution.id,
        nodeExecutionId: failedNode.nodeExecutionId,
        nodeId: failedNode.nodeId,
        errorCategory: deterministicClassification.category,
        detail: `Node "${failedNode.nodeId}" (${failedNode.nodeType}) status=${failedNode.status}`,
      });
    }
    for (const log of orderedLogs.filter((l) => l.level === "ERROR" || l.level === "WARN").slice(0, 10)) {
      evidenceRefs.push({
        kind: "execution_log",
        executionId: execution.id,
        nodeId: log.nodeId ?? undefined,
        logId: log.logId,
        timestamp: log.timestamp,
        detail: log.eventType,
      });
    }

    const isStaleVersion =
      execution.workflow.latestVersionNumber > execution.workflowVersion.versionNumber;
    const staleMessage = isStaleVersion
      ? `This execution ran on version v${execution.workflowVersion.versionNumber}, but newer version v${execution.workflow.latestVersionNumber} exists. Review carefully before applying any repair.`
      : null;

    return {
      executionId: execution.id,
      workflowId: execution.workflowId,
      workflowVersionId: execution.workflowVersionId,
      executionVersionNumber: execution.workflowVersion.versionNumber,
      latestVersionNumber: execution.workflow.latestVersionNumber,
      isStaleVersion,
      staleMessage,
      executionStatus: execution.status,
      executionErrorCode: execution.errorCode,
      executionErrorMessage: execution.errorMessage
        ? truncateText(execution.errorMessage, 1000)
        : null,
      queuedAt: execution.queuedAt.toISOString(),
      startedAt: execution.startedAt ? execution.startedAt.toISOString() : null,
      finishedAt: execution.finishedAt ? execution.finishedAt.toISOString() : null,
      durationMs: execution.durationMs,
      originalGraph,
      failedNode,
      upstreamNodes,
      triggerPayloadSanitized: cappedTrigger.value,
      logs: orderedLogs,
      missingLogs: orderedLogs.length === 0,
      truncatedOutputs,
      evidenceRefs,
      deterministicClassification,
    };
  }
}
