import { Menu } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { CommandSearchDialog, Sidebar } from "@/components/navigation";
import { Dialog, DialogContent, DialogTitle, IconButton } from "@/components/ui";
import { useSidebarState } from "@/hooks/use-sidebar-state";

interface ShellContextValue {
  mobileMenuTrigger: ReactNode;
  openSearch: () => void;
}

const ShellContext = createContext<ShellContextValue>({
  mobileMenuTrigger: null,
  openSearch: () => {},
});

export function useAppShell(): ShellContextValue {
  return useContext(ShellContext);
}

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const sidebar = useSidebarState();
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const mobileMenuTrigger = sidebar.isMobileViewport ? (
    <IconButton
      aria-label="Open navigation menu"
      variant="ghost"
      size="default"
      onClick={() => sidebar.setMobileOpen(true)}
    >
      <Menu className="size-4" aria-hidden="true" />
    </IconButton>
  ) : null;

  return (
    <ShellContext.Provider value={{ mobileMenuTrigger, openSearch: () => setSearchOpen(true) }}>
      <div className="flex h-dvh w-full overflow-hidden bg-[var(--bg)] text-[var(--text)]">
        <a
          href="#main-content"
          className="sr-only z-50 rounded-[6px] bg-[var(--accent)] px-3 py-2 text-[13px] font-medium text-white shadow-[var(--shadow-dialog)] focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:outline-2 focus:outline-offset-2 focus:outline-[var(--accent)]"
        >
          Skip to main content
        </a>

        {/* Desktop & tablet sidebar */}
        {!sidebar.isMobileViewport ? (
          <div className="h-full shrink-0">
            <Sidebar
              collapsed={sidebar.isCollapsed}
              onToggleCollapse={sidebar.toggleCollapsed}
              onOpenSearch={() => setSearchOpen(true)}
            />
          </div>
        ) : null}

        {/* Mobile drawer sidebar */}
        {sidebar.isMobileViewport ? (
          <Dialog open={sidebar.mobileOpen} onOpenChange={sidebar.setMobileOpen}>
            <DialogContent
              showClose={false}
              className="top-0 left-0 h-dvh max-h-dvh w-[min(264px,calc(100vw-48px))] translate-x-0 translate-y-0 gap-0 rounded-none border-0 bg-[var(--sidebar)] p-0"
            >
              <DialogTitle className="sr-only">Navigation menu</DialogTitle>
              <Sidebar
                collapsed={false}
                showCollapseToggle={false}
                onToggleCollapse={() => sidebar.setMobileOpen(false)}
                onOpenSearch={() => {
                  sidebar.setMobileOpen(false);
                  setSearchOpen(true);
                }}
                onNavigate={() => sidebar.setMobileOpen(false)}
                className="w-full"
              />
            </DialogContent>
          </Dialog>
        ) : null}

        {/* Main workspace area */}
        <div
          id="main-content"
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col overflow-hidden focus:outline-none"
        >
          {children}
        </div>

        <CommandSearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </ShellContext.Provider>
  );
}
