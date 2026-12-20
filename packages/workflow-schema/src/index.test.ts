import { describe, expect, it } from "vitest";
import { WORKFLOW_SCHEMA_VERSION, workflowDefinitionShellSchema } from "./index.js";

describe("@flowforge/workflow-schema baseline", () => {
  it("accepts a minimal empty v1.0 workflow definition shell", () => {
    const parsed = workflowDefinitionShellSchema.parse({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      nodes: [],
      edges: [],
    });
    expect(parsed.schemaVersion).toBe("1.0");
  });

  it("rejects unsupported schemaVersion values", () => {
    const result = workflowDefinitionShellSchema.safeParse({
      schemaVersion: "2.0",
      nodes: [],
      edges: [],
    });
    expect(result.success).toBe(false);
  });
});
