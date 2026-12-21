import { HttpStatus, Inject, Injectable, NestMiddleware } from "@nestjs/common";
import { NextFunction, Request, Response } from "express";
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from "../auth/auth.types";
import { AppHttpException } from "./app-error";
import { CORRELATION_ID_HEADER } from "@flowforge/shared";
import { API_ENV_TOKEN, ApiEnv } from "../env";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function extractOrigin(rawHeader: string | undefined): string | null {
  if (!rawHeader) return null;
  try {
    return new URL(rawHeader).origin;
  } catch {
    return null;
  }
}

/**
 * Enforces Origin/Referer verification on unsafe requests that rely on auth cookies
 * (without an explicit Authorization: Bearer header). Protects cookie-authenticated
 * endpoints—including /auth/refresh and /auth/logout—against cross-site request forgery.
 */
@Injectable()
export class CsrfOriginMiddleware implements NestMiddleware {
  private readonly allowedOrigins: Set<string>;

  constructor(@Inject(API_ENV_TOKEN) env: ApiEnv) {
    this.allowedOrigins = new Set(
      env.API_CORS_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map((origin) => extractOrigin(origin) ?? origin),
    );
  }

  use(req: Request, res: Response, next: NextFunction): void {
    // Public webhook endpoints use HMAC/token signature auth, never browser cookies.
    if ((req.path ?? "").startsWith("/api/v1/webhooks/")) {
      next();
      return;
    }

    if (!UNSAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      next();
      return;
    }

    const hasAccessCookie =
      typeof req.cookies?.[ACCESS_TOKEN_COOKIE] === "string" &&
      req.cookies[ACCESS_TOKEN_COOKIE].length > 0;
    const hasRefreshCookie =
      typeof req.cookies?.[REFRESH_TOKEN_COOKIE] === "string" &&
      req.cookies[REFRESH_TOKEN_COOKIE].length > 0;

    if (!hasAccessCookie && !hasRefreshCookie) {
      next();
      return;
    }

    const origin = extractOrigin(req.header("origin")) ?? extractOrigin(req.header("referer"));
    if (!origin || !this.allowedOrigins.has(origin)) {
      const correlationId =
        (req as Request & { correlationId?: string }).correlationId ??
        (res.getHeader(CORRELATION_ID_HEADER) as string | undefined) ??
        "unknown";
      const err = new AppHttpException(
        HttpStatus.FORBIDDEN,
        "CSRF_ORIGIN_REJECTED",
        "Cross-site request blocked: Origin or Referer is missing or not allowed.",
      );
      res.status(err.getStatus()).json({
        error: {
          code: "CSRF_ORIGIN_REJECTED",
          message: err.message,
          correlationId,
        },
      });
      return;
    }

    next();
  }
}
