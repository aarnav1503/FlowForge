import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import {
  aiProviderRawProposalSchema,
  hasUnsafeObjectKeys,
  WORKFLOW_LIMITS,
  type AiGenerationRequestDto,
  type AiValidationIssueDto,
  type AiWorkflowProposalDto,
} from "@flowforge/shared";
import { validateWorkflowGraph } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { NodesService } from "../nodes/nodes.service";
import { RedisService } from "../redis/redis.service";
import {
  AI_WORKFLOW_PROVIDER,
  AiProviderError,
  type AiWorkflowProvider,
} from "./ai-provider.interface";
import { invokeWithBoundedRetry } from "./ai-providers";
import { buildWorkflowGenerationPrompts } from "./prompt-builder";

function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fencedMatch ? fencedMatch[1]!.trim() : trimmed;
}

/**
 * Stateless AI Workflow Generation pipeline.
 *
 * Security & lifecycle invariants:
 * - Never persists Workflow, WorkflowVersion, WorkflowExecution, NodeExecution, or SimulationRun.
 * - Never executes generated workflows or invokes production node runtimes.
 * - Never uses eval / Function / dynamic code execution.
 * - Validates every node, config, edge, port, and DAG constraint using canonical validators.
 */
@Injectable()
export class AiGenerationService {
  private readonly logger = new Logger(AiGenerationService.name);

  constructor(
    @Inject(NodesService) private readonly nodesService: NodesService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
    @Inject(AI_WORKFLOW_PROVIDER) private readonly provider: AiWorkflowProvider | null,
  ) {}

  async generateProposal(
    userId: string,
    workspaceId: string,
    request: AiGenerationRequestDto,
  ): Promise<AiWorkflowProposalDto> {
    // 1. Per-user rate limit (best-effort via Redis; fails open only if Redis is offline).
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
          `AI generation rate limit exceeded (${this.env.AI_RATE_LIMIT_PER_MIN}/minute).`,
        );
      }
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
    }

    // 2. Fail safely when AI generation is disabled or unconfigured.
    if (!this.provider) {
      throw new AppHttpException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "AI_NOT_CONFIGURED",
        "AI workflow generation is not configured on this server.",
      );
    }

    // 3. Build restricted prompt strictly from canonical node manifests.
    const { items: manifests } = this.nodesService.listNodes();
    const { systemPrompt, userPrompt } = buildWorkflowGenerationPrompts(manifests, request);

    // 4. Invoke configured provider with timeout and bounded retries.
    let providerResponse;
    try {
      providerResponse = await invokeWithBoundedRetry(
        this.provider,
        {
          systemPrompt,
          userPrompt,
          maxOutputTokens: this.env.AI_MAX_OUTPUT_TOKENS,
          timeoutMs: this.env.AI_REQUEST_TIMEOUT_MS,
        },
        this.env.AI_MAX_RETRIES,
      );
    } catch (err) {
      if (err instanceof AiProviderError) {
        const status =
          err.code === "AI_RATE_LIMITED"
            ? HttpStatus.TOO_MANY_REQUESTS
            : err.code === "AI_TIMEOUT"
              ? HttpStatus.GATEWAY_TIMEOUT
              : err.code === "AI_INVALID_RESPONSE"
                ? HttpStatus.BAD_GATEWAY
                : HttpStatus.SERVICE_UNAVAILABLE;
        throw new AppHttpException(status, err.code, err.message);
      }
      this.logger.warn(
        `Unexpected AI provider error for workspace ${workspaceId}: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
      throw new AppHttpException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "AI_UNAVAILABLE",
        "AI workflow generation provider is currently unavailable.",
      );
    }

    // 5. Parse untrusted provider text as strict JSON (never eval/Function).
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(extractJsonText(providerResponse.rawText));
    } catch {
      throw new AppHttpException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "AI_INVALID_PROPOSAL",
        "AI provider returned malformed JSON that could not be parsed.",
      );
    }

    // 6. Explicitly guard against prototype-pollution keys on raw parsed object.
    if (hasUnsafeObjectKeys(parsedJson)) {
      throw new AppHttpException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "AI_INVALID_PROPOSAL",
        "AI proposal contained forbidden prototype keys and was rejected.",
      );
    }

    // 7. Validate outer proposal envelope with shared Zod contract.
    const rawCheck = aiProviderRawProposalSchema.safeParse(parsedJson);
    if (!rawCheck.success) {
      throw new AppHttpException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "AI_INVALID_PROPOSAL",
        "AI proposal did not match the required structured schema.",
        {
          issues: rawCheck.error.issues.slice(0, 20).map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      );
    }

    const rawProposal = rawCheck.data;
    const errors: AiValidationIssueDto[] = [];
    const warnings: AiValidationIssueDto[] = [];

    // 8. Enforce graph size & element limits before canonical validation.
    const graphBytes = Buffer.byteLength(JSON.stringify(rawProposal.graph), "utf8");
    if (graphBytes > WORKFLOW_LIMITS.maxGraphBytes) {
      errors.push({
        code: "GRAPH_TOO_LARGE",
        severity: "error",
        message: `Generated graph exceeds maximum size of ${WORKFLOW_LIMITS.maxGraphBytes} bytes.`,
      });
    }

    // 9. Canonical workflow graph validator (DAG, 1 trigger, refs, ports, limits).
    const graphValidation = validateWorkflowGraph(rawProposal.graph, {
      mode: "execute",
      knownNodes: this.nodesService.getKnownNodePortSpecs(),
    });
    for (const issue of graphValidation.errors) {
      errors.push({
        code: issue.code,
        severity: "error",
        message: issue.message,
        nodeId: issue.nodeId,
        edgeId: issue.edgeId,
        path: issue.fieldPath,
      });
    }
    for (const issue of graphValidation.warnings) {
      warnings.push({
        code: issue.code,
        severity: "warning",
        message: issue.message,
        nodeId: issue.nodeId,
        edgeId: issue.edgeId,
        path: issue.fieldPath,
      });
    }

    // 10. Validate every node strictly against canonical NodeManifestRegistry schemas.
    const registry = this.nodesService.getRegistry();
    const normalizedNodes: Array<Record<string, unknown>> = [];
    const missingHttpUrls: Array<{
      nodeId: string;
      field: string;
      reason: string;
      requiredBeforeExecution: boolean;
    }> = [];

    for (const rawNode of rawProposal.graph.nodes) {
      if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) {
        continue;
      }
      const node = rawNode as Record<string, unknown>;
      const nodeId = typeof node.id === "string" ? node.id : "";
      const nodeType = typeof node.type === "string" ? node.type : "";
      const nodeVersion = typeof node.version === "number" ? node.version : 1;

      if (!nodeType || !registry.hasType(nodeType)) {
        errors.push({
          code: "NODE_TYPE_NOT_FOUND",
          severity: "error",
          nodeId,
          message: `Unsupported or unknown node type "${nodeType}".`,
        });
        continue;
      }

      const cfgCheck = registry.validateNodeConfig(nodeType, nodeVersion, node.config ?? {});
      if (!cfgCheck.valid) {
        for (const cfgErr of cfgCheck.errors) {
          errors.push({
            code: cfgErr.code,
            severity: "error",
            nodeId,
            path: cfgErr.fieldPath,
            message: cfgErr.message,
          });
        }
        continue;
      }

      const normalizedConfig = (cfgCheck.normalizedConfig ?? {}) as Record<string, unknown>;
      normalizedNodes.push({
        ...node,
        version: nodeVersion,
        config: normalizedConfig,
      });

      // Automatically surface missing http_request URLs as required user inputs.
      if (nodeType === "http_request" && (!normalizedConfig.url || normalizedConfig.url === "")) {
        missingHttpUrls.push({
          nodeId,
          field: "url",
          reason: "Destination HTTP/HTTPS endpoint URL must be supplied before execution.",
          requiredBeforeExecution: true,
        });
      }
    }

    if (errors.length > 0) {
      throw new AppHttpException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "AI_INVALID_PROPOSAL",
        "Generated workflow proposal failed canonical validation checks.",
        {
          validation: {
            valid: false,
            errors: errors.slice(0, 50),
            warnings: warnings.slice(0, 50),
          },
        },
      );
    }

    // Merge server-detected missing required inputs without duplicating AI-reported ones.
    const requiredInputs = [...rawProposal.requiredInputs];
    for (const autoReq of missingHttpUrls) {
      const exists = requiredInputs.some(
        (r) => r.nodeId === autoReq.nodeId && r.field === autoReq.field,
      );
      if (!exists) requiredInputs.push(autoReq);
    }

    // Return normalized, stateless proposal — nothing saved or executed.
    return {
      proposalId: randomUUID(),
      suggestedName: rawProposal.suggestedName ?? "AI Generated Workflow Proposal",
      description: request.description,
      graph: {
        schemaVersion: "1.0",
        nodes: normalizedNodes,
        edges: rawProposal.graph.edges as Array<Record<string, unknown>>,
      },
      explanation: rawProposal.explanation,
      nodeExplanations: rawProposal.nodeExplanations,
      assumptions: rawProposal.assumptions,
      warnings: rawProposal.warnings,
      requiredInputs,
      validation: {
        valid: true,
        errors: [],
        warnings,
      },
      provider: {
        name: providerResponse.provider,
        model: providerResponse.model,
      },
      generatedAt: new Date().toISOString(),
    };
  }
}
