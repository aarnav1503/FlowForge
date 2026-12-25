import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui";
import { AuthContext, type AuthContextValue } from "@/features/auth/auth-provider";

const workspace = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Test User's Workspace",
  slug: "test-user",
  isPersonal: true,
  role: "OWNER" as const,
};

const user = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "test.user@flowforge.test",
  displayName: "Test User",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastLoginAt: null,
};

const value: AuthContextValue = {
  state: { status: "authenticated", user, workspaces: [workspace] },
  user,
  workspaces: [workspace],
  workspace,
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  restore: async () => {},
};

/** AppProviders for feature tests that start past sign-in; auth itself has its own tests. */
export function SignedInProviders({ children }: { children: ReactNode }) {
  return (
    <AuthContext.Provider value={value}>
      <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
    </AuthContext.Provider>
  );
}
