import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { API_VERSION_PREFIX, APP_NAME } from "@flowforge/shared";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { getApiEnv } from "./env";

async function bootstrap(): Promise<void> {
  const env = getApiEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const logger = new Logger("Bootstrap");

  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { extended: true, limit: "1mb" });

  app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
  app.enableCors({
    origin: env.API_CORS_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    credentials: true,
  });

  if (env.NODE_ENV !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle(`${APP_NAME} API`)
      .setDescription(
        "FlowForge REST API — Auth, Workspaces, Workflows, Node Registry, Executions, Triggers, Simulations, AI Generation, Self-Healing & Version Control",
      )
      .setVersion("0.1.0")
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("api/docs", app, document);
    logger.log(`OpenAPI docs available at http://${env.API_HOST}:${env.API_PORT}/api/docs`);
  }

  app.enableShutdownHooks();

  await app.listen(env.API_PORT, env.API_HOST);
  logger.log(
    `${APP_NAME} API listening on http://${env.API_HOST}:${env.API_PORT}${API_VERSION_PREFIX}`,
  );
}

void bootstrap();
