import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { aiGenerationRequestSchema } from "@flowforge/shared";
import { AuthGuard } from "../auth/auth.guard";
import { AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { parseWithZod } from "../common/zod-validation.pipe";
import {
  WORKSPACE_ID_HEADER,
  WorkspaceContextService,
} from "../workspaces/workspace-context.service";
import { AiGenerationService } from "./ai-generation.service";

@ApiTags("ai")
@ApiBearerAuth()
@ApiHeader({
  name: WORKSPACE_ID_HEADER,
  required: false,
  description: "Optional workspace UUID (defaults to user's personal workspace).",
})
@UseGuards(AuthGuard)
@Controller("ai/workflows")
export class AiGenerationController {
  constructor(
    @Inject(AiGenerationService) private readonly aiGeneration: AiGenerationService,
    @Inject(WorkspaceContextService) private readonly workspaceContext: WorkspaceContextService,
  ) {}

  @Post("generate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Generate a validated, non-persisted draft workflow proposal from natural language",
  })
  async generate(
    @CurrentUser() user: AuthenticatedUser,
    @Headers(WORKSPACE_ID_HEADER) workspaceHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const ctx = await this.workspaceContext.resolve(user.id, workspaceHeader, "EDITOR");
    const dto = parseWithZod(aiGenerationRequestSchema, body);
    return this.aiGeneration.generateProposal(user.id, ctx.workspaceId, dto);
  }
}
