import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui";
import { AuthProvider } from "@/features/auth/auth-provider";

export interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <AuthProvider>
      <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
    </AuthProvider>
  );
}
