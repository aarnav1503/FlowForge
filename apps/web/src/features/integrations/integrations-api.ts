import type { NodeCategory } from "@flowforge/node-sdk/manifest";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import type {
  CreateScheduleTriggerInput,
  CreateWebhookTriggerInput,
  NodeManifestListResponse,
  TriggerDto,
  TriggerListResponse,
  TriggerWithOneTimeSecretDto,
  UpdateTriggerInput,
  WebhookDeliveryListResponse,
} from "./types";

interface RequestOpts {
  workspaceId?: string;
  signal?: AbortSignal;
}

export const DELIVERIES_PAGE_SIZE = 25;

/**
 * Queries the authenticated node-manifest discovery endpoint:
 * `GET /api/v1/nodes?category=&includeDeprecated=`
 */
export function listNodeManifests(
  params: { category?: NodeCategory; includeDeprecated?: boolean } = {},
  opts: RequestOpts = {},
): Promise<NodeManifestListResponse> {
  return apiGet<NodeManifestListResponse>("/nodes", {
    ...opts,
    query: {
      category: params.category,
      includeDeprecated: params.includeDeprecated ? "true" : undefined,
    },
  });
}

/**
 * Lists triggers attached to a single workflow (never exposes secrets).
 * Note: The backend does not provide a global cross-workflow trigger list endpoint.
 */
export function listWorkflowTriggers(
  workflowId: string,
  opts: RequestOpts = {},
): Promise<TriggerListResponse> {
  return apiGet<TriggerListResponse>(
    `/workflows/${encodeURIComponent(workflowId)}/triggers`,
    opts,
  );
}

/**
 * Creates a webhook trigger on a workflow. Returns `webhookSecret` exactly once.
 */
export function createWebhookTrigger(
  workflowId: string,
  input: CreateWebhookTriggerInput,
  opts: RequestOpts = {},
): Promise<TriggerWithOneTimeSecretDto> {
  return apiPost<TriggerWithOneTimeSecretDto>(
    `/workflows/${encodeURIComponent(workflowId)}/triggers/webhook`,
    input,
    opts,
  );
}

/**
 * Creates a scheduled cron trigger with explicit IANA timezone.
 */
export function createScheduleTrigger(
  workflowId: string,
  input: CreateScheduleTriggerInput,
  opts: RequestOpts = {},
): Promise<TriggerDto> {
  return apiPost<TriggerDto>(
    `/workflows/${encodeURIComponent(workflowId)}/triggers/schedule`,
    input,
    opts,
  );
}

/**
 * Updates allowed trigger metadata/configuration fields.
 */
export function updateTrigger(
  triggerId: string,
  input: UpdateTriggerInput,
  opts: RequestOpts = {},
): Promise<TriggerDto> {
  return apiPatch<TriggerDto>(`/triggers/${encodeURIComponent(triggerId)}`, input, opts);
}

export function enableTrigger(triggerId: string, opts: RequestOpts = {}): Promise<TriggerDto> {
  return apiPost<TriggerDto>(`/triggers/${encodeURIComponent(triggerId)}/enable`, undefined, opts);
}

export function disableTrigger(triggerId: string, opts: RequestOpts = {}): Promise<TriggerDto> {
  return apiPost<TriggerDto>(
    `/triggers/${encodeURIComponent(triggerId)}/disable`,
    undefined,
    opts,
  );
}

/**
 * Rotates a webhook trigger's signing secret. Returns the new `webhookSecret` exactly once.
 */
export function rotateTriggerSecret(
  triggerId: string,
  opts: RequestOpts = {},
): Promise<TriggerWithOneTimeSecretDto> {
  return apiPost<TriggerWithOneTimeSecretDto>(
    `/triggers/${encodeURIComponent(triggerId)}/rotate-secret`,
    undefined,
    opts,
  );
}

/**
 * Soft-deletes a trigger while preserving delivery and execution history.
 */
export function deleteTrigger(triggerId: string, opts: RequestOpts = {}): Promise<void> {
  return apiDelete(`/triggers/${encodeURIComponent(triggerId)}`, opts);
}

/**
 * Lists redacted webhook delivery history for a trigger.
 */
export function listTriggerDeliveries(
  triggerId: string,
  params: { limit?: number; cursor?: string } = {},
  opts: RequestOpts = {},
): Promise<WebhookDeliveryListResponse> {
  return apiGet<WebhookDeliveryListResponse>(
    `/triggers/${encodeURIComponent(triggerId)}/deliveries`,
    {
      ...opts,
      query: {
        limit: params.limit ?? DELIVERIES_PAGE_SIZE,
        cursor: params.cursor,
      },
    },
  );
}
