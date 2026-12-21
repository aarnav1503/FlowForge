import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { WorkflowDiffResponseDto } from "@flowforge/shared";
import { AppHttpException } from "../common/app-error";
import { PrismaService } from "../prisma/prisma.service";
import { diffWorkflowVersions } from "./graph-diff";

const MAX_DIFF_GRAPH_BYTES = 1024 * 1024; // 1 MB safety bound per snapshot

@Injectable()
export class WorkflowDiffService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async compareVersions(
    workspaceId: string,
    workflowId: string,
    fromVersionId: string,
    toVersionId: string,
  ): Promise<WorkflowDiffResponseDto> {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workflow) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found.");
    }

    const [fromVer, toVer] = await Promise.all([
      this.prisma.workflowVersion.findFirst({
        where: { id: fromVersionId, workflowId, workflow: { workspaceId } },
        select: {
          id: true,
          workflowId: true,
          versionNumber: true,
          snapshotName: true,
          schemaVersion: true,
          label: true,
          changeDescription: true,
          graphHash: true,
          graphJson: true,
          createdAt: true,
        },
      }),
      this.prisma.workflowVersion.findFirst({
        where: { id: toVersionId, workflowId, workflow: { workspaceId } },
        select: {
          id: true,
          workflowId: true,
          versionNumber: true,
          snapshotName: true,
          schemaVersion: true,
          label: true,
          changeDescription: true,
          graphHash: true,
          graphJson: true,
          createdAt: true,
        },
      }),
    ]);

    if (!fromVer || !toVer) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "VERSION_NOT_FOUND",
        "One or both workflow versions were not found for this workflow.",
      );
    }

    const fromBytes = Buffer.byteLength(JSON.stringify(fromVer.graphJson), "utf8");
    const toBytes = Buffer.byteLength(JSON.stringify(toVer.graphJson), "utf8");
    if (fromBytes > MAX_DIFF_GRAPH_BYTES || toBytes > MAX_DIFF_GRAPH_BYTES) {
      throw new AppHttpException(
        HttpStatus.PAYLOAD_TOO_LARGE,
        "DIFF_PAYLOAD_TOO_LARGE",
        `Workflow snapshot exceeds maximum diff size of ${MAX_DIFF_GRAPH_BYTES} bytes.`,
      );
    }

    return diffWorkflowVersions(fromVer, toVer);
  }
}
