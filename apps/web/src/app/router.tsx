import {
  Activity,
  FlaskConical,
  History,
  LayoutDashboard,
  Search,
  Settings,
  Sparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { EmptyState } from "@/components/feedback";
import { AppShell, PageHeader, useAppShell } from "@/components/layout";
import { Button, StatusBadge } from "@/components/ui";
import type { BreadcrumbItem } from "@/types/navigation";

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
    <AppShell>
      <Routes>
        <Route
          path="/"
          element={
            <PlaceholderPage
              title="Overview"
              icon={LayoutDashboard}
              statusLabel="Foundation ready"
              emptyTitle="Application shell ready"
              emptyDescription="The FlowForge design system, navigation shell, and routing foundation are installed. Dashboard views and live workspace data will be added in a later phase."
              primaryAction="workflows"
            />
          }
        />
        <Route
          path="/workflows"
          element={
            <PlaceholderPage
              title="Workflows"
              breadcrumbs={[{ label: "Overview", to: "/" }]}
              icon={Workflow}
              statusLabel="Not implemented"
              emptyTitle="Workflows workspace coming next"
              emptyDescription="Workflow listing, creation, and the visual workflow editor are outside Phase 12 scope and will connect to the existing backend workflow APIs in upcoming frontend phases."
              primaryAction="search"
            />
          }
        />
        <Route
          path="/ai-builder"
          element={
            <PlaceholderPage
              title="AI Builder"
              breadcrumbs={[{ label: "Overview", to: "/" }]}
              icon={Sparkles}
              statusLabel="Not implemented"
              emptyTitle="AI Builder interface not yet built"
              emptyDescription="Natural-language workflow proposal generation UI will be implemented in a later phase using the existing backend AI generation contracts."
              primaryAction="overview"
            />
          }
        />
        <Route
          path="/executions"
          element={
            <PlaceholderPage
              title="Executions"
              breadcrumbs={[{ label: "Overview", to: "/" }]}
              icon={Activity}
              statusLabel="Not implemented"
              emptyTitle="Execution monitor not yet built"
              emptyDescription="Execution timelines, node status inspection, and structured log streaming will be integrated here in a later phase."
              primaryAction="overview"
            />
          }
        />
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
        <Route
          path="/version-history"
          element={
            <PlaceholderPage
              title="Version History"
              breadcrumbs={[{ label: "Overview", to: "/" }]}
              icon={History}
              statusLabel="Not implemented"
              emptyTitle="Version History view not yet built"
              emptyDescription="Immutable workflow snapshot browsing, comparison diffs, and restore flows will be implemented here in a later phase."
              primaryAction="overview"
            />
          }
        />
        <Route
          path="/settings"
          element={
            <PlaceholderPage
              title="Settings"
              breadcrumbs={[{ label: "Overview", to: "/" }]}
              icon={Settings}
              statusLabel="Not configured"
              emptyTitle="Settings not yet connected"
              emptyDescription="Workspace preferences, account controls, and integration configuration will be added once authentication and settings views are implemented."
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
    </AppShell>
  );
}
