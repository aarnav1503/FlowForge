import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import {
  WORKFLOW_LIMITS,
  type SelfHealingChangeDto,
  type SelfHealingRawProviderResponse,
  type SelfHealingRepairProposalDto,
  type SelfHealingRepairValidationIssueDto,
  type SelfHealingRequiredInputDto,
} from "@flowforge/shared";
import { validateWorkflowGraph } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { NodesService } from "../nodes/nodes.service";
import type { ExtractedExecutionEvidence } from "./execution-context.service";

function canonicalJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

@Injectable()
export class RepairProposalService {
  constructor(@Inject(NodesService) private readonly nodesService: NodesService) {}

  validateAndNormalize(
    evidence: ExtractedExecutionEvidence,
    rawRepair: NonNullable<SelfHealingRawProviderResponse["repairProposal"]>,
  ): SelfHealingRepairProposalDto {
    const errors: SelfHealingRepairValidationIssueDto[] = [];
    const warnings: SelfHealingRepairValidationIssueDto[] = [];

    const graphBytes = Buffer.byteLength(JSON.stringify(rawRepair.proposedGraph), "utf8");
    if (graphBytes > WORKFLOW_LIMITS.maxGraphBytes) {
      errors.push({
        code: "GRAPH_TOO_LARGE",
        severity: "error",
        message: `Proposed repair graph exceeds maximum size of ${WORKFLOW_LIMITS.maxGraphBytes} bytes.`,
      });
    }

    const graphValidation = validateWorkflowGraph(rawRepair.proposedGraph, {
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

    const registry = this.nodesService.getRegistry();
    const originalNodes = new Map<string, Record<string, unknown>>(
      (evidence.originalGraph.nodes ?? []).map((n) => [n.id, n as unknown as Record<string, unknown>]),
    );
    const originalEdges = new Map<string, Record<string, unknown>>(
      (evidence.originalGraph.edges ?? []).map((e) => [e.id, e as unknown as Record<string, unknown>]),
    );

    const normalizedNodes: Array<Record<string, unknown>> = [];
    const proposedNodeMap = new Map<string, Record<string, unknown>>();
    const autoRequiredInputs: SelfHealingRequiredInputDto[] = [];

    for (const rawNode of rawRepair.proposedGraph.nodes) {
      if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) continue;
      const node = rawNode as Record<string, unknown>;
      const nodeId = typeof node.id === "string" ? node.id : "";
      const nodeType = typeof node.type === "string" ? node.type : "";
      const nodeVersion = typeof node.version === "number" ? node.version : 1;

      if (!nodeType || !registry.hasType(nodeType)) {
        errors.push({
          code: "NODE_TYPE_NOT_FOUND",
          severity: "error",
          nodeId,
          message: `Unsupported or unknown node type "${nodeType}" in repair proposal.`,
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
      const normalized = { ...node, version: nodeVersion, config: normalizedConfig };
      normalizedNodes.push(normalized);
      proposedNodeMap.set(nodeId, normalized);

      if (nodeType === "http_request" && (!normalizedConfig.url || normalizedConfig.url === "")) {
        autoRequiredInputs.push({
          nodeId,
          field: "url",
          reason: "Destination HTTP/HTTPS URL must be provided before applying/executing the repair.",
          requiredBeforeApply: true,
        });
      }
    }

    // Compute exact graph deltas & detect unexpected silent mutations to unrelated nodes.
    const addedNodeIds: string[] = [];
    const removedNodeIds: string[] = [];
    const modifiedNodeIds: string[] = [];
    const declaredTargets = new Set<string>(
      rawRepair.changes.map((c) => c.targetNodeId).filter((id): id is string => Boolean(id)),
    );

    for (const [id, propNode] of proposedNodeMap.entries()) {
      const orig = originalNodes.get(id);
      if (!orig) {
        addedNodeIds.push(id);
      } else {
        const origCfgCheck = registry.validateNodeConfig(
          String(orig.type),
          typeof orig.version === "number" ? orig.version : 1,
          orig.config ?? {},
        );
        const origCfg = origCfgCheck.valid ? origCfgCheck.normalizedConfig : orig.config;
        if (
          orig.type !== propNode.type ||
          canonicalJson(origCfg) !== canonicalJson(propNode.config)
        ) {
          modifiedNodeIds.push(id);
          if (declaredTargets.size > 0 && !declaredTargets.has(id)) {
            errors.push({
              code: "UNDECLARED_NODE_MUTATION",
              severity: "error",
              nodeId: id,
              message: `Repair proposal silently modified node "${id}" without declaring it in changes.`,
            });
          }
        }
      }
    }

    for (const id of originalNodes.keys()) {
      if (!proposedNodeMap.has(id)) {
        removedNodeIds.push(id);
        if (declaredTargets.size > 0 && !declaredTargets.has(id)) {
          errors.push({
            code: "UNDECLARED_NODE_REMOVAL",
            severity: "error",
            nodeId: id,
            message: `Repair proposal silently removed node "${id}" without declaring it in changes.`,
          });
        }
      }
    }

    const updatedEdgeIds: string[] = [];
    const proposedEdges = rawRepair.proposedGraph.edges as Array<Record<string, unknown>>;
    const proposedEdgeIds = new Set<string>();
    for (const edge of proposedEdges) {
      const id = typeof edge.id === "string" ? edge.id : "";
      proposedEdgeIds.add(id);
      const orig = originalEdges.get(id);
      if (!orig || canonicalJson(orig) !== canonicalJson(edge)) {
        updatedEdgeIds.push(id);
      }
    }
    for (const id of originalEdges.keys()) {
      if (!proposedEdgeIds.has(id)) updatedEdgeIds.push(id);
    }

    if (errors.length > 0) {
      throw new AppHttpException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "AI_INVALID_REPAIR_PROPOSAL",
        "AI repair proposal failed canonical validation checks.",
        {
          validation: {
            valid: false,
            errors: errors.slice(0, 50),
            warnings: warnings.slice(0, 50),
          },
        },
      );
    }

    const requiredInputs = [...rawRepair.requiredInputs];
    for (const req of autoRequiredInputs) {
      if (!requiredInputs.some((r) => r.nodeId === req.nodeId && r.field === req.field)) {
        requiredInputs.push(req);
      }
    }

    const affectedNodeIds = [...new Set([...modifiedNodeIds, ...addedNodeIds, ...removedNodeIds])];
    const normalizedChanges: SelfHealingChangeDto[] = rawRepair.changes;

    return {
      proposalId: randomUUID(),
      workflowId: evidence.workflowId,
      workflowVersionId: evidence.workflowVersionId,
      executionId: evidence.executionId,
      summary: rawRepair.summary,
      proposedGraph: {
        schemaVersion: "1.0",
        nodes: normalizedNodes,
        edges: proposedEdges,
      },
      changes: normalizedChanges,
      affectedNodeIds,
      addedNodeIds,
      removedNodeIds,
      updatedEdgeIds: [...new Set(updatedEdgeIds)],
      assumptions: rawRepair.assumptions,
      requiredInputs,
      risks: rawRepair.risks,
      warnings: rawRepair.warnings,
      validation: {
        valid: true,
        errors: [],
        warnings,
      },
    };
  }
}
