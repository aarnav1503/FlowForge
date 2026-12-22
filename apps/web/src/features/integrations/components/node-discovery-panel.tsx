import {
  NODE_CATEGORIES,
  type NodeCategory,
  type SerializableNodeManifest,
} from "@flowforge/node-sdk/manifest";
import { AlertCircle, CheckCircle2, Info, KeyRound, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingState } from "@/components/feedback";
import { Button, Input, StatusBadge } from "@/components/ui";
import {
  VISUAL_CATEGORY_STYLES,
  coreNodeRegistry,
  getNodeIcon,
  getVisualCategory,
} from "@/features/editor/node-catalog";
import { ApiError, isUnauthenticatedError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { listNodeManifests } from "../integrations-api";

type RegistrySource = "api" | "static_fallback";

export function NodeDiscoveryPanel() {
  const [manifests, setManifests] = useState<SerializableNodeManifest[]>([]);
  const [source, setSource] = useState<RegistrySource>("static_fallback");
  const [sourceNote, setSourceNote] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<NodeCategory | "all">("all");
  const [query, setQuery] = useState("");
  const reqSeqRef = useRef(0);

  const loadRegistry = useCallback(async (signal?: AbortSignal) => {
    const seq = ++reqSeqRef.current;
    setIsLoading(true);
    setSourceNote(null);

    try {
      const response = await listNodeManifests({}, { signal });
      if (signal?.aborted || seq !== reqSeqRef.current) return;
      setManifests(response.items);
      setSource("api");
    } catch (err) {
      if (signal?.aborted || seq !== reqSeqRef.current) return;
      // Honest fallback to the canonical browser-safe manifest package (never fabricated data).
      setManifests(coreNodeRegistry.toSerializableList());
      setSource("static_fallback");
      if (isUnauthenticatedError(err)) {
        setSourceNote(
          "Sign in to query the live GET /api/v1/nodes registry. Showing canonical manifests from @flowforge/node-sdk/manifest.",
        );
      } else if (err instanceof ApiError) {
        setSourceNote(
          `Live node registry returned ${err.status} (${err.message}). Showing canonical manifests from @flowforge/node-sdk/manifest.`,
        );
      } else {
        setSourceNote(
          "Live node registry is currently unreachable. Showing canonical manifests from @flowforge/node-sdk/manifest.",
        );
      }
    } finally {
      if (!signal?.aborted && seq === reqSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadRegistry(controller.signal);
    return () => controller.abort();
  }, [loadRegistry]);

  const availableCategories = useMemo(() => {
    const present = new Set(manifests.map((m) => m.category));
    return NODE_CATEGORIES.filter((cat) => present.has(cat));
  }, [manifests]);

  const filteredManifests = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return manifests.filter((manifest) => {
      if (categoryFilter !== "all" && manifest.category !== categoryFilter) {
        return false;
      }
      if (!normalized) return true;
      return (
        manifest.displayName.toLowerCase().includes(normalized) ||
        manifest.type.toLowerCase().includes(normalized) ||
        manifest.description.toLowerCase().includes(normalized) ||
        manifest.category.toLowerCase().includes(normalized)
      );
    });
  }, [categoryFilter, manifests, query]);

  return (
    <section aria-label="Trigger and node manifest registry" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {source === "api" ? (
            <StatusBadge tone="success" icon={CheckCircle2} label="Live API registry" />
          ) : (
            <StatusBadge tone="info" icon={Info} label="Static manifest package" />
          )}
          <span className="font-mono text-[12px] text-[var(--text-secondary)]">
            {manifests.length} canonical node{manifests.length === 1 ? "" : "s"}
          </span>
        </div>

        <Button
          size="sm"
          variant="secondary"
          disabled={isLoading}
          onClick={() => void loadRegistry()}
        >
          <RefreshCw className={cn(isLoading && "animate-spin")} aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {sourceNote ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
          <span>{sourceNote}</span>
        </div>
      ) : null}

      {/* Filter bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
          <button
            type="button"
            aria-pressed={categoryFilter === "all"}
            onClick={() => setCategoryFilter("all")}
            className={cn(
              "h-7 cursor-pointer rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors",
              categoryFilter === "all"
                ? "border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text)]",
            )}
          >
            All
          </button>
          {availableCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-pressed={categoryFilter === cat}
              onClick={() => setCategoryFilter(cat)}
              className={cn(
                "h-7 cursor-pointer rounded-[6px] border px-2.5 text-[12px] font-medium capitalize transition-colors",
                categoryFilter === cat
                  ? "border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text)]",
              )}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-[260px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--icon-muted)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search node manifests..."
            aria-label="Search node manifests"
            className="pl-8"
          />
        </div>
      </div>

      {isLoading ? (
        <LoadingState label="Loading node registry" description="Querying GET /api/v1/nodes..." />
      ) : filteredManifests.length === 0 ? (
        <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
          No node manifests match the active filters.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredManifests.map((manifest) => {
            const Icon = getNodeIcon(manifest.icon);
            const categoryStyle = VISUAL_CATEGORY_STYLES[getVisualCategory(manifest.type)];
            return (
              <li
                key={`${manifest.type}@${manifest.version}`}
                className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-[6px]"
                    style={{
                      color: categoryStyle.color,
                      backgroundColor: categoryStyle.background,
                    }}
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text)]">
                        {manifest.displayName}
                      </h3>
                      <code className="font-mono text-[12px] text-[var(--text-secondary)]">
                        {manifest.type}@v{manifest.version}
                      </code>
                    </div>
                    <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      {manifest.description}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    tone={manifest.isTrigger ? "info" : "neutral"}
                    label={manifest.isTrigger ? "Trigger" : manifest.category}
                  />
                  <StatusBadge tone="neutral" label={`Simulation: ${manifest.simulationPolicy}`} />
                  {manifest.deprecation.deprecated ? (
                    <StatusBadge tone="warning" label="Deprecated" />
                  ) : null}
                  {manifest.credentialSlots.length > 0 ? (
                    <StatusBadge
                      tone="warning"
                      icon={KeyRound}
                      label={`Credential slot: ${manifest.credentialSlots.map((s) => s.slot).join(", ")}`}
                    />
                  ) : null}
                </div>

                <dl className="grid grid-cols-1 gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5 text-[12px] leading-[16px] sm:grid-cols-2">
                  <div>
                    <dt className="font-medium text-[var(--text-secondary)]">Inputs</dt>
                    <dd className="mt-0.5 font-mono text-[var(--text)]">
                      {manifest.inputs.length === 0
                        ? "None"
                        : manifest.inputs.map((p) => `${p.id} (${p.dataType})`).join(", ")}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[var(--text-secondary)]">Outputs</dt>
                    <dd className="mt-0.5 font-mono text-[var(--text)]">
                      {manifest.outputs.length === 0
                        ? "None"
                        : manifest.outputs.map((p) => `${p.id} (${p.dataType})`).join(", ")}
                    </dd>
                  </div>
                </dl>

                {manifest.credentialSlots.length > 0 ? (
                  <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    Auth types:{" "}
                    <code className="font-mono text-[var(--text)]">
                      {manifest.credentialSlots.flatMap((s) => s.allowedTypes).join(", ")}
                    </code>
                    .{" "}
                    {manifest.type === "webhook_trigger"
                      ? "Managed encrypted in the Triggers API (not inside node JSON)."
                      : "Credential vault not yet exposed; UUID references preserved read-only."}
                  </p>
                ) : null}

                {manifest.documentation?.usageNotes ? (
                  <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    {manifest.documentation.usageNotes}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
