import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { API_VERSION_PREFIX } from "@flowforge/shared";
import { AppModule } from "./app.module";
import { getApiEnv } from "./env";

async function bootstrap(): Promise<void> {
  const env = getApiEnv();
  const app = await NestFactory.create(AppModule);
  const logger = new Logger("Bootstrap");

  app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
  app.enableCors({
    origin: env.API_CORS_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    credentials: true,
  });
  app.enableShutdownHooks();

  await app.listen(env.API_PORT, env.API_HOST);
  logger.log(`FlowForge API listening on http://${env.API_HOST}:${env.API_PORT}${API_VERSION_PREFIX}`);
}

void bootstrap();
