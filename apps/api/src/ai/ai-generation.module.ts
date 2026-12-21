import { Module } from "@nestjs/common";
import { API_ENV_TOKEN, type ApiEnv } from "../env";
import { AiGenerationController } from "./ai-generation.controller";
import { AiGenerationService } from "./ai-generation.service";
import { AI_WORKFLOW_PROVIDER } from "./ai-provider.interface";
import { createConfiguredAiProvider } from "./ai-providers";

@Module({
  controllers: [AiGenerationController],
  providers: [
    {
      provide: AI_WORKFLOW_PROVIDER,
      useFactory: (env: ApiEnv) => createConfiguredAiProvider(env),
      inject: [API_ENV_TOKEN],
    },
    AiGenerationService,
  ],
  exports: [AiGenerationService, AI_WORKFLOW_PROVIDER],
})
export class AiGenerationModule {}
