import {
  createCoreNodeRegistry,
  type NodeManifest,
} from "@flowforge/node-sdk/manifest";
import {
  Braces,
  Clock,
  GitBranch,
  GitMerge,
  Globe,
  HelpCircle,
  Play,
  Webhook,
  type LucideIcon,
} from "lucide-react";

/**
 * Single browser-safe singleton registry built directly from `@flowforge/node-sdk/manifest`.
 * Never create a second competing node catalogue inside apps/web.
 */
export const coreNodeRegistry = createCoreNodeRegistry();

export type VisualNodeCategory = "trigger" | "action" | "logic" | "data";

export interface VisualCategoryStyle {
  key: VisualNodeCategory;
  label: string;
  color: string;
  background: string;
  border: string;
}

export const VISUAL_CATEGORY_STYLES: Record<VisualNodeCategory, VisualCategoryStyle> = {
  trigger: {
    key: "trigger",
    label: "Trigger",
    color: "#0F7C77",
    background: "rgba(15, 124, 119, 0.08)",
    border: "rgba(15, 124, 119, 0.28)",
  },
  action: {
    key: "action",
    label: "Action",
    color: "#465A84",
    background: "rgba(70, 90, 132, 0.08)",
    border: "rgba(70, 90, 132, 0.28)",
  },
  logic: {
    key: "logic",
    label: "Logic",
    color: "#85489A",
    background: "rgba(133, 72, 154, 0.08)",
    border: "rgba(133, 72, 154, 0.28)",
  },
  data: {
    key: "data",
    label: "Data",
    color: "#75672F",
    background: "rgba(117, 103, 47, 0.09)",
    border: "rgba(117, 103, 47, 0.28)",
  },
};

export const VISUAL_CATEGORY_ORDER: VisualNodeCategory[] = ["trigger", "action", "logic", "data"];

/**
 * Maps canonical node types to the approved FlowForge visual category palette.
 */
export function getVisualCategory(nodeType: string): VisualNodeCategory {
  switch (nodeType) {
    case "manual_trigger":
    case "webhook_trigger":
      return "trigger";
    case "http_request":
    case "delay":
      return "action";
    case "condition":
    case "merge":
      return "logic";
    case "transform":
      return "data";
    default:
      return "action";
  }
}

const NODE_ICON_MAP: Record<string, LucideIcon> = {
  play: Play,
  webhook: Webhook,
  globe: Globe,
  "git-branch": GitBranch,
  "wand-sparkles": Braces,
  clock: Clock,
  "git-merge": GitMerge,
};

export function getNodeIcon(iconName: string | undefined): LucideIcon {
  if (!iconName) {
    return HelpCircle;
  }
  return NODE_ICON_MAP[iconName] ?? HelpCircle;
}

export function getNodeManifest(type: string, version: number): NodeManifest | undefined {
  return coreNodeRegistry.get(type, version);
}

export function listCanonicalNodeManifests(): NodeManifest[] {
  return coreNodeRegistry.list();
}

export function getGroupedCanonicalNodes(): Array<{
  category: VisualCategoryStyle;
  manifests: NodeManifest[];
}> {
  const all = listCanonicalNodeManifests();
  return VISUAL_CATEGORY_ORDER.map((key) => ({
    category: VISUAL_CATEGORY_STYLES[key],
    manifests: all.filter((manifest) => getVisualCategory(manifest.type) === key),
  })).filter((group) => group.manifests.length > 0);
}
