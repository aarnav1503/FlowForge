import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { AiGenerationModule } from "./ai/ai-generation.module";
import { AuthModule } from "./auth/auth.module";
import { CorrelationIdMiddleware } from "./common/correlation-id.middleware";
import { CsrfOriginMiddleware } from "./common/csrf-origin.middleware";
import { ApiExceptionFilter } from "./common/http-exception.filter";
import { API_ENV_TOKEN, getApiEnv } from "./env";
import { ExecutionsModule } from "./executions/executions.module";
import { HealthModule } from "./health/health.module";
import { NodesModule } from "./nodes/nodes.module";
import { PrismaModule } from "./prisma/prisma.module";
import { RealtimeModule } from "./realtime/realtime.module";
import { RedisModule } from "./redis/redis.module";
import { SelfHealingModule } from "./self-healing/self-healing.module";
import { SimulationsModule } from "./simulations/simulations.module";
import { TriggersModule } from "./triggers/triggers.module";
import { WorkflowsModule } from "./workflows/workflows.module";
import { WorkspacesModule } from "./workspaces/workspaces.module";

@Global()
@Module({
  providers: [
    {
      provide: API_ENV_TOKEN,
      useFactory: () => getApiEnv(),
    },
  ],
  exports: [API_ENV_TOKEN],
})
class ConfigModule {}

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    RedisModule,
    RealtimeModule,
    AuthModule,
    WorkspacesModule,
    HealthModule,
    NodesModule,
    WorkflowsModule,
    ExecutionsModule,
    TriggersModule,
    SimulationsModule,
    AiGenerationModule,
    SelfHealingModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware, CsrfOriginMiddleware).forRoutes("*");
  }
}
