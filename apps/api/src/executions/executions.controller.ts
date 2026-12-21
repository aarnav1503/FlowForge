import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { AuthRequest, AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { parseWithZod, uuidParamSchema } from "../common/zod-validation.pipe";
import {
  WORKSPACE_ID_HEADER,
  WorkspaceContextService,
} from "../workspaces/workspace-context.service";
import {
  executeWorkflowSchema,
  listExecutionEventsQuerySchema,
  listExecutionLogsQuerySchema,
  listExecutionsQuerySchema,
} from "./executions.dto";
import { ExecutionsService } from "./executions.service";
import { ExecutionEventsService } from "../realtime/execution-events.service";

@ApiTags("executions")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller()
export class ExecutionsController {
  constructor(
    @Inject(ExecutionsService) private readonly executionsService: ExecutionsService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
    @Inject(ExecutionEventsService) private readonly eventsService: ExecutionEventsService,
  ) {}

  @Post("workflows/:id/execute")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Snapshot draft workflow and enqueue a live execution" })
  async executeWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(executeWorkflowSchema, body);
    const correlationId = req.correlationId ?? "unknown";
    return this.executionsService.startExecution(
      ctx.workspaceId,
      workflowId,
      user.id,
      correlationId,
      dto,
    );
  }

  @Get("workflows/:id/executions")
  @ApiOperation({ summary: "List executions for a specific workflow" })
  async listByWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listExecutionsQuerySchema, query);
    return this.executionsService.list(ctx.workspaceId, dto, workflowId);
  }

  @Get("executions")
  @ApiOperation({ summary: "List executions across the active workspace" })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Query() query: unknown,
  ) {
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listExecutionsQuerySchema, query);
    return this.executionsService.list(ctx.workspaceId, dto);
  }

  @Get("executions/:id")
  @ApiOperation({ summary: "Get execution details and node execution records" })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.executionsService.getById(ctx.workspaceId, executionId);
  }

  @Get("executions/:id/nodes/:nodeId")
  @ApiOperation({ summary: "Get all attempts for a specific node within an execution" })
  async getNodeExecution(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Param("nodeId") nodeId: string,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.executionsService.getNodeExecutionDetails(ctx.workspaceId, executionId, nodeId);
  }

  @Get("executions/:id/logs")
  @ApiOperation({ summary: "Retrieve structured, redacted execution logs" })
  async getLogs(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listExecutionLogsQuerySchema, query);
    return this.executionsService.getLogs(ctx.workspaceId, executionId, dto);
  }

  @Get("executions/:id/events")
  @ApiOperation({ summary: "Retrieve ordered durable execution event timeline (cursor replay)" })
  async getEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listExecutionEventsQuerySchema, query);
    return this.eventsService.listEvents(ctx.workspaceId, executionId, dto);
  }

  @Get("executions/:id/progress")
  @ApiOperation({ summary: "Get exact node-state execution progress summary" })
  async getProgress(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.eventsService.getProgress(ctx.workspaceId, executionId);
  }

  @Post("executions/:id/cancel")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Cancel a queued, waiting, or running execution" })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const executionId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    return this.executionsService.cancel(ctx.workspaceId, executionId, user.id);
  }
}
