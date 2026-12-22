import { Clock, Info, KeyRound, Lock, Plug, RefreshCw, Webhook } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import { listCanonicalNodeManifests } from "@/features/editor/node-catalog";
import type { WorkflowSummary } from "@/features/workflows/types";
import { listWorkflows } from "@/features/workflows/workflows-api";
import { isUnauthenticatedError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { NodeDiscoveryPanel } from "./components/node-discovery-panel";
import { WorkflowTriggersManager } from "./components/workflow-triggers-manager";
import type { IntegrationsTab } from "./types";

function parseInitialTab(raw: string | null): IntegrationsTab {
  if (raw === "registry" || raw === "triggers") return raw;
  return "overview";
}

export function IntegrationsPage() {
  const { mobileMenuTrigger } = useAppShell();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tab, setTab] = useState<IntegrationsTab>(() => parseInitialTab(searchParams.get("tab")));
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [workflowsLoading, setWorkflowsLoading] = useState(false);
  const [workflowsError, setWorkflowsError] = useState<Error | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>(
    () => searchParams.get("workflowId") ?? "",
  );
  const wfReqSeqRef = useRef(0);

  useEffect(() => {
    document.title = "FlowForge — Integrations & Triggers";
  }, []);

  const credentialBearingNodes = useMemo(
    () =>
      listCanonicalNodeManifests().filter(
        (m) => Array.isArray(m.credentialSlots) && m.credentialSlots.length > 0,
      ),
    [],
  );

  const loadWorkflows = useCallback(async (signal?: AbortSignal) => {
    const seq = ++wfReqSeqRef.current;
    setWorkflowsLoading(true);
    setWorkflowsError(null);
    try {
      const res = await listWorkflows({ limit: 50, signal });
      if (signal?.aborted || seq !== wfReqSeqRef.current) return;
      setWorkflows(res.items);
      setSelectedWorkflowId((prev) => {
        if (prev && res.items.some((w) => w.id === prev)) return prev;
        return res.items[0]?.id ?? "";
      });
    } catch (err) {
      if (signal?.aborted || seq !== wfReqSeqRef.current) return;
      setWorkflowsError(err instanceof Error ? err : new Error("Failed to load workflows."));
    } finally {
      if (!signal?.aborted && seq === wfReqSeqRef.current) {
        setWorkflowsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (tab !== "triggers") return;
    const controller = new AbortController();
    void loadWorkflows(controller.signal);
    return () => controller.abort();
  }, [loadWorkflows, tab]);

  const handleTabChange = (next: string) => {
    const resolved = parseInitialTab(next);
    setTab(resolved);
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("tab", resolved);
        return params;
      },
      { replace: true },
    );
  };

  const handleSelectWorkflow = (workflowId: string) => {
    setSelectedWorkflowId(workflowId);
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("tab", "triggers");
        params.set("workflowId", workflowId);
        return params;
      },
      { replace: true },
    );
  };

  const selectedWorkflow = workflows.find((w) => w.id === selectedWorkflowId) ?? null;

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Registered trigger endpoints, node manifests, and external integration status."
        leading={mobileMenuTrigger}
        metadata={<StatusBadge tone="neutral" label="0 external providers registered" />}
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5">
          <Tabs value={tab} onValueChange={handleTabChange}>
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="overview">Providers &amp; Connections</TabsTrigger>
              <TabsTrigger value="triggers">Workflow Triggers</TabsTrigger>
              <TabsTrigger value="registry">Node &amp; Trigger Registry</TabsTrigger>
            </TabsList>

            {/* OVERVIEW & CONNECTIONS TAB */}
            <TabsContent value="overview" className="mt-4 flex flex-col gap-5">
              {/* Trigger capabilities summary */}
              <section
                aria-label="Supported trigger mechanisms"
                className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="ff-text-section-title text-[var(--text)]">
                      Supported Trigger Mechanisms
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                      Execution entry points backed by the FlowForge API and worker scheduler.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleTabChange("triggers")}
                  >
                    Manage workflow triggers
                  </Button>
                </div>

                <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <li className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[var(--text)]">
                        Manual trigger
                      </span>
                      <StatusBadge tone="success" label="Available" />
                    </div>
                    <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      Node <code className="font-mono">manual_trigger</code>. Started interactively
                      from Runs mode or via the Executions API.
                    </p>
                  </li>
                  <li className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text)]">
                        <Webhook className="size-3.5 text-[var(--icon-muted)]" aria-hidden="true" />
                        <span>Webhook triggers</span>
                      </span>
                      <StatusBadge tone="success" label="API available" />
                    </div>
                    <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      Authenticated <code className="font-mono">POST</code>/<code className="font-mono">PUT</code>{" "}
                      endpoints with HMAC-SHA256 or header-token verification and redacted delivery logs.
                    </p>
                  </li>
                  <li className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text)]">
                        <Clock className="size-3.5 text-[var(--icon-muted)]" aria-hidden="true" />
                        <span>Scheduled triggers</span>
                      </span>
                      <StatusBadge tone="success" label="API available" />
                    </div>
                    <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      Managed via the Triggers API with 5-field cron, IANA timezone, and bounded
                      catch-up (no separate canvas node type).
                    </p>
                  </li>
                </ul>
              </section>

              {/* External Integration Providers */}
              <section
                aria-label="External integration providers"
                className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="ff-text-section-title text-[var(--text)]">
                      External Integration Providers
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                      Only providers registered by the backend appear here.
                    </p>
                  </div>
                  <StatusBadge tone="neutral" label="Not registered" />
                </div>

                <EmptyState
                  icon={Plug}
                  title="No concrete integration providers registered"
                  description="The shared SDK defines the abstract IntegrationRegistry contract, but no third-party provider adapters (such as Slack, GitHub, or Stripe) are registered in this backend yet. Outbound integrations currently use the generic HTTP Request node."
                  action={
                    <Button variant="secondary" onClick={() => handleTabChange("registry")}>
                      Browse node registry
                    </Button>
                  }
                />
              </section>

              {/* Connections & Credential Vault status */}
              <section
                aria-label="Connections and credential vault"
                className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-4 text-[var(--icon-muted)]" aria-hidden="true" />
                    <h2 className="ff-text-section-title text-[var(--text)]">
                      Connections &amp; Credential Vault
                    </h2>
                  </div>
                  <StatusBadge tone="warning" label="Vault unavailable" />
                </div>

                <div
                  role="note"
                  className="flex items-start gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]"
                >
                  <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                  <span>
                    The backend does not currently expose connection-management or credential-vault
                    endpoints. Never store raw API keys, bearer tokens, or passwords in workflow
                    definitions, node headers, browser storage, or URLs. Webhook signing secrets are
                    encrypted separately at rest via AES-256-GCM inside the Triggers API.
                  </span>
                </div>

                <div className="overflow-x-auto rounded-[6px] border border-[var(--border)]">
                  <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--bg)]">
                        <th className="h-9 px-3 font-medium text-[var(--text-secondary)]">Node</th>
                        <th className="h-9 px-3 font-medium text-[var(--text-secondary)]">
                          Credential slot
                        </th>
                        <th className="h-9 px-3 font-medium text-[var(--text-secondary)]">
                          Allowed types
                        </th>
                        <th className="h-9 px-3 font-medium text-[var(--text-secondary)]">
                          Current mechanism
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {credentialBearingNodes.flatMap((manifest) =>
                        (manifest.credentialSlots ?? []).map((slot) => (
                          <tr key={`${manifest.type}.${slot.slot}`}>
                            <td className="px-3 py-2.5 font-mono text-[var(--text)]">
                              {manifest.type}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[var(--text)]">
                              {slot.slot}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[var(--text-secondary)]">
                              {slot.allowedTypes.join(", ")}
                            </td>
                            <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                              {manifest.type === "webhook_trigger"
                                ? "Encrypted signing secret managed via Triggers API (one-time reveal)."
                                : "No vault API exposed; UUID credential references preserved read-only."}
                            </td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </TabsContent>

            {/* WORKFLOW TRIGGERS TAB */}
            <TabsContent value="triggers" className="mt-4 flex flex-col gap-4">
              <div
                role="note"
                className="flex items-start gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]"
              >
                <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                <span>
                  The backend scopes trigger listings per workflow (there is no global
                  cross-workflow trigger endpoint). Select a workflow below to manage its webhook
                  and scheduled triggers.
                </span>
              </div>

              {workflowsLoading ? (
                <LoadingState
                  label="Loading workflows"
                  description="Fetching workspace workflows for trigger management..."
                />
              ) : workflowsError ? (
                isUnauthenticatedError(workflowsError) ? (
                  <EmptyState
                    icon={Lock}
                    title="Authentication required"
                    description="Sign in is required to load workflows and manage live triggers."
                    meta={<StatusBadge tone="warning" label="Not signed in" />}
                    action={<Button onClick={() => void loadWorkflows()}>Retry</Button>}
                  />
                ) : (
                  <ErrorState
                    title="Unable to load workflows"
                    description={workflowsError.message}
                    action={<Button onClick={() => void loadWorkflows()}>Retry</Button>}
                  />
                )
              ) : workflows.length === 0 ? (
                <EmptyState
                  icon={Webhook}
                  title="No workflows available"
                  description="Create a workflow before registering webhook or scheduled triggers."
                  action={
                    <Button asChild variant="secondary">
                      <Link to="/workflows">Go to Workflows</Link>
                    </Button>
                  }
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-end gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4">
                    <div className="flex min-w-[240px] flex-1 flex-col gap-1.5">
                      <label
                        htmlFor="triggers-workflow-select"
                        className="text-[12px] font-medium text-[var(--text)]"
                      >
                        Workflow
                      </label>
                      <Select value={selectedWorkflowId} onValueChange={handleSelectWorkflow}>
                        <SelectTrigger id="triggers-workflow-select" className="bg-[var(--surface)]">
                          <SelectValue placeholder="Select a workflow" />
                        </SelectTrigger>
                        <SelectContent>
                          {workflows.map((wf) => (
                            <SelectItem key={wf.id} value={wf.id}>
                              {wf.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={workflowsLoading}
                      onClick={() => void loadWorkflows()}
                    >
                      <RefreshCw className={cn(workflowsLoading && "animate-spin")} aria-hidden="true" />
                      <span>Refresh workflows</span>
                    </Button>

                    {selectedWorkflow ? (
                      <Button asChild size="sm" variant="ghost">
                        <Link to={`/workflows/${encodeURIComponent(selectedWorkflow.id)}`}>
                          Open in editor
                        </Link>
                      </Button>
                    ) : null}
                  </div>

                  {selectedWorkflow ? (
                    <WorkflowTriggersManager key={selectedWorkflow.id} workflow={selectedWorkflow} />
                  ) : null}
                </>
              )}
            </TabsContent>

            {/* NODE & TRIGGER REGISTRY TAB */}
            <TabsContent value="registry" className="mt-4">
              <NodeDiscoveryPanel />
            </TabsContent>
          </Tabs>
        </div>
      </main>
    </>
  );
}
