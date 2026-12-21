import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  capPersistedOutput,
  redactSensitiveValue,
  SIMULATION_LIMITS,
  type ListSimulationsQueryDto,
  type SimulationNodeResultDto,
  type SimulationOptionsInput,
  type SimulationRunDetailDto,
  type SimulationRunSummaryDto,
  type SimulationStartDto,
  type SimulationTraceEvent,
  type SimulationWarningDto,
} from "@flowforge/shared";
import { AppHttpException } from "../common/app-error";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";
import { SimulationEngine } from "./simulation-engine";

interface CursorPayload {
  id: string;
  ts: string;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as CursorPayload).id !== "string" ||
      typeof (parsed as CursorPayload).ts !== "string" ||
      Number.isNaN(Date.parse((parsed as CursorPayload).ts))
    ) {
      throw new Error("Invalid cursor");
    }
    return parsed as CursorPayload;
  } catch {
    throw new AppHttpException(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Invalid pagination cursor.");
  }
}

/**
 * Orchestrates isolated workflow simulations against immutable WorkflowVersion snapshots.
 * Strictly NEVER invokes ExecutionsService, TriggersService, BullMQ queues, or live HTTP adapters.
 */
@Injectable()
export class SimulationsService {
  private readonly engine = new SimulationEngine();
  private readonly activeByWorkspace = new Map<string, number>();
  private readonly cancelledIds = new Set<string>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  async startSimulation(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: SimulationStartDto,
  ): Promise<SimulationRunDetailDto> {
    // Per-user simulation rate limit (best-effort via Redis; fails open only if Redis is offline).
    try {
      const bucket = Math.floor(Date.now() / 60_000);
      const rate = await this.redis.consumeRateLimit(
        `flowforge:ratelimit:sim:${userId}:${bucket}`,
        SIMULATION_LIMITS.maxRunsPerMinutePerUser,
        60,
      );
      if (!rate.allowed) {
        throw new AppHttpException(
          HttpStatus.TOO_MANY_REQUESTS,
          "SIMULATION_RATE_LIMITED",
          `Simulation rate limit exceeded (${SIMULATION_LIMITS.maxRunsPerMinutePerUser}/minute).`,
        );
      }
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
    }

    // Per-workspace concurrent simulation cap.
    const activeCount = this.activeByWorkspace.get(workspaceId) ?? 0;
    if (activeCount >= SIMULATION_LIMITS.maxConcurrentPerWorkspace) {
      throw new AppHttpException(
        HttpStatus.TOO_MANY_REQUESTS,
        "SIMULATION_CONCURRENCY_LIMIT",
        `Maximum concurrent simulations (${SIMULATION_LIMITS.maxConcurrentPerWorkspace}) reached for this workspace.`,
      );
    }

    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true, activeVersionId: true },
    });
    if (!workflow) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found.");
    }

    // Always resolve a pinned immutable WorkflowVersion belonging to this exact workflow.
    let version;
    if (dto.workflowVersionId) {
      version = await this.prisma.workflowVersion.findFirst({
        where: { id: dto.workflowVersionId, workflowId: workflow.id },
        select: { id: true, graphJson: true },
      });
      if (!version) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          "WORKFLOW_VERSION_NOT_FOUND",
          "Specified workflow version does not belong to this workflow.",
        );
      }
    } else if (workflow.activeVersionId) {
      version = await this.prisma.workflowVersion.findFirst({
        where: { id: workflow.activeVersionId, workflowId: workflow.id },
        select: { id: true, graphJson: true },
      });
    } else {
      version = await this.prisma.workflowVersion.findFirst({
        where: { workflowId: workflow.id },
        orderBy: { versionNumber: "desc" },
        select: { id: true, graphJson: true },
      });
    }

    if (!version) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        "NO_WORKFLOW_VERSION",
        "Workflow has no saved immutable version to simulate. Create a version snapshot or specify workflowVersionId.",
      );
    }

    const safeTriggerInput = capPersistedOutput(
      redactSensitiveValue(dto.triggerInput),
      SIMULATION_LIMITS.maxInputBytes,
    ).value as Record<string, unknown>;
    const fixturesSummary = dto.httpFixtures.map((f) => ({ nodeId: f.nodeId, status: f.status }));

    const run = await this.prisma.simulationRun.create({
      data: {
        workspaceId,
        workflowId: workflow.id,
        workflowVersionId: version.id,
        requestedById: userId,
        status: "RUNNING",
        triggerInput: safeTriggerInput as Prisma.InputJsonValue,
        fixturesSummary: fixturesSummary as Prisma.InputJsonValue,
        options: dto.options as Prisma.InputJsonValue,
        traceEvents: [] as Prisma.InputJsonValue,
        warnings: [] as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    this.activeByWorkspace.set(workspaceId, activeCount + 1);
    try {
      const outcome = await this.engine.run({
        simulationId: run.id,
        workspaceId,
        workflowId: workflow.id,
        workflowVersionId: version.id,
        graphJson: version.graphJson,
        triggerInput: dto.triggerInput,
        httpFixtures: dto.httpFixtures,
        options: dto.options,
        isCancelled: () => this.cancelledIds.has(run.id),
      });

      const persisted = await this.prisma.$transaction(async (tx) => {
        if (outcome.nodeResults.length > 0) {
          await tx.simulationNodeResult.createMany({
            data: outcome.nodeResults.map((n) => ({
              simulationRunId: run.id,
              nodeId: n.nodeId,
              nodeType: n.nodeType,
              nodeVersion: n.nodeVersion,
              executionOrder: n.executionOrder,
              status: n.status,
              inputRefs: (n.inputRefs ?? undefined) as Prisma.InputJsonValue | undefined,
              output: (n.output ?? undefined) as Prisma.InputJsonValue | undefined,
              outputTruncated: n.outputTruncated,
              activeHandles: n.activeHandles,
              selectedBranch: n.selectedBranch,
              skipReason: n.skipReason,
              simulatedDelayMs: n.simulatedDelayMs,
              mocked: n.mocked,
              errorCode: n.errorCode,
              errorMessage: n.errorMessage,
              metadata: (n.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
              startedAt: n.startedAt,
              finishedAt: n.finishedAt,
              durationMs: n.durationMs,
            })),
          });
        }

        // Preserve CANCELLED if a concurrent cancel request won the race.
        const current = await tx.simulationRun.findUnique({
          where: { id: run.id },
          select: { status: true },
        });
        const finalStatus = current?.status === "CANCELLED" ? "CANCELLED" : outcome.status;

        return tx.simulationRun.update({
          where: { id: run.id },
          data: {
            status: finalStatus,
            errorCode: outcome.errorCode,
            errorMessage: outcome.errorMessage,
            totalNodes: outcome.totalNodes,
            completedNodes: outcome.completedNodes,
            failedNodes: outcome.failedNodes,
            skippedNodes: outcome.skippedNodes,
            unsupportedNodes: outcome.unsupportedNodes,
            traceEvents: outcome.traceEvents as unknown as Prisma.InputJsonValue,
            warnings: outcome.warnings as unknown as Prisma.InputJsonValue,
            finishedAt: outcome.finishedAt,
            durationMs: outcome.durationMs,
          },
          include: {
            nodeResults: { orderBy: [{ executionOrder: "asc" }] },
          },
        });
      });

      return this.toDetailDto(persisted);
    } finally {
      this.cancelledIds.delete(run.id);
      const remaining = (this.activeByWorkspace.get(workspaceId) ?? 1) - 1;
      if (remaining <= 0) this.activeByWorkspace.delete(workspaceId);
      else this.activeByWorkspace.set(workspaceId, remaining);
    }
  }

  async listByWorkflow(
    workspaceId: string,
    workflowId: string,
    query: ListSimulationsQueryDto,
  ): Promise<{ items: SimulationRunSummaryDto[]; pageInfo: { hasMore: boolean; nextCursor: string | null } }> {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workflow) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found.");
    }

    const cursorPayload = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.prisma.simulationRun.findMany({
      where: {
        workspaceId,
        workflowId,
        ...(query.status ? { status: query.status } : {}),
        ...(cursorPayload
          ? {
              OR: [
                { startedAt: { lt: new Date(cursorPayload.ts) } },
                { startedAt: new Date(cursorPayload.ts), id: { lt: cursorPayload.id } },
              ],
            }
          : {}),
      },
      take: query.limit + 1,
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    });

    const hasMore = rows.length > query.limit;
    const sliced = hasMore ? rows.slice(0, query.limit) : rows;
    const last = sliced[sliced.length - 1];

    return {
      items: sliced.map((r) => this.toSummaryDto(r)),
      pageInfo: {
        hasMore,
        nextCursor: hasMore && last ? encodeCursor({ id: last.id, ts: last.startedAt.toISOString() }) : null,
      },
    };
  }

  async getById(workspaceId: string, simulationId: string): Promise<SimulationRunDetailDto> {
    const run = await this.prisma.simulationRun.findFirst({
      where: { id: simulationId, workspaceId },
      include: { nodeResults: { orderBy: [{ executionOrder: "asc" }] } },
    });
    if (!run) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "SIMULATION_NOT_FOUND", "Simulation run not found.");
    }
    return this.toDetailDto(run);
  }

  async getNodeResults(workspaceId: string, simulationId: string): Promise<{ items: SimulationNodeResultDto[] }> {
    const run = await this.prisma.simulationRun.findFirst({
      where: { id: simulationId, workspaceId },
      select: { id: true },
    });
    if (!run) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "SIMULATION_NOT_FOUND", "Simulation run not found.");
    }
    const nodes = await this.prisma.simulationNodeResult.findMany({
      where: { simulationRunId: simulationId },
      orderBy: [{ executionOrder: "asc" }],
    });
    return { items: nodes.map((n) => this.toNodeDto(n)) };
  }

  async cancelSimulation(workspaceId: string, simulationId: string): Promise<SimulationRunSummaryDto> {
    const run = await this.prisma.simulationRun.findFirst({
      where: { id: simulationId, workspaceId },
    });
    if (!run) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "SIMULATION_NOT_FOUND", "Simulation run not found.");
    }
    if (run.status === "COMPLETED" || run.status === "FAILED" || run.status === "CANCELLED") {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        "SIMULATION_ALREADY_TERMINAL",
        `Simulation is already in terminal state "${run.status}".`,
      );
    }

    this.cancelledIds.add(simulationId);
    const updated = await this.prisma.simulationRun.update({
      where: { id: simulationId },
      data: {
        status: "CANCELLED",
        cancelRequestedAt: new Date(),
        finishedAt: new Date(),
        durationMs: Math.max(0, Date.now() - run.startedAt.getTime()),
      },
    });
    return this.toSummaryDto(updated);
  }

  private toSummaryDto(r: {
    id: string;
    workspaceId: string;
    workflowId: string;
    workflowVersionId: string;
    requestedById: string | null;
    status: SimulationRunSummaryDto["status"];
    totalNodes: number;
    completedNodes: number;
    failedNodes: number;
    skippedNodes: number;
    unsupportedNodes: number;
    errorCode: string | null;
    errorMessage: string | null;
    startedAt: Date;
    finishedAt: Date | null;
    durationMs: number | null;
  }): SimulationRunSummaryDto {
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      workflowId: r.workflowId,
      workflowVersionId: r.workflowVersionId,
      requestedById: r.requestedById,
      status: r.status,
      totalNodes: r.totalNodes,
      completedNodes: r.completedNodes,
      failedNodes: r.failedNodes,
      skippedNodes: r.skippedNodes,
      unsupportedNodes: r.unsupportedNodes,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      durationMs: r.durationMs,
    };
  }

  private toNodeDto(n: {
    id: string;
    nodeId: string;
    nodeType: string;
    nodeVersion: number;
    executionOrder: number;
    status: SimulationNodeResultDto["status"];
    inputRefs: Prisma.JsonValue | null;
    output: Prisma.JsonValue | null;
    outputTruncated: boolean;
    activeHandles: string[];
    selectedBranch: string | null;
    skipReason: string | null;
    simulatedDelayMs: number | null;
    mocked: boolean;
    errorCode: string | null;
    errorMessage: string | null;
    metadata: Prisma.JsonValue | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    durationMs: number | null;
  }): SimulationNodeResultDto {
    return {
      id: n.id,
      nodeId: n.nodeId,
      nodeType: n.nodeType,
      nodeVersion: n.nodeVersion,
      executionOrder: n.executionOrder,
      status: n.status,
      inputRefs: (n.inputRefs ?? null) as Record<string, unknown> | null,
      output: n.output ?? null,
      outputTruncated: n.outputTruncated,
      activeHandles: n.activeHandles,
      selectedBranch: n.selectedBranch,
      skipReason: n.skipReason,
      simulatedDelayMs: n.simulatedDelayMs,
      mocked: n.mocked,
      errorCode: n.errorCode,
      errorMessage: n.errorMessage,
      metadata: (n.metadata ?? null) as Record<string, unknown> | null,
      startedAt: n.startedAt ? n.startedAt.toISOString() : null,
      finishedAt: n.finishedAt ? n.finishedAt.toISOString() : null,
      durationMs: n.durationMs,
    };
  }

  private toDetailDto(
    r: Parameters<SimulationsService["toSummaryDto"]>[0] & {
      triggerInput: Prisma.JsonValue;
      fixturesSummary: Prisma.JsonValue;
      options: Prisma.JsonValue;
      traceEvents: Prisma.JsonValue;
      warnings: Prisma.JsonValue;
      nodeResults: Array<Parameters<SimulationsService["toNodeDto"]>[0]>;
    },
  ): SimulationRunDetailDto {
    return {
      ...this.toSummaryDto(r),
      triggerInput: (r.triggerInput ?? {}) as Record<string, unknown>,
      fixturesSummary: (r.fixturesSummary ?? []) as Array<{ nodeId: string; status: number }>,
      options: (r.options ?? { failFast: false, strictExpressions: true }) as SimulationOptionsInput,
      warnings: (r.warnings ?? []) as unknown as SimulationWarningDto[],
      traceEvents: (r.traceEvents ?? []) as unknown as SimulationTraceEvent[],
      nodeResults: r.nodeResults.map((n) => this.toNodeDto(n)),
    };
  }
}
