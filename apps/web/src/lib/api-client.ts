import { getWebEnv } from "@/env";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { correlationId?: string; details?: unknown },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.correlationId = options?.correlationId;
    this.details = options?.details;
  }
}

export function isUnauthenticatedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

export function isForbiddenError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { name?: unknown }).name === "AbortError";
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  workspaceId?: string;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Record<string, string | number | undefined>): string {
  const { VITE_API_BASE_URL } = getWebEnv();
  const base = VITE_API_BASE_URL.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.workspaceId) {
    headers["X-Workspace-Id"] = options.workspaceId;
  }

  const response = await fetch(buildUrl(path, options.query), {
    method,
    credentials: "include",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (!response.ok) {
    let code = "REQUEST_FAILED";
    let message = `Request failed with status ${response.status}.`;
    let correlationId: string | undefined;
    let details: unknown;

    try {
      const payload = (await response.json()) as {
        error?: {
          code?: unknown;
          message?: unknown;
          correlationId?: unknown;
          details?: unknown;
        };
        code?: unknown;
        message?: unknown;
        details?: unknown;
      };
      // Backend ApiExceptionFilter wraps errors in { error: { code, message, correlationId, details } }.
      const source = payload.error ?? payload;
      if (typeof source.code === "string" && source.code.length > 0) {
        code = source.code;
      }
      if (typeof source.message === "string" && source.message.length > 0) {
        message = source.message;
      }
      if (payload.error && typeof payload.error.correlationId === "string") {
        correlationId = payload.error.correlationId;
      }
      details = source.details;
    } catch {
      // Keep safe generic fallback message when response body is not JSON.
    }

    throw new ApiError(response.status, code, message, { correlationId, details });
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function apiGet<T>(path: string, options: Omit<ApiRequestOptions, "method" | "body"> = {}) {
  return apiRequest<T>(path, { ...options, method: "GET" });
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options: Omit<ApiRequestOptions, "method" | "body"> = {},
) {
  return apiRequest<T>(path, { ...options, method: "POST", body });
}

export function apiPatch<T>(
  path: string,
  body: unknown,
  options: Omit<ApiRequestOptions, "method" | "body"> = {},
) {
  return apiRequest<T>(path, { ...options, method: "PATCH", body });
}

export function apiDelete(path: string, options: Omit<ApiRequestOptions, "method" | "body"> = {}) {
  return apiRequest<void>(path, { ...options, method: "DELETE" });
}
