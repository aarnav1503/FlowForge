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
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  listSimulationsQuerySchema,
  simulationStartSchema,
} from "@flowforge/shared";
import { AuthGuard } from "../auth/auth.guard";
import { AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { parseWithZod, uuidParamSchema } from "../common/zod-validation.pipe";
import {
  WORKSPACE_ID_HEADER,
  WorkspaceContextService,
} from "../workspaces/workspace-context.service";
import { SimulationsService } from "./simulations.service";

@ApiTags("simulations")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller()
export class SimulationsController {
  constructor(
    @Inject(SimulationsService) private readonly simulations: SimulationsService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
  ) {}

  @Post("workflows/:id/simulate")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Simulate a workflow against an immutable WorkflowVersion snapshot" })
  async simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(simulationStartSchema, body);
    return this.simulations.startSimulation(ctx.workspaceId, workflowId, user.id, dto);
  }

  @Get("workflows/:id/simulations")
  @ApiOperation({ summary: "List simulation run history for a workflow" })
  async listByWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const workflowId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    const dto = parseWithZod(listSimulationsQuerySchema, query);
    return this.simulations.listByWorkflow(ctx.workspaceId, workflowId, dto);
  }

  @Get("simulations/:id")
  @ApiOperation({ summary: "Get full simulation run details, trace events, warnings, and node results" })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const simulationId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.simulations.getById(ctx.workspaceId, simulationId);
  }

  @Get("simulations/:id/nodes")
  @ApiOperation({ summary: "Get ordered per-node simulation results for a simulation run" })
  async getNodes(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const simulationId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "VIEWER");
    return this.simulations.getNodeResults(ctx.workspaceId, simulationId);
  }

  @Post("simulations/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cancel an active simulation run" })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("id") id: string,
  ) {
    const simulationId = parseWithZod(uuidParamSchema, id);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    return this.simulations.cancelSimulation(ctx.workspaceId, simulationId);
  }
}
