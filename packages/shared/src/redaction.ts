import { WORKFLOW_LIMITS } from "./constants.js";

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-flowforge-signature",
  "x-webhook-secret",
  "x-amz-security-token",
]);

const SENSITIVE_KEY_PATTERN =
  /^(password|passwd|secret|token|apikey|api_key|accesstoken|access_token|refreshtoken|refresh_token|privatekey|private_key|clientsecret|client_secret|credential|credentials|authorization|cookie|set-cookie)$/i;

export const REDACTED_PLACEHOLDER = "[REDACTED]";

/**
 * Recursively redacts sensitive keys (tokens, passwords, secrets, cookies, auth headers)
 * from structured JSON-like objects without mutating inputs.
 */
export function redactSensitiveValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (depth > 16 || value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveValue(item, depth + 1, seen));
  }

  const output: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const raw = (value as Record<string, unknown>)[key];
    if (SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_HEADER_NAMES.has(key.toLowerCase())) {
      output[key] = REDACTED_PLACEHOLDER;
    } else {
      output[key] = redactSensitiveValue(raw, depth + 1, seen);
    }
  }
  return output;
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    result[key] = SENSITIVE_HEADER_NAMES.has(key.toLowerCase()) ? REDACTED_PLACEHOLDER : value;
  }
  return result;
}

/**
 * Scrubs any known secret literal values (length >= 4) from strings before persisting logs/errors.
 */
export function scrubKnownSecrets(input: string, secrets: readonly string[]): string {
  let result = input;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      result = result.split(secret).join(REDACTED_PLACEHOLDER);
    }
  }
  return result;
}

export function sanitizeLogMessage(
  message: string,
  maxBytes = 4096,
  secrets: readonly string[] = [],
): string {
  const scrubbed = scrubKnownSecrets(message, secrets);
  const redactedInline = scrubbed.replace(
    /(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi,
    `$1${REDACTED_PLACEHOLDER}`,
  );
  const encoder = new TextEncoder();
  const bytes = encoder.encode(redactedInline);
  if (bytes.byteLength <= maxBytes) {
    return redactedInline;
  }
  const decoder = new TextDecoder();
  return `${decoder.decode(bytes.slice(0, maxBytes - 16))}...[truncated]`;
}

export interface CappedOutputResult {
  value: unknown;
  truncated: boolean;
  byteLength: number;
}

/**
 * Redacts and caps persisted node output to WORKFLOW_LIMITS.maxNodeOutputBytes (64 KB default).
 */
export function capPersistedOutput(
  rawValue: unknown,
  maxBytes: number = WORKFLOW_LIMITS.maxNodeOutputBytes,
  secrets: readonly string[] = [],
): CappedOutputResult {
  const redacted = redactSensitiveValue(rawValue);
  let serialized: string;
  try {
    serialized = JSON.stringify(redacted) ?? "null";
  } catch {
    return {
      value: { _unserializable: true },
      truncated: true,
      byteLength: 0,
    };
  }

  const scrubbed = secrets.length > 0 ? scrubKnownSecrets(serialized, secrets) : serialized;
  const byteLength = new TextEncoder().encode(scrubbed).byteLength;

  if (byteLength <= maxBytes) {
    return {
      value: JSON.parse(scrubbed) as unknown,
      truncated: false,
      byteLength,
    };
  }

  const previewLimit = Math.max(256, maxBytes - 512);
  const preview = scrubbed.slice(0, previewLimit);
  return {
    value: {
      _truncated: true,
      originalBytes: byteLength,
      maxBytes,
      preview,
    },
    truncated: true,
    byteLength,
  };
}
