/**
 * Canonical Phase 0 node port & type catalog used for structural graph validation.
 * NOTE: This is static metadata only (NOT a runtime node registry or executor).
 * Phase 4 will supply its runtime NodeRegistry metadata via `options.knownNodes`.
 */
export interface KnownNodePortSpec {
  readonly type: string;
  readonly version: number;
  readonly isTrigger: boolean;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
}

export const CORE_NODE_SPECS_V1: readonly KnownNodePortSpec[] = [
  {
    type: "manual_trigger",
    version: 1,
    isTrigger: true,
    inputs: [],
    outputs: ["output"],
  },
  {
    type: "webhook_trigger",
    version: 1,
    isTrigger: true,
    inputs: [],
    outputs: ["output"],
  },
  {
    type: "set_data",
    version: 1,
    isTrigger: false,
    inputs: ["input"],
    outputs: ["output"],
  },
  {
    type: "condition",
    version: 1,
    isTrigger: false,
    inputs: ["input"],
    outputs: ["true", "false"],
  },
  {
    type: "http_request",
    version: 1,
    isTrigger: false,
    inputs: ["input"],
    outputs: ["output"],
  },
  {
    type: "delay",
    version: 1,
    isTrigger: false,
    inputs: ["input"],
    outputs: ["output"],
  },
  {
    type: "log",
    version: 1,
    isTrigger: false,
    inputs: ["input"],
    outputs: ["output"],
  },
] as const;

export function buildKnownNodeMap(
  specs: readonly KnownNodePortSpec[] = CORE_NODE_SPECS_V1,
): Map<string, KnownNodePortSpec> {
  const map = new Map<string, KnownNodePortSpec>();
  for (const spec of specs) {
    map.set(`${spec.type}@${spec.version}`, spec);
  }
  return map;
}
