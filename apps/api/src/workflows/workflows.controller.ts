import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { parseWithZod, uuidParamSchema } from "../common/zod-validation.pipe";
import {
  WORKSPACE_ID_HEADER,
  WorkspaceContextService,
} from "../workspaces/workspace-context.service";
import {
  compareVersionsQuerySchema,
  restoreVersionRequestSchema,
} from "@flowforge/shared";
import { WorkflowVersionsService } from "../workflow-versions/workflow-versions.service";
import {
  createVersionSchema,
  createWorkflowSchema,
  listVersionsQuerySchema,
  listWorkflowsQuerySchema,
  updateWorkflowSchema,
  validateWorkflowRequestSchema,
} from "./workflows.dto";
import { WorkflowsService } from "./workflows.service";

@ApiTags("workflows")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller("workflows")
export class WorkflowsController {
  constructor(
    @Inject(WorkflowsService) private readonly workflowsService: WorkflowsService,
    @Inject(WorkflowVersionsService) private readonly versionsService: WorkflowVersionsService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
  ) {}

  // Declared before :id routes so NestJS matches /workflows/validate explicitly.
  @Post("validate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Validate a workflow graph without persisting changes" })
  validate(@Body() body: unknown) {
    const dto = parseWithZod(validateWorkflowRequestSchema, body);
    return this.workflowsService.validateGraph(dto.graph, dto.mode);
  }

  @Post()
  @ApiOperation({ summary: "Create a workflow inside the active workspace" })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(createWorkflowSchema, body);
    return this.workflowsService.create(ctx.workspaceId, user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: "List workflows in the active workspace with pagination and filters" })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Query() query: unknown,
  ) {
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listWorkflowsQuerySchema, query);
    return this.workflowsService.list(ctx.workspaceId, dto);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a workflow with its current draft graph and revision" })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.workflowsService.getById(ctx.workspaceId, workflowId);
  }

  @Patch(":id")
  @ApiOperation({
    summary: "Update workflow metadata or draft graph with optimistic concurrency",
  })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(updateWorkflowSchema, body);
    return this.workflowsService.update(ctx.workspaceId, workflowId, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Soft-delete a workflow while preserving version history" })
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    await this.workflowsService.softDelete(ctx.workspaceId, workflowId);
  }

  @Post(":id/versions")
  @ApiOperation({ summary: "Create an immutable workflow version snapshot from the current draft" })
  async createVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(createVersionSchema, body);
    return this.workflowsService.createVersionSnapshot(ctx.workspaceId, workflowId, user.id, dto);
  }

  @Get(":id/versions")
  @ApiOperation({ summary: "List immutable version snapshots for a workflow" })
  async listVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listVersionsQuerySchema, query);
    return this.workflowsService.listVersions(ctx.workspaceId, workflowId, dto);
  }

  // Declared before :versionId so NestJS matches /versions/compare deterministically.
  @Get(":id/versions/compare")
  @ApiOperation({ summary: "Compare two immutable workflow version snapshots deterministically" })
  async compareVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(compareVersionsQuerySchema, query);
    return this.versionsService.compare(ctx.workspaceId, workflowId, dto.from, dto.to);
  }

  @Post(":id/versions/:versionId/restore")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      "Restore a historical workflow version by creating a new immutable version (preserves history)",
  })
  async restoreVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Param("versionId") versionIdParam: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const versionId = parseWithZod(uuidParamSchema, versionIdParam);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(restoreVersionRequestSchema, body);
    return this.versionsService.restoreVersion(
      ctx.workspaceId,
      workflowId,
      versionId,
      user.id,
      dto,
    );
  }

  @Get(":id/versions/:versionId")
  @ApiOperation({ summary: "Retrieve an immutable workflow version snapshot" })
  async getVersionById(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Param("versionId") versionIdParam: string,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const versionId = parseWithZod(uuidParamSchema, versionIdParam);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.workflowsService.getVersionById(ctx.workspaceId, workflowId, versionId);
  }
}
