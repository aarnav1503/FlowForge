import {
  FlaskConical,
  LayoutDashboard,
  Search,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { Suspense, lazy, useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { EmptyState, LoadingState, RouteErrorBoundary } from "@/components/feedback";
import { AppShell, PageHeader, useAppShell } from "@/components/layout";
import { Button, StatusBadge } from "@/components/ui";
import { LoginPage } from "@/features/auth/login-page";
import { RegisterPage } from "@/features/auth/register-page";
import { PublicOnly, RequireAuth } from "@/features/auth/require-auth";
import { OverviewPage } from "@/features/overview";
import type { BreadcrumbItem } from "@/types/navigation";

// Lazy-load heavy feature routes so the initial Overview load never downloads
// React Flow, Socket.IO, graph diffing, AI Builder, or Trigger Manager upfront.
const WorkflowsPage = lazy(() =>
  import("@/features/workflows").then((m) => ({ default: m.WorkflowsPage })),
);
const WorkflowEditorPage = lazy(() =>
  import("@/features/editor").then((m) => ({ default: m.WorkflowEditorPage })),
);
const IntegrationsPage = lazy(() =>
  import("@/features/integrations").then((m) => ({ default: m.IntegrationsPage })),
);
const AiBuilderPage = lazy(() =>
  import("@/features/ai-builder").then((m) => ({ default: m.AiBuilderPage })),
);
const ExecutionsPage = lazy(() =>
  import("@/features/executions").then((m) => ({ default: m.ExecutionsPage })),
);
const SelfHealingPage = lazy(() =>
  import("@/features/self-healing").then((m) => ({ default: m.SelfHealingPage })),
);
const VersionHistoryIndexPage = lazy(() =>
  import("@/features/version-history").then((m) => ({ default: m.VersionHistoryIndexPage })),
);
const VersionHistoryPage = lazy(() =>
  import("@/features/version-history").then((m) => ({ default: m.VersionHistoryPage })),
);

function RouteLoadingFallback() {
  return (
    <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
      <div className="w-full max-w-[420px]">
        <LoadingState label="Loading view" description="Preparing interface module..." />
      </div>
    </main>
  );
}

interface PlaceholderPageProps {
  title: string;
  breadcrumbs?: BreadcrumbItem[];
  icon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
  statusLabel: string;
  primaryAction?: "search" | "overview" | "workflows";
}

function PlaceholderPage({
  title,
  breadcrumbs = [],
  icon,
  emptyTitle,
  emptyDescription,
  statusLabel,
  primaryAction,
}: PlaceholderPageProps) {
  const { mobileMenuTrigger, openSearch } = useAppShell();

  useEffect(() => {
    document.title = title === "Overview" ? "FlowForge" : `FlowForge — ${title}`;
  }, [title]);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={breadcrumbs}
        leading={mobileMenuTrigger}
        metadata={<StatusBadge tone="neutral" label={statusLabel} />}
        actions={
          <Button variant="secondary" onClick={openSearch}>
            <Search aria-hidden="true" />
            <span>Search</span>
          </Button>
        }
      />
      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto w-full max-w-[960px]">
          <EmptyState
            icon={icon}
            title={emptyTitle}
            description={emptyDescription}
            meta={<StatusBadge tone="info" label="Phase 12 foundation" />}
            action={
              primaryAction === "search" ? (
                <Button variant="primary" onClick={openSearch}>
                  <Search aria-hidden="true" />
                  <span>Open navigation search</span>
                </Button>
              ) : primaryAction === "workflows" ? (
                <Button asChild variant="secondary">
                  <Link to="/workflows">Go to Workflows</Link>
                </Button>
              ) : primaryAction === "overview" ? (
                <Button asChild variant="secondary">
                  <Link to="/">Back to Overview</Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      </main>
    </>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        }
      />
      <Route
        path="/register"
        element={
          <PublicOnly>
            <RegisterPage />
          </PublicOnly>
        }
      />
      <Route
        path="*"
        element={
          <RequireAuth>
            <ShellRoutes />
          </RequireAuth>
        }
      />
    </Routes>
  );
}

function ShellRoutes() {
  const location = useLocation();

  return (
    <AppShell>
      <RouteErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/workflows" element={<WorkflowsPage />} />
            <Route path="/workflows/:workflowId" element={<WorkflowEditorPage />} />
            <Route path="/workflows/:workflowId/versions" element={<VersionHistoryPage />} />
            <Route path="/integrations" element={<IntegrationsPage />} />
            <Route path="/ai-builder" element={<AiBuilderPage />} />
            <Route path="/executions" element={<ExecutionsPage />} />
            <Route path="/executions/:executionId/diagnose" element={<SelfHealingPage />} />
            <Route
              path="/simulations"
              element={
                <PlaceholderPage
                  title="Simulations"
                  breadcrumbs={[{ label: "Overview", to: "/" }]}
                  icon={FlaskConical}
                  statusLabel="Not implemented"
                  emptyTitle="Simulations view not yet built"
                  emptyDescription="Isolated workflow simulation controls and mock-input runs will be implemented here in a later phase."
                  primaryAction="overview"
                />
              }
            />
            <Route path="/version-history" element={<VersionHistoryIndexPage />} />
            <Route
              path="/settings"
              element={
                <PlaceholderPage
                  title="Settings"
                  breadcrumbs={[{ label: "Overview", to: "/" }]}
                  icon={Settings}
                  statusLabel="Not configured"
                  emptyTitle="Settings not yet connected"
                  emptyDescription="Workspace preferences and integration configuration will be added once settings views are implemented."
                  primaryAction="overview"
                />
              }
            />
            <Route
              path="*"
              element={
                <PlaceholderPage
                  title="Page not found"
                  breadcrumbs={[{ label: "Overview", to: "/" }]}
                  icon={LayoutDashboard}
                  statusLabel="404"
                  emptyTitle="This route does not exist"
                  emptyDescription="Use the sidebar or navigation search to return to a valid FlowForge section."
                  primaryAction="overview"
                />
              }
            />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </AppShell>
  );
}
