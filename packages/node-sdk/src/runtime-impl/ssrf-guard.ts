import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { redactHeaders, WORKFLOW_LIMITS } from "@flowforge/shared";

/**
 * Hard Phase 4 runtime timeout ceiling for outbound HTTP requests (30 seconds).
 */
export const HTTP_RUNTIME_MAX_TIMEOUT_MS = 30_000;

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type DnsLookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

export interface SafeHttpRequestInput {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  url: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  body?: unknown;
  bodyType?: "none" | "json" | "text" | "form";
  timeoutMs?: number;
  followRedirects?: boolean;
  maxRedirects?: number;
  maxResponseBytes?: number;
  failOnHttpError?: boolean;
  signal?: AbortSignal;
}

export interface SafeHttpResponse {
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  durationMs: number;
  byteLength: number;
}

export class SsrfSecurityError extends Error {
  constructor(
    public readonly code:
      | "SSRF_BLOCKED"
      | "INVALID_URL"
      | "HTTP_PROTOCOL_NOT_ALLOWED"
      | "TOO_MANY_REDIRECTS"
      | "RESPONSE_TOO_LARGE"
      | "HTTP_TIMEOUT"
      | "HTTP_CANCELLED"
      | "HTTP_NETWORK_ERROR",
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "SsrfSecurityError";
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
  "metadata.azure.com",
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((part) => Number(part));
  return (((parts[0]! << 24) >>> 0) + ((parts[1]! << 16) >>> 0) + ((parts[2]! << 8) >>> 0) + parts[3]!) >>> 0;
}

function inIpv4Cidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (ipv4ToInt(baseIp) & mask);
}

/**
 * Returns true if the given IPv4/IPv6 address belongs to any loopback, private,
 * CGNAT, link-local, metadata, multicast, unspecified, or reserved range.
 */
export function isBlockedIpAddress(rawIp: string): boolean {
  const trimmed = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  // Strip IPv6 zone identifier (e.g. fe80::1%eth0)
  const ip = trimmed.split("%")[0] ?? trimmed;

  const version = net.isIP(ip);
  if (version === 0) return true; // Fail closed on unparseable address.

  if (version === 4) {
    const ipInt = ipv4ToInt(ip);
    const blockedRanges: Array<[string, number]> = [
      ["0.0.0.0", 8],       // "This host on this network"
      ["10.0.0.0", 8],      // RFC1918 private
      ["100.64.0.0", 10],   // CGNAT (RFC6598)
      ["127.0.0.0", 8],     // Loopback
      ["169.254.0.0", 16],  // Link-local & cloud metadata (AWS/GCP/Azure)
      ["172.16.0.0", 12],   // RFC1918 private
      ["192.0.0.0", 24],    // IETF protocol assignments
      ["192.0.2.0", 24],    // TEST-NET-1
      ["192.168.0.0", 16],  // RFC1918 private
      ["198.18.0.0", 15],   // Benchmarking
      ["198.51.100.0", 24], // TEST-NET-2
      ["203.0.113.0", 24],  // TEST-NET-3
      ["224.0.0.0", 4],     // Multicast
      ["240.0.0.0", 4],     // Reserved / future use & broadcast
    ];
    return blockedRanges.some(([base, prefix]) => inIpv4Cidr(ipInt, base, prefix));
  }

  // IPv6 handling — normalize mapped/compatible IPv4 (::ffff:a.b.c.d, 0:0:0:0:0:ffff:a.b.c.d, ::a.b.c.d, ::ffff:7f00:1).
  if (ip === "::" || ip === "::1") return true;

  const mappedDotted = /^(?:::|(?:0:){5}ffff:|::ffff:)(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mappedDotted) {
    return isBlockedIpAddress(mappedDotted[1]!);
  }

  const mappedHex = /^(?:(?:0:){5}ffff:|::ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    const lo = parseInt(mappedHex[2]!, 16);
    const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    return isBlockedIpAddress(dotted);
  }

  // Expand first hextet for prefix checks.
  const firstGroup = ip.startsWith(":") ? 0 : parseInt(ip.split(":")[0] || "0", 16);
  if (Number.isNaN(firstGroup)) return true;

  // fc00::/7 (Unique Local Address)
  if ((firstGroup & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local)
  if ((firstGroup & 0xffc0) === 0xfe80) return true;
  // ff00::/8 (Multicast)
  if ((firstGroup & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (ip.startsWith("2001:db8:") || ip.startsWith("2001:0db8:")) return true;

  return false;
}

export function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!lower) return true;
  if (BLOCKED_HOSTNAMES.has(lower)) return true;
  if (lower.endsWith(".localhost") || lower.endsWith(".local") || lower.endsWith(".internal")) {
    return true;
  }
  return false;
}

export const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
};

async function validateAndPinTarget(
  rawUrl: string,
  lookup: DnsLookupFn,
): Promise<{ parsedUrl: URL; pinned: ResolvedAddress }> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new SsrfSecurityError("INVALID_URL", `Invalid HTTP URL "${rawUrl}".`);
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new SsrfSecurityError(
      "HTTP_PROTOCOL_NOT_ALLOWED",
      `Protocol "${parsedUrl.protocol}" is not allowed. Only http: and https: are permitted.`,
    );
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new SsrfSecurityError(
      "INVALID_URL",
      "Embedded credentials in URL are not allowed. Use credential slots instead.",
    );
  }

  const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(hostname)) {
    throw new SsrfSecurityError("SSRF_BLOCKED", `Destination host "${hostname}" is blocked.`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new SsrfSecurityError(
        "SSRF_BLOCKED",
        `Destination IP "${hostname}" is in a prohibited address range.`,
      );
    }
    return {
      parsedUrl,
      pinned: { address: hostname, family: net.isIP(hostname) === 6 ? 6 : 4 },
    };
  }

  let resolved: ResolvedAddress[];
  try {
    resolved = await lookup(hostname);
  } catch {
    throw new SsrfSecurityError(
      "HTTP_NETWORK_ERROR",
      `DNS lookup failed for host "${hostname}".`,
      true,
    );
  }

  if (resolved.length === 0) {
    throw new SsrfSecurityError("HTTP_NETWORK_ERROR", `No DNS records found for "${hostname}".`);
  }

  // Reject if ANY returned IP is prohibited (prevents mixed public/private DNS attacks).
  for (const record of resolved) {
    if (isBlockedIpAddress(record.address)) {
      throw new SsrfSecurityError(
        "SSRF_BLOCKED",
        `Destination "${hostname}" resolved to prohibited IP address "${record.address}".`,
      );
    }
  }

  return { parsedUrl, pinned: resolved[0]! };
}

function stripCrossOriginCredentials(headers: Record<string, string>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (
      lower === "authorization" ||
      lower === "proxy-authorization" ||
      lower === "cookie" ||
      lower === "x-api-key" ||
      lower === "x-auth-token" ||
      lower === "private-token"
    ) {
      continue;
    }
    copy[key] = value;
  }
  return copy;
}

function serializeRequestBody(
  body: unknown,
  bodyType: SafeHttpRequestInput["bodyType"],
  headers: Record<string, string>,
): Buffer | undefined {
  if (!bodyType || bodyType === "none" || body === undefined || body === null) {
    return undefined;
  }
  const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
  if (bodyType === "json") {
    if (!hasContentType) headers["Content-Type"] = "application/json";
    return Buffer.from(JSON.stringify(body), "utf8");
  }
  if (bodyType === "form") {
    if (!hasContentType) headers["Content-Type"] = "application/x-www-form-urlencoded";
    const params = new URLSearchParams();
    if (typeof body === "object" && !Array.isArray(body)) {
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        params.append(k, String(v ?? ""));
      }
    }
    return Buffer.from(params.toString(), "utf8");
  }
  if (!hasContentType) headers["Content-Type"] = "text/plain; charset=utf-8";
  return Buffer.from(String(body), "utf8");
}

export interface SafeHttpClientOptions {
  dnsLookup?: DnsLookupFn;
  /** Optional transport override strictly for deterministic unit testing. */
  transport?: (args: {
    parsedUrl: URL;
    pinned: ResolvedAddress;
    method: string;
    headers: Record<string, string>;
    body?: Buffer;
    timeoutMs: number;
    maxResponseBytes: number;
    signal?: AbortSignal;
  }) => Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }>;
}

function executePinnedNodeRequest(args: {
  parsedUrl: URL;
  pinned: ResolvedAddress;
  method: string;
  headers: Record<string, string>;
  body?: Buffer;
  timeoutMs: number;
  maxResponseBytes: number;
  signal?: AbortSignal;
}): Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const isHttps = args.parsedUrl.protocol === "https:";
    const mod = isHttps ? https : http;
    let settled = false;

    const fail = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    if (args.signal?.aborted) {
      fail(new SsrfSecurityError("HTTP_CANCELLED", "HTTP request was cancelled."));
      return;
    }

    const req = mod.request(
      {
        protocol: args.parsedUrl.protocol,
        hostname: args.parsedUrl.hostname,
        port: args.parsedUrl.port || (isHttps ? 443 : 80),
        path: `${args.parsedUrl.pathname}${args.parsedUrl.search}`,
        method: args.method,
        headers: args.headers,
        timeout: args.timeoutMs,
        // Pin socket directly to the pre-validated IP to prevent DNS rebinding (TOCTOU).
        lookup: (_host, _opts, cb) => {
          cb(null, args.pinned.address, args.pinned.family);
        },
        // Keep TLS SNI matching original hostname when using HTTPS with pinned IP.
        ...(isHttps ? { servername: args.parsedUrl.hostname } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let receivedBytes = 0;

        res.on("data", (chunk: Buffer) => {
          receivedBytes += chunk.byteLength;
          if (receivedBytes > args.maxResponseBytes) {
            req.destroy();
            fail(
              new SsrfSecurityError(
                "RESPONSE_TOO_LARGE",
                `HTTP response exceeded maximum size of ${args.maxResponseBytes} bytes.`,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("error", (err) => {
          fail(new SsrfSecurityError("HTTP_NETWORK_ERROR", `HTTP response error: ${err.message}`, true));
        });

        res.on("end", () => {
          if (settled) return;
          settled = true;
          const respHeaders: Record<string, string> = {};
          for (const [key, value] of Object.entries(res.headers)) {
            if (value !== undefined) {
              respHeaders[key] = Array.isArray(value) ? value.join(", ") : value;
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            statusText: res.statusMessage ?? "",
            headers: respHeaders,
            body: Buffer.concat(chunks),
          });
        });
      },
    );

    const onAbort = () => {
      req.destroy();
      fail(new SsrfSecurityError("HTTP_CANCELLED", "HTTP request was cancelled."));
    };
    args.signal?.addEventListener("abort", onAbort, { once: true });

    req.on("timeout", () => {
      req.destroy();
      fail(
        new SsrfSecurityError(
          "HTTP_TIMEOUT",
          `HTTP request timed out after ${args.timeoutMs} ms.`,
          true,
        ),
      );
    });

    req.on("error", (err) => {
      fail(new SsrfSecurityError("HTTP_NETWORK_ERROR", `HTTP request failed: ${err.message}`, true));
    });

    req.on("close", () => {
      args.signal?.removeEventListener("abort", onAbort);
    });

    if (args.body) {
      req.write(args.body);
    }
    req.end();
  });
}

function appendQueryParams(urlStr: string, queryParams?: Record<string, string>): string {
  if (!queryParams || Object.keys(queryParams).length === 0) return urlStr;
  const parsed = new URL(urlStr);
  for (const [k, v] of Object.entries(queryParams)) {
    parsed.searchParams.set(k, v);
  }
  return parsed.toString();
}

export async function safeHttpRequest(
  input: SafeHttpRequestInput,
  options: SafeHttpClientOptions = {},
): Promise<SafeHttpResponse> {
  const lookup = options.dnsLookup ?? defaultDnsLookup;
  const transport = options.transport ?? executePinnedNodeRequest;
  const startTime = Date.now();

  const timeoutMs = Math.min(
    Math.max(100, input.timeoutMs ?? HTTP_RUNTIME_MAX_TIMEOUT_MS),
    HTTP_RUNTIME_MAX_TIMEOUT_MS,
  );
  const maxResponseBytes = Math.min(
    input.maxResponseBytes ?? WORKFLOW_LIMITS.maxHttpResponseBytes,
    WORKFLOW_LIMITS.maxHttpResponseBytes,
  );
  const followRedirects = input.followRedirects ?? true;
  const maxRedirects = Math.min(
    Math.max(0, input.maxRedirects ?? WORKFLOW_LIMITS.maxHttpRedirects),
    WORKFLOW_LIMITS.maxHttpRedirects,
  );

  let currentUrl = appendQueryParams(input.url, input.queryParams);
  let currentMethod = input.method;
  let currentHeaders: Record<string, string> = { ...(input.headers ?? {}) };
  let currentBody = serializeRequestBody(input.body, input.bodyType, currentHeaders);
  let redirectsFollowed = 0;

  for (;;) {
    const { parsedUrl, pinned } = await validateAndPinTarget(currentUrl, lookup);

    if (currentBody) {
      currentHeaders["Content-Length"] = String(currentBody.byteLength);
    }

    const remainingMs = Math.max(100, timeoutMs - (Date.now() - startTime));
    const response = await transport({
      parsedUrl,
      pinned,
      method: currentMethod,
      headers: currentHeaders,
      body: currentBody,
      timeoutMs: remainingMs,
      maxResponseBytes,
      signal: input.signal,
    });

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;

    const locationHeader = Object.entries(response.headers).find(
      ([k]) => k.toLowerCase() === "location",
    )?.[1];

    if (followRedirects && isRedirect && locationHeader) {
      if (redirectsFollowed >= maxRedirects) {
        throw new SsrfSecurityError(
          "TOO_MANY_REDIRECTS",
          `HTTP request exceeded maximum redirect limit (${maxRedirects}).`,
        );
      }
      redirectsFollowed += 1;
      const nextUrl = new URL(locationHeader, parsedUrl);
      if (nextUrl.origin !== parsedUrl.origin) {
        currentHeaders = stripCrossOriginCredentials(currentHeaders);
      }
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentMethod !== "GET" &&
          currentMethod !== "HEAD")
      ) {
        currentMethod = "GET";
        currentBody = undefined;
        delete currentHeaders["Content-Length"];
        delete currentHeaders["content-length"];
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    const contentType =
      Object.entries(response.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    const bodyText = response.body.toString("utf8");
    let parsedBody: unknown = bodyText;
    if (contentType.toLowerCase().includes("application/json") && bodyText.trim().length > 0) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = bodyText;
      }
    }

    return {
      status: response.status,
      statusText: response.statusText,
      url: parsedUrl.toString(),
      headers: redactHeaders(response.headers),
      body: parsedBody,
      durationMs: Date.now() - startTime,
      byteLength: response.body.byteLength,
    };
  }
}
