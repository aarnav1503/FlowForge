import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  getNextCronRun,
  redactHeaders,
  redactSensitiveValue,
  webhookRateLimitKey,
  webhookReplayKey,
  type ExecutionJobPayload,
} from "@flowforge/shared";
import { validateWorkflowGraph } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { ExecutionsService } from "../executions/executions.service";
import { NodesService } from "../nodes/nodes.service";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";
import { WorkflowsService } from "../workflows/workflows.service";
import {
  CreateScheduleTriggerDto,
  CreateWebhookTriggerDto,
  ListDeliveriesQueryDto,
  UpdateTriggerDto,
} from "./triggers.dto";
import {
  computeReplayDigest,
  decryptSecretWithKeyring,
  encryptSecret,
  generateWebhookPathToken,
  generateWebhookSecret,
  parseAndValidateWebhookTimestamp,
  verifyHeaderToken,
  verifyHmacSignature,
} from "./webhook-crypto";

interface SafeTriggerRow {
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  type: "WEBHOOK" | "SCHEDULE";
  name: string;
  enabled: boolean;
  config: unknown;
  pathToken: string | null;
  webhookAuthMode: "HMAC_SHA256" | "HEADER_TOKEN" | null;
  secretHint: string | null;
  nextRunAt: Date | null;
  lastTriggeredAt: Date | null;
  lastFailureAt: Date | null;
  lastErrorCode: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const SAFE_TRIGGER_SELECT = {
  id: true,
  workspaceId: true,
  workflowId: true,
  workflowVersionId: true,
  type: true,
  name: true,
  enabled: true,
  config: true,
  pathToken: true,
  webhookAuthMode: true,
  secretHint: true,
  nextRunAt: true,
  lastTriggeredAt: true,
  lastFailureAt: true,
  lastErrorCode: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class TriggersService {
  private readonly logger = new Logger(TriggersService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
    @Inject(ExecutionsService) private readonly executions: ExecutionsService,
    @Inject(NodesService) private readonly nodes: NodesService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {
    if (this.env.ENCRYPTION_KEY_IS_EPHEMERAL) {
      this.logger.warn(
        "CREDENTIAL_ENCRYPTION_KEY is not set in environment. Using an ephemeral CSPRNG key for this process only (dev/test). Set CREDENTIAL_ENCRYPTION_KEY in .env so encrypted webhook secrets persist across restarts.",
      );
    }
  }

  private toPublicTrigger(row: SafeTriggerRow) {
    return {
      ...row,
      webhookUrl: row.type === "WEBHOOK" && row.pathToken ? `/api/v1/webhooks/${row.pathToken}` : null,
    };
  }

  private async resolveAndValidateWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    userId: string,
    requestedVersionId?: string,
  ): Promise<string> {
    if (requestedVersionId) {
      const version = await this.prisma.workflowVersion.findFirst({
        where: { id: requestedVersionId, workflowId, workflow: { workspaceId, deletedAt: null } },
        select: { id: true, graphJson: true },
      });
      if (!version) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          "VERSION_NOT_FOUND",
          "Workflow version not found in this workflow.",
        );
      }
      const validation = validateWorkflowGraph(version.graphJson, {
        mode: "execute",
        knownNodes: this.nodes.getKnownNodePortSpecs(),
      });
      if (!validation.valid) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          "WORKFLOW_VALIDATION_FAILED",
          "Cannot attach or enable trigger on an invalid workflow version.",
          validation.errors,
        );
      }
      return version.id;
    }

    const snapshot = await this.workflows.createAutoSnapshotForExecution(
      workspaceId,
      workflowId,
      userId,
    );
    return snapshot.id;
  }

  async createWebhookTrigger(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: CreateWebhookTriggerDto,
  ) {
    const workflowVersionId = await this.resolveAndValidateWorkflowVersion(
      workspaceId,
      workflowId,
      userId,
      dto.workflowVersionId,
    );

    const pathToken = generateWebhookPathToken();
    const rawSecret = generateWebhookSecret();
    const encrypted = encryptSecret(rawSecret, this.env.CREDENTIAL_ENCRYPTION_KEY);

    const config = {
      expectedMethod: dto.expectedMethod,
      signatureHeader: dto.signatureHeader,
      timestampHeader: dto.timestampHeader,
      tokenHeader: dto.tokenHeader,
      deliveryIdHeader: dto.deliveryIdHeader,
      allowedContentTypes: dto.allowedContentTypes,
    };

    const trigger = await this.prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId,
        type: "WEBHOOK",
        name: dto.name,
        enabled: dto.enabled,
        config: config as Prisma.InputJsonValue,
        pathToken,
        webhookAuthMode: dto.authMode,
        secretCiphertext: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretAuthTag: encrypted.authTag,
        secretKeyVersion: encrypted.keyVersion,
        secretHint: encrypted.hint,
        createdById: userId,
      },
      select: SAFE_TRIGGER_SELECT,
    });

    // Secret is returned EXACTLY ONCE on creation.
    return {
      ...this.toPublicTrigger(trigger),
      webhookSecret: rawSecret,
    };
  }

  async createScheduleTrigger(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: CreateScheduleTriggerDto,
  ) {
    const workflowVersionId = await this.resolveAndValidateWorkflowVersion(
      workspaceId,
      workflowId,
      userId,
      dto.workflowVersionId,
    );

    const nextRunAt = dto.enabled ? getNextCronRun(dto.cronExpression, dto.timezone) : null;
    const config = {
      cronExpression: dto.cronExpression,
      timezone: dto.timezone,
      catchUpPolicy: dto.catchUpPolicy,
      payload: redactSensitiveValue(dto.payload),
    };

    const trigger = await this.prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId,
        type: "SCHEDULE",
        name: dto.name,
        enabled: dto.enabled,
        config: config as Prisma.InputJsonValue,
        nextRunAt,
        createdById: userId,
      },
      select: SAFE_TRIGGER_SELECT,
    });

    return this.toPublicTrigger(trigger);
  }

  async listByWorkflow(workspaceId: string, workflowId: string) {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workflow) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found.");
    }

    const rows = await this.prisma.trigger.findMany({
      where: { workspaceId, workflowId, deletedAt: null },
      orderBy: [{ createdAt: "desc" }],
      select: SAFE_TRIGGER_SELECT,
    });
    return { items: rows.map((r) => this.toPublicTrigger(r)) };
  }

  async getById(workspaceId: string, triggerId: string) {
    const row = await this.prisma.trigger.findFirst({
      where: { id: triggerId, workspaceId, deletedAt: null },
      select: SAFE_TRIGGER_SELECT,
    });
    if (!row) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "TRIGGER_NOT_FOUND", "Trigger not found.");
    }
    return this.toPublicTrigger(row);
  }

  async update(workspaceId: string, triggerId: string, dto: UpdateTriggerDto) {
    const existing = await this.prisma.trigger.findFirst({
      where: { id: triggerId, workspaceId, deletedAt: null },
      select: SAFE_TRIGGER_SELECT,
    });
    if (!existing) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "TRIGGER_NOT_FOUND", "Trigger not found.");
    }

    const currentConfig =
      existing.config && typeof existing.config === "object"
        ? (existing.config as Record<string, unknown>)
        : {};
    const nextConfig: Record<string, unknown> = { ...currentConfig };
    let nextRunAt = existing.nextRunAt;

    if (existing.type === "SCHEDULE") {
      if (dto.cronExpression !== undefined) nextConfig.cronExpression = dto.cronExpression;
      if (dto.timezone !== undefined) nextConfig.timezone = dto.timezone;
      if (dto.catchUpPolicy !== undefined) nextConfig.catchUpPolicy = dto.catchUpPolicy;
      if (dto.payload !== undefined) nextConfig.payload = redactSensitiveValue(dto.payload);

      if (existing.enabled) {
        nextRunAt = getNextCronRun(
          String(nextConfig.cronExpression),
          String(nextConfig.timezone),
        );
      }
    } else {
      if (dto.expectedMethod !== undefined) nextConfig.expectedMethod = dto.expectedMethod;
      if (dto.allowedContentTypes !== undefined) {
        nextConfig.allowedContentTypes = dto.allowedContentTypes;
      }
    }

    const updated = await this.prisma.trigger.update({
      where: { id: triggerId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        config: nextConfig as Prisma.InputJsonValue,
        nextRunAt,
      },
      select: SAFE_TRIGGER_SELECT,
    });

    return this.toPublicTrigger(updated);
  }

  async setEnabled(workspaceId: string, triggerId: string, enabled: boolean) {
    const existing = await this.prisma.trigger.findFirst({
      where: { id: triggerId, workspaceId, deletedAt: null },
      include: {
        workflowVersion: { select: { graphJson: true } },
        workflow: { select: { deletedAt: true } },
      },
    });
    if (!existing || existing.workflow.deletedAt !== null) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "TRIGGER_NOT_FOUND", "Trigger not found.");
    }

    let nextRunAt: Date | null = null;
    if (enabled) {
      const validation = validateWorkflowGraph(existing.workflowVersion.graphJson, {
        mode: "execute",
        knownNodes: this.nodes.getKnownNodePortSpecs(),
      });
      if (!validation.valid) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          "WORKFLOW_VALIDATION_FAILED",
          "Cannot enable trigger for an invalid workflow version.",
          validation.errors,
        );
      }
      if (existing.type === "SCHEDULE") {
        const cfg = existing.config as { cronExpression: string; timezone: string };
        nextRunAt = getNextCronRun(cfg.cronExpression, cfg.timezone);
      }
    }

    const updated = await this.prisma.trigger.update({
      where: { id: triggerId },
      data: { enabled, nextRunAt },
      select: SAFE_TRIGGER_SELECT,
    });

    return this.toPublicTrigger(updated);
  }

  async rotateWebhookSecret(workspaceId: string, triggerId: string) {
    const existing = await this.prisma.trigger.findFirst({
      where: { id: triggerId, workspaceId, type: "WEBHOOK", deletedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "TRIGGER_NOT_FOUND",
        "Webhook trigger not found.",
      );
    }

    const rawSecret = generateWebhookSecret();
    const encrypted = encryptSecret(rawSecret, this.env.CREDENTIAL_ENCRYPTION_KEY);

    const updated = await this.prisma.trigger.update({
      where: { id: triggerId },
      data: {
        secretCiphertext: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretAuthTag: encrypted.authTag,
        secretKeyVersion: encrypted.keyVersion,
        secretHint: encrypted.hint,
      },
      select: SAFE_TRIGGER_SELECT,
    });

    // Returned EXACTLY ONCE upon rotation.
    return {
      ...this.toPublicTrigger(updated),
      webhookSecret: rawSecret,
    };
  }

  async softDelete(workspaceId: string, triggerId: string): Promise<void> {
    const result = await this.prisma.trigger.updateMany({
      where: { id: triggerId, workspaceId, deletedAt: null },
      data: { deletedAt: new Date(), enabled: false, nextRunAt: null },
    });
    if (result.count !== 1) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "TRIGGER_NOT_FOUND", "Trigger not found.");
    }
  }

  async listDeliveries(workspaceId: string, triggerId: string, query: ListDeliveriesQueryDto) {
    const trigger = await this.prisma.trigger.findFirst({
      where: { id: triggerId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!trigger) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "TRIGGER_NOT_FOUND", "Trigger not found.");
    }

    const rows = await this.prisma.webhookDelivery.findMany({
      where: { triggerId, workspaceId },
      take: query.limit + 1,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        triggerId: true,
        executionId: true,
        deliveryId: true,
        status: true,
        httpMethod: true,
        contentType: true,
        payloadBytes: true,
        headersRedacted: true,
        errorCode: true,
        receivedAt: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return { items, pageInfo: { hasMore } };
  }

  private async recordRejectedDelivery(args: {
    triggerId: string;
    workspaceId: string;
    method: string;
    contentType?: string;
    payloadBytes: number;
    headers: Record<string, string>;
    errorCode: string;
    deliveryId?: string;
  }): Promise<void> {
    try {
      await this.prisma.webhookDelivery.create({
        data: {
          triggerId: args.triggerId,
          workspaceId: args.workspaceId,
          status: "REJECTED",
          httpMethod: args.method,
          contentType: args.contentType?.slice(0, 120) ?? null,
          payloadBytes: args.payloadBytes,
          headersRedacted: redactHeaders(args.headers) as Prisma.InputJsonValue,
          errorCode: args.errorCode,
          deliveryId: null, // Do not reserve deliveryId slot for rejected requests.
        },
      });
      await this.prisma.trigger.update({
        where: { id: args.triggerId },
        data: { lastFailureAt: new Date(), lastErrorCode: args.errorCode },
      });
    } catch (err) {
      this.logger.warn(
        `Failed to record rejected webhook delivery: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  }

  /**
   * Public webhook event ingestion handler.
   * Never executes workflow nodes inline: authenticates, validates, persists delivery,
   * and enqueues execution onto the Phase 4 BullMQ pipeline.
   */
  async ingestWebhook(args: {
    pathToken: string;
    method: string;
    headers: Record<string, string>;
    query: Record<string, unknown>;
    rawBody: Buffer;
    parsedBody: unknown;
    correlationId: string;
  }): Promise<{
    httpStatus: number;
    body: Record<string, unknown>;
    retryAfterSeconds?: number;
  }> {
    const trigger = await this.prisma.trigger.findUnique({
      where: { pathToken: args.pathToken },
      include: {
        workflow: { select: { id: true, deletedAt: true } },
      },
    });

    if (!trigger || trigger.type !== "WEBHOOK" || trigger.deletedAt !== null || trigger.workflow.deletedAt !== null) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, "WEBHOOK_NOT_FOUND", "Webhook endpoint not found.");
    }

    const cfg = trigger.config as {
      expectedMethod: string;
      signatureHeader: string;
      timestampHeader: string;
      tokenHeader: string;
      deliveryIdHeader: string;
      allowedContentTypes: string[];
    };

    if (!trigger.enabled) {
      await this.recordRejectedDelivery({
        triggerId: trigger.id,
        workspaceId: trigger.workspaceId,
        method: args.method,
        contentType: args.headers["content-type"],
        payloadBytes: args.rawBody.byteLength,
        headers: args.headers,
        errorCode: "TRIGGER_DISABLED",
      });
      throw new AppHttpException(HttpStatus.FORBIDDEN, "TRIGGER_DISABLED", "Webhook trigger is disabled.");
    }

    if (args.method.toUpperCase() !== cfg.expectedMethod.toUpperCase()) {
      throw new AppHttpException(
        HttpStatus.METHOD_NOT_ALLOWED,
        "METHOD_NOT_ALLOWED",
        `Expected HTTP method ${cfg.expectedMethod}.`,
      );
    }

    // Rate limiting per trigger.
    const windowBucket = Math.floor(Date.now() / 60_000);
    const rate = await this.redis.consumeRateLimit(
      webhookRateLimitKey(trigger.id, windowBucket),
      this.env.WEBHOOK_RATE_LIMIT_PER_MIN,
      60,
    );
    if (!rate.allowed) {
      return {
        httpStatus: HttpStatus.TOO_MANY_REQUESTS,
        retryAfterSeconds: rate.retryAfterSeconds,
        body: {
          error: {
            code: "RATE_LIMITED",
            message: "Webhook rate limit exceeded.",
            correlationId: args.correlationId,
          },
        },
      };
    }

    // Payload size limit.
    if (args.rawBody.byteLength > this.env.WEBHOOK_MAX_PAYLOAD_BYTES) {
      await this.recordRejectedDelivery({
        triggerId: trigger.id,
        workspaceId: trigger.workspaceId,
        method: args.method,
        contentType: args.headers["content-type"],
        payloadBytes: args.rawBody.byteLength,
        headers: args.headers,
        errorCode: "PAYLOAD_TOO_LARGE",
      });
      throw new AppHttpException(
        HttpStatus.PAYLOAD_TOO_LARGE,
        "PAYLOAD_TOO_LARGE",
        `Webhook payload exceeds maximum size of ${this.env.WEBHOOK_MAX_PAYLOAD_BYTES} bytes.`,
      );
    }

    // Content-Type check.
    const rawContentType = (args.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!cfg.allowedContentTypes.includes(rawContentType)) {
      await this.recordRejectedDelivery({
        triggerId: trigger.id,
        workspaceId: trigger.workspaceId,
        method: args.method,
        contentType: rawContentType,
        payloadBytes: args.rawBody.byteLength,
        headers: args.headers,
        errorCode: "UNSUPPORTED_MEDIA_TYPE",
      });
      throw new AppHttpException(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        "UNSUPPORTED_MEDIA_TYPE",
        `Unsupported Content-Type "${rawContentType}".`,
      );
    }

    // Decrypt signing secret strictly in memory.
    if (!trigger.secretCiphertext || !trigger.secretIv || !trigger.secretAuthTag) {
      throw new AppHttpException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        "WEBHOOK_SECRET_MISSING",
        "Webhook signing secret is not configured.",
      );
    }

    const { plaintext: secret } = decryptSecretWithKeyring(
      {
        ciphertext: trigger.secretCiphertext,
        iv: trigger.secretIv,
        authTag: trigger.secretAuthTag,
        keyVersion: trigger.secretKeyVersion ?? 1,
        hint: trigger.secretHint ?? "••••",
      },
      this.env.CREDENTIAL_ENCRYPTION_KEY,
      this.env.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS_LIST,
    );

    const deliveryIdRaw =
      args.headers[cfg.deliveryIdHeader] ?? args.headers["x-flowforge-delivery-id"];
    const deliveryId = deliveryIdRaw?.trim().slice(0, 128) || null;

    if (trigger.webhookAuthMode === "HMAC_SHA256") {
      const tsCheck = parseAndValidateWebhookTimestamp(
        args.headers[cfg.timestampHeader],
        this.env.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
      );
      if (!tsCheck.valid || !tsCheck.timestampString) {
        await this.recordRejectedDelivery({
          triggerId: trigger.id,
          workspaceId: trigger.workspaceId,
          method: args.method,
          contentType: rawContentType,
          payloadBytes: args.rawBody.byteLength,
          headers: args.headers,
          errorCode: "WEBHOOK_TIMESTAMP_INVALID",
        });
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          "WEBHOOK_TIMESTAMP_INVALID",
          tsCheck.error ?? "Invalid webhook timestamp.",
        );
      }

      const providedSig = args.headers[cfg.signatureHeader];
      if (!providedSig || !verifyHmacSignature(secret, tsCheck.timestampString, args.rawBody, providedSig)) {
        await this.recordRejectedDelivery({
          triggerId: trigger.id,
          workspaceId: trigger.workspaceId,
          method: args.method,
          contentType: rawContentType,
          payloadBytes: args.rawBody.byteLength,
          headers: args.headers,
          errorCode: "WEBHOOK_SIGNATURE_INVALID",
        });
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          "WEBHOOK_SIGNATURE_INVALID",
          "Invalid webhook signature.",
        );
      }

      // Check delivery-ID deduplication BEFORE replay key so retries with a known deliveryId
      // return 200 deduplicated with the original executionId.
      if (deliveryId) {
        const existingDelivery = await this.prisma.webhookDelivery.findUnique({
          where: { triggerId_deliveryId: { triggerId: trigger.id, deliveryId } },
          select: { executionId: true },
        });
        if (existingDelivery) {
          return {
            httpStatus: HttpStatus.OK,
            body: {
              accepted: true,
              deduplicated: true,
              deliveryId,
              executionId: existingDelivery.executionId,
            },
          };
        }
      }

      // Exact (triggerId, timestamp, signature) replay guard.
      const replayDigest = computeReplayDigest(trigger.id, tsCheck.timestampString, providedSig.trim());
      const fresh = await this.redis.claimReplayKey(
        webhookReplayKey(replayDigest),
        this.env.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS * 2,
      );
      if (!fresh) {
        await this.recordRejectedDelivery({
          triggerId: trigger.id,
          workspaceId: trigger.workspaceId,
          method: args.method,
          contentType: rawContentType,
          payloadBytes: args.rawBody.byteLength,
          headers: args.headers,
          errorCode: "WEBHOOK_REPLAY_DETECTED",
        });
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          "WEBHOOK_REPLAY_DETECTED",
          "Replayed webhook signature rejected.",
        );
      }
    } else {
      const providedToken = args.headers[cfg.tokenHeader];
      if (!providedToken || !verifyHeaderToken(secret, providedToken)) {
        await this.recordRejectedDelivery({
          triggerId: trigger.id,
          workspaceId: trigger.workspaceId,
          method: args.method,
          contentType: rawContentType,
          payloadBytes: args.rawBody.byteLength,
          headers: args.headers,
          errorCode: "WEBHOOK_TOKEN_INVALID",
        });
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          "WEBHOOK_TOKEN_INVALID",
          "Invalid webhook token.",
        );
      }
      if (deliveryId) {
        const existingDelivery = await this.prisma.webhookDelivery.findUnique({
          where: { triggerId_deliveryId: { triggerId: trigger.id, deliveryId } },
          select: { executionId: true },
        });
        if (existingDelivery) {
          return {
            httpStatus: HttpStatus.OK,
            body: {
              accepted: true,
              deduplicated: true,
              deliveryId,
              executionId: existingDelivery.executionId,
            },
          };
        }
      }
    }

    const redactedHeaders = redactHeaders(args.headers);
    const safeTriggerPayload = redactSensitiveValue({
      method: args.method.toUpperCase(),
      path: `/api/v1/webhooks/${trigger.pathToken}`,
      headers: redactedHeaders,
      query: args.query,
      body: args.parsedBody,
      deliveryId,
    }) as Prisma.InputJsonValue;

    let executionId: string;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const exec = await tx.workflowExecution.create({
          data: {
            workspaceId: trigger.workspaceId,
            workflowId: trigger.workflowId,
            workflowVersionId: trigger.workflowVersionId,
            triggerType: "WEBHOOK",
            triggerId: trigger.id,
            status: "QUEUED",
            idempotencyKey: deliveryId ? `wh:${trigger.id}:${deliveryId}` : null,
            triggerPayload: safeTriggerPayload,
            correlationId: args.correlationId || randomUUID(),
            lastSequence: 0,
          },
          select: { id: true, correlationId: true },
        });

        await tx.webhookDelivery.create({
          data: {
            triggerId: trigger.id,
            workspaceId: trigger.workspaceId,
            executionId: exec.id,
            deliveryId,
            status: "ACCEPTED",
            httpMethod: args.method.toUpperCase(),
            contentType: rawContentType,
            payloadBytes: args.rawBody.byteLength,
            headersRedacted: redactedHeaders as Prisma.InputJsonValue,
          },
        });

        await tx.trigger.update({
          where: { id: trigger.id },
          data: { lastTriggeredAt: new Date(), lastErrorCode: null },
        });

        return exec;
      });
      executionId = created.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && deliveryId) {
        const existingDelivery = await this.prisma.webhookDelivery.findUnique({
          where: { triggerId_deliveryId: { triggerId: trigger.id, deliveryId } },
          select: { executionId: true },
        });
        return {
          httpStatus: HttpStatus.OK,
          body: {
            accepted: true,
            deduplicated: true,
            deliveryId,
            executionId: existingDelivery?.executionId ?? null,
          },
        };
      }
      throw err;
    }

    const jobPayload: ExecutionJobPayload = {
      executionId,
      workflowId: trigger.workflowId,
      workflowVersionId: trigger.workflowVersionId,
      workspaceId: trigger.workspaceId,
      correlationId: args.correlationId,
      triggerType: "WEBHOOK",
      triggerId: trigger.id,
    };
    await this.executions.enqueueExecutionJob(jobPayload, `exec-${executionId}`);

    return {
      httpStatus: HttpStatus.ACCEPTED,
      body: {
        accepted: true,
        deduplicated: false,
        executionId,
        workflowVersionId: trigger.workflowVersionId,
        deliveryId,
      },
    };
  }
}
