import type { SerializableNodeManifest } from "@flowforge/node-sdk/manifest";

export type TriggerType = "WEBHOOK" | "SCHEDULE";
export type WebhookAuthMode = "HMAC_SHA256" | "HEADER_TOKEN";
export type WebhookExpectedMethod = "POST" | "PUT";
export type ScheduleCatchUpPolicy = "SKIP_MISSED" | "RUN_ONCE";
export type WebhookDeliveryStatus = "ACCEPTED" | "DUPLICATE" | "REJECTED";

export interface WebhookTriggerConfigDto {
  expectedMethod: WebhookExpectedMethod;
  signatureHeader: string;
  timestampHeader: string;
  tokenHeader: string;
  deliveryIdHeader: string;
  allowedContentTypes: string[];
}

export interface ScheduleTriggerConfigDto {
  cronExpression: string;
  timezone: string;
  catchUpPolicy: ScheduleCatchUpPolicy;
  payload: Record<string, unknown>;
}

/**
 * Mirrors SAFE_TRIGGER_SELECT + webhookUrl from apps/api/src/triggers/triggers.service.ts.
 * Never includes ciphertext, IV, authTag, or plaintext signing secrets.
 */
export interface TriggerDto {
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  type: TriggerType;
  name: string;
  enabled: boolean;
  config: WebhookTriggerConfigDto | ScheduleTriggerConfigDto | Record<string, unknown>;
  pathToken: string | null;
  webhookAuthMode: WebhookAuthMode | null;
  secretHint: string | null;
  webhookUrl: string | null;
  nextRunAt: string | null;
  lastTriggeredAt: string | null;
  lastFailureAt: string | null;
  lastErrorCode: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Returned strictly once upon webhook creation or secret rotation.
 * Must be kept only in transient component state and cleared on dialog close.
 */
export interface TriggerWithOneTimeSecretDto extends TriggerDto {
  webhookSecret: string;
}

export interface TriggerListResponse {
  items: TriggerDto[];
}

export interface CreateWebhookTriggerInput {
  name: string;
  enabled: boolean;
  authMode: WebhookAuthMode;
  expectedMethod: WebhookExpectedMethod;
  signatureHeader: string;
  timestampHeader: string;
  tokenHeader: string;
  deliveryIdHeader: string;
  allowedContentTypes: string[];
  workflowVersionId?: string;
}

export interface CreateScheduleTriggerInput {
  name: string;
  enabled: boolean;
  cronExpression: string;
  timezone: string;
  catchUpPolicy: ScheduleCatchUpPolicy;
  payload: Record<string, unknown>;
  workflowVersionId?: string;
}

export interface UpdateTriggerInput {
  name?: string;
  cronExpression?: string;
  timezone?: string;
  catchUpPolicy?: ScheduleCatchUpPolicy;
  expectedMethod?: WebhookExpectedMethod;
  allowedContentTypes?: string[];
  payload?: Record<string, unknown>;
}

export interface WebhookDeliveryDto {
  id: string;
  triggerId: string;
  executionId: string | null;
  deliveryId: string | null;
  status: WebhookDeliveryStatus;
  httpMethod: string;
  contentType: string | null;
  payloadBytes: number;
  headersRedacted: Record<string, unknown>;
  errorCode: string | null;
  receivedAt: string;
}

export interface WebhookDeliveryListResponse {
  items: WebhookDeliveryDto[];
  pageInfo: {
    hasMore: boolean;
  };
}

export interface NodeManifestListResponse {
  items: SerializableNodeManifest[];
  total: number;
}

export type IntegrationsTab = "overview" | "registry" | "triggers";
