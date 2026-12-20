import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { CorrelationIdMiddleware } from "./common/correlation-id.middleware";
import { API_ENV_TOKEN, getApiEnv } from "./env";
import { HealthModule } from "./health/health.module";
import { PrismaModule } from "./prisma/prisma.module";
import { RedisModule } from "./redis/redis.module";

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
  imports: [ConfigModule, PrismaModule, RedisModule, HealthModule],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes("*");
  }
}
