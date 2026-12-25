import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isUnauthenticatedError, onSessionExpired } from "@/lib/api-client";
import { releaseSessionResources } from "@/lib/session-events";
import * as authApi from "./auth-api";
import type { LoginInput, RegisterInput, SessionProfile, SessionWorkspace } from "./auth-api";

/** Tells other tabs that someone signed in or out. Never holds user data or tokens. */
const AUTH_EVENT_KEY = "flowforge:auth:event";

type AuthState =
  | { status: "loading" }
  /** The session could not be checked (network, rate limit, server error). */
  | { status: "error"; message: string }
  | { status: "anonymous"; signedOut: boolean }
  | ({ status: "authenticated" } & SessionProfile);

export interface AuthContextValue {
  state: AuthState;
  user: SessionProfile["user"] | null;
  workspaces: SessionWorkspace[];
  /** The workspace the API uses when no X-Workspace-Id is sent: personal, else earliest. */
  workspace: SessionWorkspace | null;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  restore: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

function announce(event: "signed-in" | "signed-out"): void {
  try {
    window.localStorage.setItem(AUTH_EVENT_KEY, `${event}:${Date.now()}`);
  } catch {
    // Other tabs will find out on their next request.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const userIdRef = useRef<string | null>(null);
  // Bumped on every session change so a slow earlier check cannot overwrite it.
  const versionRef = useRef(0);

  const startSession = useCallback((profile: SessionProfile) => {
    versionRef.current += 1;
    if (userIdRef.current && userIdRef.current !== profile.user.id) releaseSessionResources();
    userIdRef.current = profile.user.id;
    setState({ status: "authenticated", ...profile });
  }, []);

  const endSession = useCallback((signedOut: boolean) => {
    versionRef.current += 1;
    userIdRef.current = null;
    releaseSessionResources();
    setState((current) =>
      current.status === "anonymous" ? current : { status: "anonymous", signedOut },
    );
  }, []);

  const restore = useCallback(async () => {
    const version = ++versionRef.current;
    setState((current) => (current.status === "authenticated" ? current : { status: "loading" }));
    try {
      // The API client refreshes once on 401 before this rejects.
      const profile = await authApi.fetchProfile();
      if (version === versionRef.current) startSession(profile);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        endSession(false);
      } else if (version === versionRef.current) {
        setState((current) =>
          current.status === "authenticated"
            ? current
            : {
                status: "error",
                message:
                  error instanceof Error ? error.message : "The session could not be checked.",
              },
        );
      }
    }
  }, [startSession, endSession]);

  useEffect(() => {
    void restore();
  }, [restore]);

  useEffect(() => onSessionExpired(() => endSession(false)), [endSession]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_EVENT_KEY || !event.newValue) return;
      if (event.newValue.startsWith("signed-out")) endSession(true);
      else void restore();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [endSession, restore]);

  const value = useMemo<AuthContextValue>(() => {
    const workspaces = state.status === "authenticated" ? state.workspaces : [];
    return {
      state,
      user: state.status === "authenticated" ? state.user : null,
      workspaces,
      workspace: workspaces.find((item) => item.isPersonal) ?? workspaces[0] ?? null,
      restore,
      login: async (input) => {
        startSession(await authApi.login(input));
        announce("signed-in");
      },
      register: async (input) => {
        startSession(await authApi.register(input));
        announce("signed-in");
      },
      // A failed request leaves the cookies in place, so the user stays signed in.
      logout: async () => {
        await authApi.logout();
        endSession(true);
        announce("signed-out");
      },
    };
  }, [state, restore, startSession, endSession]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>.");
  return context;
}
