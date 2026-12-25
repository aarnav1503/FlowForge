import { Fragment, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { ErrorState, LoadingState } from "@/components/feedback";
import { Button } from "@/components/ui";
import { useAuth } from "./auth-provider";

export interface AuthRedirectState {
  from?: string;
}

function SessionScreen({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--bg)] p-6">
      <div className="w-full max-w-[420px]">{children}</div>
    </main>
  );
}

function PendingSession() {
  const { state, restore } = useAuth();
  if (state.status === "error") {
    return (
      <SessionScreen>
        <ErrorState
          title="Could not check your session"
          description={state.message}
          action={
            <Button variant="secondary" onClick={() => void restore()}>
              Try again
            </Button>
          }
        />
      </SessionScreen>
    );
  }
  return (
    <SessionScreen>
      <LoadingState label="Loading FlowForge" description="Checking your session..." />
    </SessionScreen>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === "anonymous") {
    const redirect: AuthRedirectState = state.signedOut
      ? {}
      : { from: `${location.pathname}${location.search}` };
    return <Navigate to="/login" replace state={redirect} />;
  }
  if (state.status !== "authenticated") return <PendingSession />;

  // Keyed by user so no component state survives an account change.
  return <Fragment key={state.user.id}>{children}</Fragment>;
}

/** Login and registration: signed-in visitors go back to where they came from. */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === "authenticated") {
    const from = (location.state as AuthRedirectState | null)?.from;
    return <Navigate to={from ?? "/"} replace />;
  }
  if (state.status !== "anonymous") return <PendingSession />;
  return <>{children}</>;
}
