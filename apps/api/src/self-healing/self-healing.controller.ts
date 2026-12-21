import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { diagnoseExecutionRequestSchema } from "@flowforge/shared";
import { AuthGuard } from "../auth/auth.guard";
import { AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { parseWithZod, uuidParamSchema } from "../common/zod-validation.pipe";
import {
  WORKSPACE_ID_HEADER,
  WorkspaceContextService,
} from "../workspaces/workspace-context.service";
import { SelfHealingService } from "./self-healing.service";

@ApiTags("ai")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller("ai/executions")
export class SelfHealingController {
  constructor(
    @Inject(SelfHealingService) private readonly selfHealing: SelfHealingService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
  ) {}

  @Post(":executionId/diagnose")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Diagnose a failed/cancelled execution and return a non-applied, validated repair proposal when appropriate",
  })
  async diagnose(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Param("executionId") executionIdParam: string,
    @Body() body: unknown,
  ) {
    const executionId = parseWithZod(uuidParamSchema, executionIdParam);
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(diagnoseExecutionRequestSchema, body);
    return this.selfHealing.diagnoseExecution(user.id, ctx.workspaceId, executionId, dto);
  }
}
