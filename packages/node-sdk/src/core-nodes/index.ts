import type { NodeManifest } from "../manifest.js";
import { NodeManifestRegistry } from "../registry.js";
import { conditionManifest } from "./condition.js";
import { delayManifest } from "./delay.js";
import { httpRequestManifest } from "./http-request.js";
import { manualTriggerManifest } from "./manual-trigger.js";
import { mergeManifest } from "./merge.js";
import { transformManifest } from "./transform.js";
import { webhookTriggerManifest } from "./webhook-trigger.js";

export const CORE_NODE_MANIFESTS: readonly NodeManifest[] = [
  manualTriggerManifest as NodeManifest,
  webhookTriggerManifest as NodeManifest,
  httpRequestManifest as NodeManifest,
  conditionManifest as NodeManifest,
  transformManifest as NodeManifest,
  delayManifest as NodeManifest,
  mergeManifest as NodeManifest,
] as const;

export function createCoreNodeRegistry(): NodeManifestRegistry {
  const registry = new NodeManifestRegistry();
  for (const manifest of CORE_NODE_MANIFESTS) {
    registry.register(manifest);
  }
  return registry;
}

export * from "./manual-trigger.js";
export * from "./webhook-trigger.js";
export * from "./http-request.js";
export * from "./condition.js";
export * from "./transform.js";
export * from "./delay.js";
export * from "./merge.js";
