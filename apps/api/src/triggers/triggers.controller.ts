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
  createScheduleTriggerSchema,
  createWebhookTriggerSchema,
  listDeliveriesQuerySchema,
  updateTriggerSchema,
} from "./triggers.dto";
import { TriggersService } from "./triggers.service";

@ApiTags("triggers")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller()
export class TriggersController {
  constructor(
    @Inject(TriggersService) private readonly triggersService: TriggersService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
  ) {}

  @Post("workflows/:workflowId/triggers/webhook")
  @ApiOperation({ summary: "Create a webhook trigger (returns webhookSecret once)" })
  async createWebhook(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("workflowId") rawWorkflowId: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, rawWorkflowId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(createWebhookTriggerSchema, body);
    return this.triggersService.createWebhookTrigger(ctx.workspaceId, workflowId, user.id, dto);
  }

  @Post("workflows/:workflowId/triggers/schedule")
  @ApiOperation({ summary: "Create a scheduled cron trigger with explicit IANA timezone" })
  async createSchedule(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("workflowId") rawWorkflowId: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, rawWorkflowId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(createScheduleTriggerSchema, body);
    return this.triggersService.createScheduleTrigger(ctx.workspaceId, workflowId, user.id, dto);
  }

  @Get("workflows/:workflowId/triggers")
  @ApiOperation({ summary: "List triggers for a workflow (never exposes secrets)" })
  async listByWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("workflowId") rawWorkflowId: string,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, rawWorkflowId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.triggersService.listByWorkflow(ctx.workspaceId, workflowId);
  }

  @Get("triggers/:id")
  @ApiOperation({ summary: "Get safe metadata for a trigger" })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.triggersService.getById(ctx.workspaceId, id);
  }

  @Patch("triggers/:id")
  @ApiOperation({ summary: "Update trigger configuration (does not affect running executions)" })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
    @Body() body: unknown,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(updateTriggerSchema, body);
    return this.triggersService.update(ctx.workspaceId, id, dto);
  }

  @Post("triggers/:id/enable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Enable a trigger after re-validating its workflow version" })
  async enable(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    return this.triggersService.setEnabled(ctx.workspaceId, id, true);
  }

  @Post("triggers/:id/disable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Disable a trigger immediately" })
  async disable(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    return this.triggersService.setEnabled(ctx.workspaceId, id, false);
  }

  @Post("triggers/:id/rotate-secret")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate webhook signing secret (returns new secret once)" })
  async rotateSecret(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    return this.triggersService.rotateWebhookSecret(ctx.workspaceId, id);
  }

  @Delete("triggers/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Soft-delete a trigger and preserve delivery/execution history" })
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
  ): Promise<void> {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    await this.triggersService.softDelete(ctx.workspaceId, id);
  }

  @Get("triggers/:id/deliveries")
  @ApiOperation({ summary: "Inspect redacted webhook delivery history for a trigger" })
  async listDeliveries(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") rawId: string,
    @Query() query: unknown,
  ) {
    const id = parseWithZod(uuidParamSchema, rawId);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listDeliveriesQuerySchema, query);
    return this.triggersService.listDeliveries(ctx.workspaceId, id, dto);
  }
}
