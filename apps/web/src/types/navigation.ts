import type { LucideIcon } from "lucide-react";

export type NavSectionGroup = "primary" | "monitor" | "system";

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  group: NavSectionGroup;
  description: string;
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
}
