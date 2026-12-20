import { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { ApiEnv } from "../env";
import { CsrfOriginMiddleware } from "./csrf-origin.middleware";

function mockReq(overrides: Partial<Request> & { headers?: Record<string, string>; cookies?: Record<string, string> }) {
  const headers = Object.fromEntries(
    Object.entries(overrides.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    method: overrides.method ?? "POST",
    headers,
    cookies: overrides.cookies ?? {},
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

function mockRes() {
  const res = {
    statusCode: 200,
    jsonBody: undefined as unknown,
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    json: vi.fn((body: unknown) => {
      res.jsonBody = body;
      return res;
    }),
    getHeader: vi.fn(() => "corr-test-id"),
  };
  return res as unknown as Response & { statusCode: number; jsonBody: unknown };
}

describe("CsrfOriginMiddleware", () => {
  const middleware = new CsrfOriginMiddleware({
    API_CORS_ORIGINS: "http://localhost:5173, https://app.flowforge.dev",
  } as ApiEnv);

  it("blocks cookie-authenticated POST with missing Origin and Referer", () => {
    const req = mockReq({ method: "POST", cookies: { ff_refresh_token: "abc" } });
    const res = mockRes();
    const next = vi.fn();

    middleware.use(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect((res.jsonBody as { error: { code: string } }).error.code).toBe("CSRF_ORIGIN_REJECTED");
  });

  it("blocks cookie-authenticated PATCH from disallowed Origin", () => {
    const req = mockReq({
      method: "PATCH",
      headers: { origin: "https://evil.example.com" },
      cookies: { ff_access_token: "jwt" },
    });
    const res = mockRes();
    const next = vi.fn();

    middleware.use(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("allows cookie-authenticated POST from configured Origin or Referer", () => {
    const nextOrigin = vi.fn();
    middleware.use(
      mockReq({
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        cookies: { ff_refresh_token: "abc" },
      }),
      mockRes(),
      nextOrigin,
    );
    expect(nextOrigin).toHaveBeenCalledTimes(1);

    const nextReferer = vi.fn();
    middleware.use(
      mockReq({
        method: "DELETE",
        headers: { referer: "https://app.flowforge.dev/workflows/123" },
        cookies: { ff_access_token: "jwt" },
      }),
      mockRes(),
      nextReferer,
    );
    expect(nextReferer).toHaveBeenCalledTimes(1);
  });

  it("allows Bearer-token requests without Origin and safe GET requests with cookies", () => {
    const nextBearer = vi.fn();
    middleware.use(
      mockReq({
        method: "POST",
        headers: { authorization: "Bearer token123" },
        cookies: { ff_access_token: "jwt" },
      }),
      mockRes(),
      nextBearer,
    );
    expect(nextBearer).toHaveBeenCalledTimes(1);

    const nextGet = vi.fn();
    middleware.use(
      mockReq({
        method: "GET",
        cookies: { ff_access_token: "jwt" },
      }),
      mockRes(),
      nextGet,
    );
    expect(nextGet).toHaveBeenCalledTimes(1);
  });
});
