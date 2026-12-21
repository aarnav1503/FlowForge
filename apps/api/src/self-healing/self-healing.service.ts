import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type {
  DiagnoseExecutionRequestDto,
  SelfHealingRepairProposalDto,
  SelfHealingResponseDto,
} from "@flowforge/shared";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { RedisService } from "../redis/redis.service";
import { ExecutionContextService } from "./execution-context.service";
import { FailureAnalysisService } from "./failure-analysis.service";
import { RepairProposalService } from "./repair-proposal.service";

/**
 * Orchestrates stateless execution failure diagnosis & repair proposal validation.
 *
 * Critical boundary: NEVER modifies workflows, versions, executions, triggers,
 * or schedules, and NEVER retries or executes any repair automatically.
 */
@Injectable()
export class SelfHealingService {
  constructor(
    @Inject(ExecutionContextService) private readonly contextService: ExecutionContextService,
    @Inject(FailureAnalysisService) private readonly analysisService: FailureAnalysisService,
    @Inject(RepairProposalService) private readonly repairService: RepairProposalService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {}

  async diagnoseExecution(
    userId: string,
    workspaceId: string,
    executionId: string,
    request: DiagnoseExecutionRequestDto,
  ): Promise<SelfHealingResponseDto> {
    // Shared per-user AI rate limit via Redis.
    try {
      const bucket = Math.floor(Date.now() / 60_000);
      const rate = await this.redis.consumeRateLimit(
        `flowforge:ratelimit:ai:${userId}:${bucket}`,
        this.env.AI_RATE_LIMIT_PER_MIN,
        60,
      );
      if (!rate.allowed) {
        throw new AppHttpException(
          HttpStatus.TOO_MANY_REQUESTS,
          "AI_RATE_LIMITED",
          `AI diagnosis rate limit exceeded (${this.env.AI_RATE_LIMIT_PER_MIN}/minute).`,
        );
      }
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
    }

    const evidence = await this.contextService.extractEvidence(
      workspaceId,
      executionId,
      request.focusNodeId,
    );

    const { parsed, provider } = await this.analysisService.analyze(evidence, request);

    let repairProposal: SelfHealingRepairProposalDto | null = null;
    let finalResultState = parsed.resultState;

    if (
      request.includeRepairProposal &&
      parsed.resultState === "REPAIR_PROPOSED" &&
      parsed.repairProposal
    ) {
      repairProposal = this.repairService.validateAndNormalize(evidence, parsed.repairProposal);
    } else if (parsed.resultState === "REPAIR_PROPOSED" && (!request.includeRepairProposal || !parsed.repairProposal)) {
      finalResultState = "NO_WORKFLOW_REPAIR_RECOMMENDED";
    }

    // Merge server-extracted factual evidence references with model references (deduplicated).
    const combinedEvidence = [...evidence.evidenceRefs];
    for (const ref of parsed.diagnosis.evidenceRefs) {
      const key = `${ref.kind}:${ref.nodeExecutionId ?? ""}:${ref.logId ?? ""}:${ref.nodeId ?? ""}`;
      const exists = combinedEvidence.some(
        (e) => `${e.kind}:${e.nodeExecutionId ?? ""}:${e.logId ?? ""}:${e.nodeId ?? ""}` === key,
      );
      if (!exists) combinedEvidence.push(ref);
    }

    // Preserve deterministic evidence discrepancy warning when categories diverge without explanation.
    let discrepancyNote = parsed.diagnosis.discrepancyNote ?? null;
    if (
      parsed.diagnosis.failureCategory !== evidence.deterministicClassification.category &&
      evidence.deterministicClassification.category !== "UNKNOWN" &&
      !discrepancyNote
    ) {
      discrepancyNote = `AI suggested "${parsed.diagnosis.failureCategory}", while deterministic evidence classified this failure as "${evidence.deterministicClassification.category}".`;
    }

    return {
      executionId: evidence.executionId,
      workflowId: evidence.workflowId,
      workflowVersionId: evidence.workflowVersionId,
      failedNodeId: evidence.failedNode?.nodeId ?? null,
      resultState: finalResultState,
      staleVersionWarning: {
        isStale: evidence.isStaleVersion,
        executionVersionNumber: evidence.executionVersionNumber,
        latestVersionNumber: evidence.latestVersionNumber,
        message: evidence.staleMessage,
      },
      deterministicClassification: evidence.deterministicClassification,
      diagnosis: {
        failureCategory: parsed.diagnosis.failureCategory,
        summary: parsed.diagnosis.summary,
        detailedExplanation: parsed.diagnosis.detailedExplanation,
        probableRootCause: parsed.diagnosis.probableRootCause,
        confidence: parsed.diagnosis.confidence,
        discrepancyNote,
        evidenceRefs: combinedEvidence.slice(0, 50),
        alternativeCauses: parsed.diagnosis.alternativeCauses,
        missingInformation: parsed.diagnosis.missingInformation,
        fixableViaWorkflowChange: parsed.diagnosis.fixableViaWorkflowChange,
      },
      repairProposal,
      evidenceSummary: {
        logCount: evidence.logs.length,
        truncatedOutputs: evidence.truncatedOutputs,
        missingLogs: evidence.missingLogs,
        upstreamNodeCount: evidence.upstreamNodes.length,
      },
      provider,
      diagnosedAt: new Date().toISOString(),
    };
  }
}
