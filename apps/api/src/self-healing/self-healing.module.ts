import { Module } from "@nestjs/common";
import { AiGenerationModule } from "../ai/ai-generation.module";
import { ExecutionContextService } from "./execution-context.service";
import { FailureAnalysisService } from "./failure-analysis.service";
import { RepairProposalService } from "./repair-proposal.service";
import { SelfHealingController } from "./self-healing.controller";
import { SelfHealingService } from "./self-healing.service";

@Module({
  imports: [AiGenerationModule],
  controllers: [SelfHealingController],
  providers: [
    ExecutionContextService,
    FailureAnalysisService,
    RepairProposalService,
    SelfHealingService,
  ],
  exports: [SelfHealingService],
})
export class SelfHealingModule {}
