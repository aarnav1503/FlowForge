import type { WorkspaceRole } from "@prisma/client";
import type { Request } from "express";

export const ACCESS_TOKEN_COOKIE = "ff_access_token";
export const REFRESH_TOKEN_COOKIE = "ff_refresh_token";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: "access";
}

export interface AuthenticatedWorkspace {
  id: string;
  name: string;
  slug: string;
  isPersonal: boolean;
  role: WorkspaceRole;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
  correlationId?: string;
}
