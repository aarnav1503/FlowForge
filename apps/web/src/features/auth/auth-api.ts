import { apiGet, apiPost, markSessionChanged, withAuthLock } from "@/lib/api-client";

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface SessionWorkspace {
  id: string;
  name: string;
  slug: string;
  isPersonal: boolean;
  role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
}

export interface SessionProfile {
  user: SessionUser;
  workspaces: SessionWorkspace[];
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput extends LoginInput {
  displayName: string;
}

export function fetchProfile(): Promise<SessionProfile> {
  return apiGet<SessionProfile>("/auth/me");
}

/** The response also carries an access token; only the profile is kept. */
function startSession(path: string, body: LoginInput | RegisterInput): Promise<SessionProfile> {
  return withAuthLock(async () => {
    const { user, workspaces } = await apiPost<SessionProfile>(path, body);
    markSessionChanged();
    return { user, workspaces };
  });
}

export function login({ email, password }: LoginInput): Promise<SessionProfile> {
  return startSession("/auth/login", { email, password });
}

export function register({ email, password, displayName }: RegisterInput): Promise<SessionProfile> {
  return startSession("/auth/register", { email, password, displayName });
}

export function logout(): Promise<void> {
  return withAuthLock(async () => {
    await apiPost<void>("/auth/logout");
    markSessionChanged();
  });
}
