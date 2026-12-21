import { Global, Module } from "@nestjs/common";
import { ExecutionEventsService } from "./execution-events.service";
import { RealtimeGateway } from "./realtime.gateway";
import { WorkerHealthService } from "./worker-health.service";

@Global()
@Module({
  providers: [ExecutionEventsService, WorkerHealthService, RealtimeGateway],
  exports: [ExecutionEventsService, WorkerHealthService, RealtimeGateway],
})
export class RealtimeModule {}
