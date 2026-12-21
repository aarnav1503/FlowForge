import { Module } from "@nestjs/common";
import { WorkflowDiffService } from "./workflow-diff.service";
import { WorkflowVersionsService } from "./workflow-versions.service";

@Module({
  providers: [WorkflowDiffService, WorkflowVersionsService],
  exports: [WorkflowDiffService, WorkflowVersionsService],
})
export class WorkflowVersionsModule {}
