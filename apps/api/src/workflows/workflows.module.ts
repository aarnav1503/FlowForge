import { Module } from "@nestjs/common";
import { WorkflowVersionsModule } from "../workflow-versions/workflow-versions.module";
import { WorkflowsController } from "./workflows.controller";
import { WorkflowsService } from "./workflows.service";

@Module({
  imports: [WorkflowVersionsModule],
  controllers: [WorkflowsController],
  providers: [WorkflowsService],
  exports: [WorkflowsService],
})
export class WorkflowsModule {}
