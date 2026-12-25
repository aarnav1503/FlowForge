import {
  ChevronsUpDown,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  User,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { useAuth } from "@/features/auth/auth-provider";
import { cn } from "@/lib/utils";
import type { NavItem } from "@/types/navigation";
import { NAV_ITEMS } from "./nav-config";

function formatRole(role: string): string {
  return role.charAt(0) + role.slice(1).toLowerCase();
}

export function FlowForgeLogoMark() {
  return (
    <span
      className="flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent)] text-white"
      aria-hidden="true"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      >
        <path d="M6 6v5q0 6 6 6h6" />
        <circle cx="6" cy="6" r="2.4" fill="currentColor" stroke="none" />
        <circle cx="18" cy="17" r="2.4" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

interface SidebarTooltipProps {
  enabled: boolean;
  label: string;
  children: ReactNode;
}

function SidebarTooltip({ enabled, label, children }: SidebarTooltipProps) {
  if (!enabled) {
    return children;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSearch: () => void;
  onNavigate?: () => void;
  showCollapseToggle?: boolean;
  className?: string;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  onOpenSearch,
  onNavigate,
  showCollapseToggle = true,
  className,
}: SidebarProps) {
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const { user, workspace, workspaces, logout } = useAuth();
  const workspaceName = workspace?.name ?? "No workspace";
  const accountName = user?.displayName ?? "Account";

  const handleSignOut = async () => {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await logout();
    } catch {
      setSignOutError("Sign out failed, so you are still signed in. Please try again.");
      setSigningOut(false);
    }
  };

  const primaryItems = NAV_ITEMS.filter((item) => item.group === "primary");
  const monitorItems = NAV_ITEMS.filter((item) => item.group === "monitor");
  const systemItems = NAV_ITEMS.filter((item) => item.group === "system");

  const renderNavItem = (item: NavItem) => {
    const Icon = item.icon;
    return (
      <SidebarTooltip key={item.id} enabled={collapsed} label={item.label}>
        <NavLink
          to={item.path}
          end={item.path === "/"}
          onClick={onNavigate}
          aria-label={collapsed ? item.label : undefined}
          className={({ isActive }) =>
            cn(
              "group relative flex h-8 w-full items-center gap-2.5 rounded-[6px] px-2 text-[13px] leading-[20px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sidebar-focus)]",
              collapsed && "justify-center px-0",
              isActive
                ? "bg-[var(--sidebar-raised)] font-medium text-white"
                : "font-normal text-[var(--sidebar-text)] hover:bg-[var(--sidebar-raised)] hover:text-white",
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-r-[2px] bg-[var(--accent)]"
                />
              ) : null}
              <Icon
                className={cn(
                  "size-4 shrink-0 transition-colors",
                  isActive
                    ? "text-[var(--sidebar-active-icon)]"
                    : "text-[var(--sidebar-muted)] group-hover:text-white",
                )}
                aria-hidden="true"
              />
              {!collapsed ? <span className="truncate">{item.label}</span> : null}
            </>
          )}
        </NavLink>
      </SidebarTooltip>
    );
  };

  return (
    <>
      <aside
        data-collapsed={collapsed ? "true" : "false"}
        aria-label="Application sidebar"
        className={cn(
          "ff-sidebar flex h-full min-h-0 flex-col border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] text-[var(--sidebar-text)] transition-[width] duration-150",
          collapsed ? "w-[var(--sidebar-collapsed-width)] px-2 py-3" : "w-[var(--sidebar-width)] p-3",
          className,
        )}
      >
        {/* Brand header */}
        <div
          className={cn(
            "mb-3 flex h-8 items-center",
            collapsed ? "justify-center" : "gap-2.5 px-1.5",
          )}
        >
          <FlowForgeLogoMark />
          {!collapsed ? (
            <span className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-white">
              FlowForge
            </span>
          ) : null}
        </div>

        {/* Workspace switcher */}
        <SidebarTooltip enabled={collapsed} label={`Workspace: ${workspaceName}`}>
          <button
            type="button"
            onClick={() => setWorkspaceDialogOpen(true)}
            aria-label={collapsed ? "Switch workspace" : undefined}
            className={cn(
              "flex h-11 w-full cursor-pointer items-center rounded-[8px] border border-transparent text-left transition-colors hover:bg-[var(--sidebar-raised)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sidebar-focus)]",
              collapsed ? "justify-center px-0" : "gap-2.5 px-2",
            )}
          >
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-[var(--sidebar-raised)] text-[12px] leading-[16px] font-semibold text-white"
              aria-hidden="true"
            >
              {workspaceName.charAt(0).toUpperCase()}
            </span>
            {!collapsed ? (
              <>
                <span className="grid min-w-0 flex-1 leading-[16px]">
                  <span className="truncate text-[13px] font-medium text-white">
                    {workspaceName}
                  </span>
                  <span className="truncate text-[12px] text-[var(--sidebar-muted)]">
                    {workspace ? `${formatRole(workspace.role)} workspace` : "Workspace"}
                  </span>
                </span>
                <ChevronsUpDown
                  className="size-3.5 shrink-0 text-[var(--sidebar-muted)]"
                  aria-hidden="true"
                />
              </>
            ) : null}
          </button>
        </SidebarTooltip>

        {/* Search entry */}
        <SidebarTooltip enabled={collapsed} label="Search (⌘K)">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search navigation"
            className={cn(
              "mt-2 flex h-8 w-full cursor-pointer items-center rounded-[6px] border border-[var(--sidebar-border)] bg-transparent text-[13px] leading-[20px] text-[var(--sidebar-muted)] transition-colors hover:bg-[var(--sidebar-raised)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sidebar-focus)]",
              collapsed ? "justify-center px-0" : "gap-2 px-2",
            )}
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
            {!collapsed ? (
              <>
                <span className="truncate">Search</span>
                <kbd className="ml-auto font-mono text-[12px] leading-[16px] text-[var(--sidebar-muted)]">
                  ⌘K
                </kbd>
              </>
            ) : null}
          </button>
        </SidebarTooltip>

        {/* Primary navigation */}
        <nav aria-label="Main navigation" className="mt-4 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {primaryItems.map(renderNavItem)}

          {/* Monitor group */}
          {!collapsed ? (
            <div className="px-2 pt-5 pb-1 text-[12px] leading-[16px] font-medium text-[var(--sidebar-muted)]">
              Monitor
            </div>
          ) : (
            <div aria-hidden="true" className="my-2 h-px bg-[var(--sidebar-border)]" />
          )}
          {monitorItems.map(renderNavItem)}

          {/* Settings pinned to bottom of nav stack */}
          <div className="mt-auto pt-4 flex flex-col gap-0.5">
            {systemItems.map(renderNavItem)}
          </div>
        </nav>

        {/* Collapse toggle + profile footer */}
        <div className="mt-2 flex flex-col gap-1 border-t border-[var(--sidebar-border)] pt-2">
          {showCollapseToggle ? (
            <SidebarTooltip
              enabled={collapsed}
              label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-expanded={!collapsed}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center rounded-[6px] text-[13px] leading-[20px] text-[var(--sidebar-muted)] transition-colors hover:bg-[var(--sidebar-raised)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sidebar-focus)]",
                  collapsed ? "justify-center px-0" : "gap-2.5 px-2",
                )}
              >
                {collapsed ? (
                  <PanelLeftOpen className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <>
                    <PanelLeftClose className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">Collapse</span>
                  </>
                )}
              </button>
            </SidebarTooltip>
          ) : null}

          <SidebarTooltip enabled={collapsed} label={`Account: ${accountName}`}>
            <button
              type="button"
              onClick={() => setProfileDialogOpen(true)}
              aria-label={`Account: ${accountName}`}
              className={cn(
                "flex h-11 w-full cursor-pointer items-center rounded-[6px] text-left transition-colors hover:bg-[var(--sidebar-raised)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sidebar-focus)]",
                collapsed ? "justify-center px-0" : "gap-2.5 px-2",
              )}
            >
              <span
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--sidebar-raised)] text-[var(--sidebar-text)]"
                aria-hidden="true"
              >
                <User className="size-3.5" />
              </span>
              {!collapsed ? (
                <>
                  <span className="grid min-w-0 flex-1 leading-[16px]">
                    <span className="truncate text-[13px] font-medium text-white">
                      {accountName}
                    </span>
                    <span className="truncate text-[12px] text-[var(--sidebar-muted)]">
                      {user?.email}
                    </span>
                  </span>
                  <MoreHorizontal
                    className="size-4 shrink-0 text-[var(--sidebar-muted)]"
                    aria-hidden="true"
                  />
                </>
              ) : null}
            </button>
          </SidebarTooltip>
        </div>
      </aside>

      <Dialog open={workspaceDialogOpen} onOpenChange={setWorkspaceDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Workspaces</DialogTitle>
            <DialogDescription>
              You are working in {workspaceName}. Switching workspaces is not available yet.
            </DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-1">
            {workspaces.map((item) => (
              <li
                key={item.id}
                aria-current={item.id === workspace?.id ? "true" : undefined}
                className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--border)] px-3 py-2 text-[13px] leading-[20px] aria-[current=true]:border-[var(--accent)]"
              >
                <span className="truncate font-medium">{item.name}</span>
                <span className="shrink-0 text-[var(--text-secondary)]">{formatRole(item.role)}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setWorkspaceDialogOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={profileDialogOpen} onOpenChange={setProfileDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Account</DialogTitle>
            <DialogDescription>
              Signed in as {accountName} ({user?.email}).
            </DialogDescription>
          </DialogHeader>
          {signOutError ? (
            <p role="alert" className="text-[13px] leading-[20px] text-[var(--error)]">
              {signOutError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setProfileDialogOpen(false)}>
              Close
            </Button>
            <Button variant="primary" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
