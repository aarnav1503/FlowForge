import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { WorkspaceRole } from "@prisma/client";
import { AppHttpException } from "../common/app-error";
import { parseWithZod, uuidParamSchema } from "../common/zod-validation.pipe";
import { PrismaService } from "../prisma/prisma.service";

export const WORKSPACE_ID_HEADER = "x-workspace-id";

const ROLE_ORDER: Record<WorkspaceRole, number> = {
  VIEWER: 1,
  EDITOR: 2,
  ADMIN: 3,
  OWNER: 4,
};

export interface ResolvedWorkspaceContext {
  workspaceId: string;
  role: WorkspaceRole;
}

@Injectable()
export class WorkspaceContextService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * Resolves the caller's active workspace and enforces membership + minimum role.
   * Never trusts a client-supplied X-Workspace-Id without checking workspace_members.
   */
  async resolve(
    userId: string,
    requestedWorkspaceId?: string,
    minimumRole: WorkspaceRole = "VIEWER",
  ): Promise<ResolvedWorkspaceContext> {
    if (requestedWorkspaceId !== undefined && requestedWorkspaceId.trim() !== "") {
      const workspaceId = parseWithZod(
        uuidParamSchema,
        requestedWorkspaceId.trim(),
        "INVALID_WORKSPACE_ID",
        "X-Workspace-Id header must be a valid UUID.",
      );

      const membership = await this.prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId, userId },
        },
        select: { workspaceId: true, role: true },
      });

      if (!membership) {
        throw new AppHttpException(
          HttpStatus.FORBIDDEN,
          "WORKSPACE_ACCESS_DENIED",
          "You do not have access to the requested workspace.",
        );
      }

      this.assertMinimumRole(membership.role, minimumRole);
      return membership;
    }

    // Default to the user's personal workspace, or earliest accessible workspace.
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      select: {
        workspaceId: true,
        role: true,
        workspace: { select: { isPersonal: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    const selected = memberships.find((m) => m.workspace.isPersonal) ?? memberships[0];
    if (!selected) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        "WORKSPACE_ACCESS_DENIED",
        "User does not belong to any accessible workspace.",
      );
    }

    this.assertMinimumRole(selected.role, minimumRole);
    return { workspaceId: selected.workspaceId, role: selected.role };
  }

  private assertMinimumRole(actual: WorkspaceRole, minimum: WorkspaceRole): void {
    if (ROLE_ORDER[actual] < ROLE_ORDER[minimum]) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        `This operation requires at least "${minimum}" role in the workspace.`,
      );
    }
  }
}
