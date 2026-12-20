import { Global, Module } from "@nestjs/common";
import { WorkspaceContextService } from "./workspace-context.service";

@Global()
@Module({
  providers: [WorkspaceContextService],
  exports: [WorkspaceContextService],
})
export class WorkspacesModule {}
