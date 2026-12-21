import { Module } from "@nestjs/common";
import { ExecutionsModule } from "../executions/executions.module";
import { WorkflowsModule } from "../workflows/workflows.module";
import { TriggersController } from "./triggers.controller";
import { TriggersService } from "./triggers.service";
import { WebhooksController } from "./webhooks.controller";

@Module({
  imports: [WorkflowsModule, ExecutionsModule],
  controllers: [TriggersController, WebhooksController],
  providers: [TriggersService],
  exports: [TriggersService],
})
export class TriggersModule {}
