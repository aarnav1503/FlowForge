import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "flowforge.sidebar.collapsed";

export const BREAKPOINTS = {
  compactSidebar: 1180,
  adaptedLayout: 900,
  mobileDrawer: 768,
} as const;

function readViewportWidth(): number {
  if (typeof window === "undefined") {
    return 1440;
  }
  return window.innerWidth || 1440;
}

function readStoredCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export interface SidebarState {
  isCollapsed: boolean;
  isCompactViewport: boolean;
  isAdaptedViewport: boolean;
  isMobileViewport: boolean;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
  toggleCollapsed: () => void;
}

export function useSidebarState(): SidebarState {
  const [viewportWidth, setViewportWidth] = useState<number>(readViewportWidth);
  const [userCollapsed, setUserCollapsed] = useState<boolean>(readStoredCollapsed);
  const [compactOverride, setCompactOverride] = useState<boolean | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      const nextWidth = readViewportWidth();
      setViewportWidth(nextWidth);
      if (nextWidth > BREAKPOINTS.compactSidebar) {
        setCompactOverride(null);
      }
      if (nextWidth > BREAKPOINTS.mobileDrawer) {
        setMobileOpen(false);
      }
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isMobileViewport = viewportWidth <= BREAKPOINTS.mobileDrawer;
  const isAdaptedViewport = viewportWidth <= BREAKPOINTS.adaptedLayout;
  const isCompactViewport = viewportWidth <= BREAKPOINTS.compactSidebar;

  const isCollapsed = isMobileViewport
    ? false
    : isCompactViewport
      ? (compactOverride ?? true)
      : userCollapsed;

  const toggleCollapsed = useCallback(() => {
    if (isMobileViewport) {
      setMobileOpen((open) => !open);
      return;
    }

    if (isCompactViewport) {
      setCompactOverride((prev) => !(prev ?? true));
      return;
    }

    setUserCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted browsing contexts.
      }
      return next;
    });
  }, [isCompactViewport, isMobileViewport]);

  return {
    isCollapsed,
    isCompactViewport,
    isAdaptedViewport,
    isMobileViewport,
    mobileOpen,
    setMobileOpen,
    toggleCollapsed,
  };
}
