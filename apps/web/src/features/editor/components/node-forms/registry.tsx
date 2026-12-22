import type { ComponentType } from "react";
import { ConditionForm } from "./condition-form";
import { DelayForm } from "./delay-form";
import { HttpRequestForm } from "./http-request-form";
import { ManualTriggerForm } from "./manual-trigger-form";
import { MergeForm } from "./merge-form";
import { TransformForm } from "./transform-form";
import type { NodeConfigFormProps } from "./types";
import { UnknownNodeForm } from "./unknown-node-form";
import { WebhookTriggerForm } from "./webhook-trigger-form";

export const NODE_CONFIG_FORM_REGISTRY: Readonly<Record<string, ComponentType<NodeConfigFormProps>>> = {
  manual_trigger: ManualTriggerForm,
  webhook_trigger: WebhookTriggerForm,
  http_request: HttpRequestForm,
  condition: ConditionForm,
  transform: TransformForm,
  delay: DelayForm,
  merge: MergeForm,
};

export function resolveNodeConfigForm(nodeType: string): ComponentType<NodeConfigFormProps> {
  return NODE_CONFIG_FORM_REGISTRY[nodeType] ?? UnknownNodeForm;
}

export type { NodeConfigFormProps } from "./types";
