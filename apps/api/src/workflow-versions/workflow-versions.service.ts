import { createHash } from "node:crypto";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type {
  RestoreVersionRequestDto,
  RestoreVersionResponseDto,
  WorkflowDiffResponseDto,
} from "@flowforge/shared";
import { canonicalizeJson, validateWorkflowGraph } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { NodesService } from "../nodes/nodes.service";
import { PrismaService } from "../prisma/prisma.service";
import { WorkflowDiffService } from "./workflow-diff.service";

@Injectable()
export class WorkflowVersionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WorkflowDiffService) private readonly diffService: WorkflowDiffService,
    @Inject(NodesService) private readonly nodesService: NodesService,
  ) {}

  async compare(
    workspaceId: string,
    workflowId: string,
    fromVersionId: string,
    toVersionId: string,
  ): Promise<WorkflowDiffResponseDto> {
    return this.diffService.compareVersions(workspaceId, workflowId, fromVersionId, toVersionId);
  }

  /**
   * Restores a historical immutable WorkflowVersion safely:
   * - Never mutates, deletes, or rewrites any historical version.
   * - Enforces optimistic concurrency (`expectedRevision`) under a row lock (`FOR UPDATE`).
   * - Re-validates the historical snapshot against current canonical schemas & node manifests.
   * - Allocates a new monotonically increasing version number (`source = "RESTORE"`).
   * - Updates `activeVersionId` and `draftGraph` transactionally.
   * - Never automatically executes the restored workflow.
   */
  async restoreVersion(
    workspaceId: string,
    workflowId: string,
    sourceVersionId: string,
    userId: string,
    dto: RestoreVersionRequestDto,
  ): Promise<RestoreVersionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          name: string;
          draft_revision: number;
          latest_version_number: number;
        }>
      >`
        SELECT id, name, draft_revision, latest_version_number
        FROM workflows
        WHERE id = ${workflowId}::uuid
          AND workspace_id = ${workspaceId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `;

      const workflow = lockedRows[0];
      if (!workflow) {
        throw new AppHttpException(HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found.");
      }

      if (workflow.draft_revision !== dto.expectedRevision) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          "DRAFT_REVISION_CONFLICT",
          "Workflow has been modified by another request. Reload and retry restore with the latest revision.",
          { currentRevision: workflow.draft_revision },
        );
      }

      const sourceVersion = await tx.workflowVersion.findFirst({
        where: {
          id: sourceVersionId,
          workflowId,
          workflow: { workspaceId },
        },
        select: {
          id: true,
          versionNumber: true,
          schemaVersion: true,
          graphJson: true,
        },
      });
      if (!sourceVersion) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          "VERSION_NOT_FOUND",
          "Historical workflow version not found for this workflow.",
        );
      }

      // Re-validate the historical snapshot strictly without silently rewriting it.
      const graphValidation = validateWorkflowGraph(sourceVersion.graphJson, {
        mode: "draft",
        knownNodes: this.nodesService.getKnownNodePortSpecs(),
      });
      const validationErrors: Array<{ code: string; message: string; nodeId?: string }> =
        graphValidation.errors.map((e) => ({
          code: e.code,
          message: e.message,
          nodeId: e.nodeId,
        }));

      const registry = this.nodesService.getRegistry();
      const rawNodes = (sourceVersion.graphJson as { nodes?: unknown[] })?.nodes;
      if (Array.isArray(rawNodes)) {
        for (const rawNode of rawNodes) {
          if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) continue;
          const n = rawNode as Record<string, unknown>;
          const nodeId = typeof n.id === "string" ? n.id : undefined;
          const nodeType = typeof n.type === "string" ? n.type : "";
          const nodeVersion = typeof n.version === "number" ? n.version : 1;
          if (!registry.hasType(nodeType)) {
            validationErrors.push({
              code: "NODE_TYPE_NOT_FOUND",
              nodeId,
              message: `Historical node type "${nodeType}" is no longer supported.`,
            });
            continue;
          }
          const cfgCheck = registry.validateNodeConfig(nodeType, nodeVersion, n.config ?? {});
          if (!cfgCheck.valid) {
            for (const err of cfgCheck.errors) {
              validationErrors.push({
                code: err.code,
                nodeId,
                message: err.message,
              });
            }
          }
        }
      }

      if (validationErrors.length > 0) {
        throw new AppHttpException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "RESTORE_VALIDATION_FAILED",
          "Historical workflow version cannot be restored because it fails current canonical validation.",
          { errors: validationErrors.slice(0, 50) },
        );
      }

      const nextVersionNumber = workflow.latest_version_number + 1;
      const graphHash = createHash("sha256")
        .update(canonicalizeJson(sourceVersion.graphJson))
        .digest("hex");

      const newVersion = await tx.workflowVersion.create({
        data: {
          workflowId: workflow.id,
          versionNumber: nextVersionNumber,
          label: dto.label ?? `Restored from v${sourceVersion.versionNumber}`,
          changeDescription:
            dto.reason ?? `Restored workflow snapshot from version v${sourceVersion.versionNumber}.`,
          source: "RESTORE",
          restoredFromVersionId: sourceVersion.id,
          snapshotName: workflow.name,
          graphJson: sourceVersion.graphJson as Prisma.InputJsonValue,
          graphHash,
          schemaVersion: sourceVersion.schemaVersion,
          createdById: userId,
        },
        include: {
          createdBy: { select: { id: true, displayName: true } },
        },
      });

      const updatedWorkflow = await tx.workflow.update({
        where: { id: workflow.id },
        data: {
          draftGraph: sourceVersion.graphJson as Prisma.InputJsonValue,
          schemaVersion: sourceVersion.schemaVersion,
          draftRevision: workflow.draft_revision + 1,
          latestVersionNumber: nextVersionNumber,
          activeVersionId: newVersion.id,
        },
        select: {
          id: true,
          draftRevision: true,
          activeVersionId: true,
          latestVersionNumber: true,
          updatedAt: true,
        },
      });

      return {
        restoredFromVersionId: sourceVersion.id,
        restoredFromVersionNumber: sourceVersion.versionNumber,
        newVersion: {
          id: newVersion.id,
          workflowId: newVersion.workflowId,
          versionNumber: newVersion.versionNumber,
          label: newVersion.label,
          changeDescription: newVersion.changeDescription,
          source: newVersion.source,
          restoredFromVersionId: newVersion.restoredFromVersionId,
          snapshotName: newVersion.snapshotName,
          graphJson: newVersion.graphJson,
          graphHash: newVersion.graphHash,
          schemaVersion: newVersion.schemaVersion,
          createdById: newVersion.createdById,
          createdBy: newVersion.createdBy
            ? { id: newVersion.createdBy.id, displayName: newVersion.createdBy.displayName }
            : null,
          isActive: true,
          createdAt: newVersion.createdAt.toISOString(),
        },
        workflow: {
          id: updatedWorkflow.id,
          draftRevision: updatedWorkflow.draftRevision,
          activeVersionId: updatedWorkflow.activeVersionId!,
          latestVersionNumber: updatedWorkflow.latestVersionNumber,
          updatedAt: updatedWorkflow.updatedAt.toISOString(),
        },
      };
    });
  }
}
