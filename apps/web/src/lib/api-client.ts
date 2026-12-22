import { getWebEnv } from "@/env";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isUnauthenticatedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

export interface ApiRequestOptions {
  query?: Record<string, string | number | undefined>;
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

export async function apiGet<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.workspaceId) {
    headers["X-Workspace-Id"] = options.workspaceId;
  }

  const response = await fetch(buildUrl(path, options.query), {
    method: "GET",
    credentials: "include",
    headers,
    signal: options.signal,
  });

  if (!response.ok) {
    let code = "REQUEST_FAILED";
    let message = `Request failed with status ${response.status}.`;
    let details: unknown;

    try {
      const payload = (await response.json()) as {
        code?: unknown;
        message?: unknown;
        details?: unknown;
      };
      if (typeof payload.code === "string" && payload.code.length > 0) {
        code = payload.code;
      }
      if (typeof payload.message === "string" && payload.message.length > 0) {
        message = payload.message;
      }
      details = payload.details;
    } catch {
      // Keep safe generic fallback message when response body is not JSON.
    }

    throw new ApiError(response.status, code, message, details);
  }

  return (await response.json()) as T;
}
