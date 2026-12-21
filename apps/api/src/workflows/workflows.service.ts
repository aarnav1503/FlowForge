import { createHash } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { Prisma, WorkflowVersionSource } from "@prisma/client";
import {
  canonicalizeJson,
  createEmptyWorkflowDefinition,
  validateWorkflowGraph,
  type WorkflowValidationResult,
} from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { NodesService } from "../nodes/nodes.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  CreateVersionDto,
  CreateWorkflowDto,
  DEFAULT_WORKFLOW_SCHEMA_VERSION,
  ListVersionsQueryDto,
  ListWorkflowsQueryDto,
  UpdateWorkflowDto,
} from "./workflows.dto";

interface CursorPayload {
  id: string;
  ts: string;
  v?: number;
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
      throw new Error("Invalid cursor structure");
    }
    return parsed as CursorPayload;
  } catch {
    throw new AppHttpException(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Invalid pagination cursor.");
  }
}

function computeGraphHash(graph: unknown): string {
  return createHash("sha256").update(canonicalizeJson(graph)).digest("hex");
}

@Injectable()
export class WorkflowsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(NodesService) private readonly nodesService?: NodesService,
  ) {}

  validateGraph(graph: unknown, mode: "draft" | "execute" = "draft"): WorkflowValidationResult {
    const knownNodes = this.nodesService?.getKnownNodePortSpecs();
    return validateWorkflowGraph(graph, { mode, knownNodes });
  }

  private assertValidGraph(graph: unknown, mode: "draft" | "execute" = "draft"): void {
    const result = this.validateGraph(graph, mode);
    if (!result.valid) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        "WORKFLOW_VALIDATION_FAILED",
        "Workflow graph failed validation.",
        result.errors,
      );
    }
  }

  async create(workspaceId: string, userId: string, dto: CreateWorkflowDto) {
    const draftGraph =
      dto.draftGraph !== undefined ? dto.draftGraph : createEmptyWorkflowDefinition();
    this.assertValidGraph(draftGraph, "draft");

    return this.prisma.workflow.create({
      data: {
        workspaceId,
        createdById: userId,
        name: dto.name,
        description: dto.description ?? null,
        status: "DRAFT",
        schemaVersion: DEFAULT_WORKFLOW_SCHEMA_VERSION,
        draftGraph: draftGraph as Prisma.InputJsonValue,
        draftRevision: 1,
        latestVersionNumber: 0,
      },
      select: {
        id: true,
        workspaceId: true,
        createdById: true,
        name: true,
        description: true,
        status: true,
        schemaVersion: true,
        draftGraph: true,
        draftRevision: true,
        activeVersionId: true,
        latestVersionNumber: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async list(workspaceId: string, query: ListWorkflowsQueryDto) {
    const cursorPayload = query.cursor ? decodeCursor(query.cursor) : undefined;
    const where: Prisma.WorkflowWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? { name: { contains: query.search, mode: "insensitive" } }
        : {}),
      ...(cursorPayload
        ? {
            OR: [
              { updatedAt: { lt: new Date(cursorPayload.ts) } },
              {
                updatedAt: new Date(cursorPayload.ts),
                id: { lt: cursorPayload.id },
              },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.workflow.findMany({
      where,
      take: query.limit + 1,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        workspaceId: true,
        createdById: true,
        name: true,
        description: true,
        status: true,
        schemaVersion: true,
        draftRevision: true,
        activeVersionId: true,
        latestVersionNumber: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const lastItem = items[items.length - 1];

    return {
      items,
      pageInfo: {
        hasMore,
        nextCursor:
          hasMore && lastItem
            ? encodeCursor({ id: lastItem.id, ts: lastItem.updatedAt.toISOString() })
            : null,
      },
    };
  }

  async getById(workspaceId: string, workflowId: string) {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: {
        id: true,
        workspaceId: true,
        createdById: true,
        name: true,
        description: true,
        status: true,
        schemaVersion: true,
        draftGraph: true,
        draftRevision: true,
        activeVersionId: true,
        latestVersionNumber: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!workflow) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "WORKFLOW_NOT_FOUND",
        "Workflow not found.",
      );
    }

    return workflow;
  }

  async update(workspaceId: string, workflowId: string, dto: UpdateWorkflowDto) {
    if (dto.draftGraph !== undefined) {
      this.assertValidGraph(dto.draftGraph, "draft");
    }

    const updateData: Prisma.WorkflowUpdateManyMutationInput = {
      draftRevision: { increment: 1 },
    };
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.status !== undefined) updateData.status = dto.status;
    if (dto.draftGraph !== undefined) {
      updateData.draftGraph = dto.draftGraph as Prisma.InputJsonValue;
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        select: { id: true, draftRevision: true },
      });

      if (!existing) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          "WORKFLOW_NOT_FOUND",
          "Workflow not found.",
        );
      }

      const updated = await tx.workflow.updateMany({
        where: {
          id: workflowId,
          workspaceId,
          deletedAt: null,
          draftRevision: dto.expectedRevision,
        },
        data: updateData,
      });

      if (updated.count !== 1) {
        const latest = await tx.workflow.findFirst({
          where: { id: workflowId, workspaceId, deletedAt: null },
          select: { draftRevision: true },
        });
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          "DRAFT_REVISION_CONFLICT",
          "Workflow has been modified by another request. Reload and retry with the latest revision.",
          { currentRevision: latest?.draftRevision ?? existing.draftRevision },
        );
      }

      return tx.workflow.findFirstOrThrow({
        where: { id: workflowId, workspaceId, deletedAt: null },
        select: {
          id: true,
          workspaceId: true,
          createdById: true,
          name: true,
          description: true,
          status: true,
          schemaVersion: true,
          draftGraph: true,
          draftRevision: true,
          activeVersionId: true,
          latestVersionNumber: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });
  }

  /**
   * Soft-deletes a workflow so immutable historical WorkflowVersion records remain preserved.
   */
  async softDelete(workspaceId: string, workflowId: string): Promise<void> {
    const result = await this.prisma.workflow.updateMany({
      where: { id: workflowId, workspaceId, deletedAt: null },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    });

    if (result.count !== 1) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "WORKFLOW_NOT_FOUND",
        "Workflow not found.",
      );
    }
  }

  /**
   * Creates an immutable workflow version snapshot inside a transaction using row locking
   * to guarantee strictly monotonic version numbers per workflow.
   */
  async createVersionSnapshot(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: CreateVersionDto = undefined,
    source: WorkflowVersionSource = "MANUAL_SAVE",
    txClient?: Prisma.TransactionClient,
  ) {
    const run = async (tx: Prisma.TransactionClient) => {
      // Lock the workflow row to serialize concurrent snapshot version allocations.
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          name: string;
          schema_version: string;
          draft_graph: unknown;
          latest_version_number: number;
        }>
      >`
        SELECT id, name, schema_version, draft_graph, latest_version_number
        FROM workflows
        WHERE id = ${workflowId}::uuid
          AND workspace_id = ${workspaceId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `;

      const workflow = lockedRows[0];
      if (!workflow) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          "WORKFLOW_NOT_FOUND",
          "Workflow not found.",
        );
      }

      const validationMode = source === "AUTO_SNAPSHOT_ON_EXECUTE" ? "execute" : "draft";
      this.assertValidGraph(workflow.draft_graph, validationMode);

      const nextVersionNumber = workflow.latest_version_number + 1;
      const graphHash = computeGraphHash(workflow.draft_graph);

      const version = await tx.workflowVersion.create({
        data: {
          workflowId: workflow.id,
          versionNumber: nextVersionNumber,
          label: dto?.label ?? null,
          changeDescription: dto?.changeDescription ?? null,
          source,
          snapshotName: workflow.name,
          graphJson: workflow.draft_graph as Prisma.InputJsonValue,
          graphHash,
          schemaVersion: workflow.schema_version,
          createdById: userId,
        },
        select: {
          id: true,
          workflowId: true,
          versionNumber: true,
          label: true,
          changeDescription: true,
          source: true,
          restoredFromVersionId: true,
          snapshotName: true,
          graphJson: true,
          graphHash: true,
          schemaVersion: true,
          createdById: true,
          createdAt: true,
        },
      });

      await tx.workflow.update({
        where: { id: workflow.id },
        data: { latestVersionNumber: nextVersionNumber },
      });

      return version;
    };

    return txClient ? run(txClient) : this.prisma.$transaction(run);
  }

  /**
   * Reusable helper reserved for Phase 4's execution engine: atomically snapshots
   * the current draft workflow before execution with strict execute-mode validation.
   */
  async createAutoSnapshotForExecution(
    workspaceId: string,
    workflowId: string,
    userId: string,
    txClient?: Prisma.TransactionClient,
  ) {
    return this.createVersionSnapshot(
      workspaceId,
      workflowId,
      userId,
      undefined,
      "AUTO_SNAPSHOT_ON_EXECUTE",
      txClient,
    );
  }

  async listVersions(workspaceId: string, workflowId: string, query: ListVersionsQueryDto) {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true, activeVersionId: true },
    });
    if (!workflow) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "WORKFLOW_NOT_FOUND",
        "Workflow not found.",
      );
    }

    const cursorPayload = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.prisma.workflowVersion.findMany({
      where: {
        workflowId,
        ...(cursorPayload
          ? typeof cursorPayload.v === "number"
            ? { versionNumber: { lt: cursorPayload.v } }
            : {
                OR: [
                  { createdAt: { lt: new Date(cursorPayload.ts) } },
                  {
                    createdAt: new Date(cursorPayload.ts),
                    id: { lt: cursorPayload.id },
                  },
                ],
              }
          : {}),
      },
      take: query.limit + 1,
      orderBy: [{ versionNumber: "desc" }],
      select: {
        id: true,
        workflowId: true,
        versionNumber: true,
        label: true,
        changeDescription: true,
        source: true,
        restoredFromVersionId: true,
        snapshotName: true,
        graphHash: true,
        schemaVersion: true,
        createdById: true,
        createdBy: { select: { id: true, displayName: true } },
        createdAt: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const sliced = hasMore ? rows.slice(0, query.limit) : rows;
    const items = sliced.map((r) => ({
      ...r,
      createdBy: r.createdBy ? { id: r.createdBy.id, displayName: r.createdBy.displayName } : null,
      isActive: workflow.activeVersionId === r.id,
    }));
    const lastItem = sliced[sliced.length - 1];

    return {
      items,
      pageInfo: {
        hasMore,
        nextCursor:
          hasMore && lastItem
            ? encodeCursor({
                id: lastItem.id,
                ts: lastItem.createdAt.toISOString(),
                v: lastItem.versionNumber,
              })
            : null,
      },
    };
  }

  async getVersionById(workspaceId: string, workflowId: string, versionId: string) {
    const version = await this.prisma.workflowVersion.findFirst({
      where: {
        id: versionId,
        workflowId,
        workflow: { workspaceId },
      },
      select: {
        id: true,
        workflowId: true,
        versionNumber: true,
        label: true,
        changeDescription: true,
        source: true,
        restoredFromVersionId: true,
        snapshotName: true,
        graphJson: true,
        graphHash: true,
        schemaVersion: true,
        createdById: true,
        createdBy: { select: { id: true, displayName: true } },
        workflow: { select: { activeVersionId: true } },
        createdAt: true,
      },
    });

    if (!version) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "VERSION_NOT_FOUND",
        "Workflow version not found.",
      );
    }

    const { workflow: wfRef, ...rest } = version;
    return {
      ...rest,
      createdBy: rest.createdBy
        ? { id: rest.createdBy.id, displayName: rest.createdBy.displayName }
        : null,
      isActive: wfRef.activeVersionId === rest.id,
    };
  }
}
