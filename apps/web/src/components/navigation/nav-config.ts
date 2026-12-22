import {
  Activity,
  FlaskConical,
  History,
  LayoutDashboard,
  Settings,
  Sparkles,
  Workflow,
} from "lucide-react";
import type { NavItem } from "@/types/navigation";

export const NAV_ITEMS: NavItem[] = [
  {
    id: "overview",
    label: "Overview",
    path: "/",
    icon: LayoutDashboard,
    group: "primary",
    description: "Workspace summary and system foundation status.",
  },
  {
    id: "workflows",
    label: "Workflows",
    path: "/workflows",
    icon: Workflow,
    group: "primary",
    description: "Workflow definitions and future visual editor workspace.",
  },
  {
    id: "ai-builder",
    label: "AI Builder",
    path: "/ai-builder",
    icon: Sparkles,
    group: "primary",
    description: "Natural-language workflow proposal generation.",
  },
  {
    id: "executions",
    label: "Executions",
    path: "/executions",
    icon: Activity,
    group: "monitor",
    description: "Execution history, node traces, and structured logs.",
  },
  {
    id: "simulations",
    label: "Simulations",
    path: "/simulations",
    icon: FlaskConical,
    group: "monitor",
    description: "Isolated workflow simulation runs with mock inputs.",
  },
  {
    id: "version-history",
    label: "Version History",
    path: "/version-history",
    icon: History,
    group: "monitor",
    description: "Immutable workflow snapshots and graph diffs.",
  },
  {
    id: "settings",
    label: "Settings",
    path: "/settings",
    icon: Settings,
    group: "system",
    description: "Workspace preferences and configuration.",
  },
];
