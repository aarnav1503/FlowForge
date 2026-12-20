import { useCallback, useEffect, useState } from "react";
import { Activity, Database, RefreshCw, Server, Workflow } from "lucide-react";
import { APP_NAME } from "@flowforge/shared";
import { WORKFLOW_SCHEMA_VERSION } from "@flowforge/workflow-schema";
import type { NodeCategory } from "@flowforge/node-sdk/manifest";
import { Button } from "@/components/ui/button";
import { getWebEnv } from "@/env";

interface ReadinessResponse {
  status: "ready" | "not_ready";
  checks?: {
    database?: { status: "up" | "down" };
    redis?: { status: "up" | "down" };
  };
}

type CheckState = "loading" | "ok" | "degraded" | "unreachable";

const BROWSER_SAFE_CATEGORY_CHECK: NodeCategory = "trigger";

export function App() {
  const [liveState, setLiveState] = useState<CheckState>("loading");
  const [readyState, setReadyState] = useState<CheckState>("loading");
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);

  const checkHealth = useCallback(async () => {
    const { VITE_API_BASE_URL } = getWebEnv();
    setLiveState("loading");
    setReadyState("loading");

    try {
      const liveRes = await fetch(`${VITE_API_BASE_URL}/health/live`);
      setLiveState(liveRes.ok ? "ok" : "degraded");
    } catch {
      setLiveState("unreachable");
    }

    try {
      const readyRes = await fetch(`${VITE_API_BASE_URL}/health/ready`);
      const body = (await readyRes.json()) as ReadinessResponse;
      setReadiness(body);
      setReadyState(readyRes.ok && body.status === "ready" ? "ok" : "degraded");
    } catch {
      setReadiness(null);
      setReadyState("unreachable");
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-12">
      <header className="flex items-center justify-between gap-4 border-b border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <Workflow className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{APP_NAME}</h1>
            <p className="text-sm text-slate-400">
              Phase 1 — Repository &amp; Infrastructure Foundation (Schema v
              {WORKFLOW_SCHEMA_VERSION}, SDK manifest ok: {BROWSER_SAFE_CATEGORY_CHECK})
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => void checkHealth()}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Recheck
        </Button>
      </header>

      <section className="grid gap-4 sm:grid-cols-3" aria-label="Service status">
        <StatusCard
          icon={<Server className="h-4 w-4" aria-hidden="true" />}
          label="API Liveness"
          value={liveState}
        />
        <StatusCard
          icon={<Database className="h-4 w-4" aria-hidden="true" />}
          label="PostgreSQL"
          value={readiness?.checks?.database?.status ?? readyState}
        />
        <StatusCard
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
          label="Redis"
          value={readiness?.checks?.redis?.status ?? readyState}
        />
      </section>

      <footer className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">
        Application shell only. Workflow CRUD, visual editor, execution engine, simulation, and AI
        modules are intentionally excluded in Phase 1.
      </footer>
    </main>
  );
}

function StatusCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  const tone =
    value === "ok" || value === "up"
      ? "text-emerald-400"
      : value === "loading"
        ? "text-slate-400"
        : "text-amber-400";

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-400">
        {icon}
        {label}
      </div>
      <div className={`mt-2 text-base font-semibold ${tone}`}>{value}</div>
    </div>
  );
}
