import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface EncryptedSecretEnvelope {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
  hint: string;
}

/**
 * Derives a 32-byte AES-256-GCM key from either a 64-hex string, 32-byte base64 key,
 * or SHA-256 hash of a >= 32 char passphrase.
 */
export function deriveEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const maybeBase64 = Buffer.from(trimmed, "base64");
  if (maybeBase64.byteLength === 32) {
    return maybeBase64;
  }
  return createHash("sha256").update(trimmed, "utf8").digest();
}

export function generateWebhookPathToken(): string {
  return randomBytes(32).toString("base64url");
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

export function encryptSecret(
  plaintext: string,
  rawKey: string,
  keyVersion = 1,
): EncryptedSecretEnvelope {
  const key = deriveEncryptionKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const hint = plaintext.length >= 8 ? `••••${plaintext.slice(-4)}` : "••••";

  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
    hint,
  };
}

export function decryptSecret(envelope: EncryptedSecretEnvelope, rawKey: string): string {
  const key = deriveEncryptionKey(rawKey);
  const iv = Buffer.from(envelope.iv, "base64");
  const authTag = Buffer.from(envelope.authTag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * Backward-compatible zero-downtime key-rotation decryption:
 * tries `primaryKey` first, then each previous key in order.
 */
export function decryptSecretWithKeyring(
  envelope: EncryptedSecretEnvelope,
  primaryKey: string,
  previousKeys: readonly string[] = [],
): { plaintext: string; usedKeyIndex: number } {
  const candidates = [primaryKey, ...previousKeys].filter((k) => k && k.trim().length > 0);
  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      return {
        plaintext: decryptSecret(envelope, candidates[i]!),
        usedKeyIndex: i,
      };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? new Error("Failed to decrypt secret with configured keyring.")
    : new Error("Failed to decrypt secret with configured keyring.");
}

/**
 * Re-encrypts an existing secret envelope under `newPrimaryKey` with `newKeyVersion`.
 */
export function reEncryptSecretEnvelope(
  envelope: EncryptedSecretEnvelope,
  oldPrimaryKey: string,
  oldPreviousKeys: readonly string[],
  newPrimaryKey: string,
  newKeyVersion: number,
): EncryptedSecretEnvelope {
  const { plaintext } = decryptSecretWithKeyring(envelope, oldPrimaryKey, oldPreviousKeys);
  return encryptSecret(plaintext, newPrimaryKey, newKeyVersion);
}

export function computeHmacSignature(
  secret: string,
  timestamp: string,
  rawBody: Buffer | string,
): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(`${timestamp}.`);
  hmac.update(rawBody);
  return `sha256=${hmac.digest("hex")}`;
}

export function constantTimeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a webhook HMAC-SHA256 signature using constant-time comparison.
 */
export function verifyHmacSignature(
  secret: string,
  timestamp: string,
  rawBody: Buffer | string,
  providedSignature: string,
): boolean {
  const normalized = providedSignature.trim();
  const expected = computeHmacSignature(secret, timestamp, rawBody);
  return constantTimeEqualString(expected, normalized);
}

/**
 * Verifies a header token using constant-time SHA-256 digest comparison (equalizes length).
 */
export function verifyHeaderToken(expectedSecret: string, providedToken: string): boolean {
  const digestA = createHash("sha256").update(expectedSecret, "utf8").digest();
  const digestB = createHash("sha256").update(providedToken.trim(), "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Parses unix epoch seconds or ISO-8601 timestamp and validates it falls within `±toleranceSeconds`.
 */
export function parseAndValidateWebhookTimestamp(
  rawTimestamp: string | undefined,
  toleranceSeconds: number,
  nowMs = Date.now(),
): { valid: boolean; timestampString?: string; error?: string } {
  if (!rawTimestamp || !rawTimestamp.trim()) {
    return { valid: false, error: "Missing webhook timestamp header." };
  }
  const trimmed = rawTimestamp.trim();
  let eventMs: number;
  if (/^\d+$/.test(trimmed)) {
    eventMs = Number(trimmed) * 1000;
  } else {
    eventMs = Date.parse(trimmed);
  }
  if (!Number.isFinite(eventMs)) {
    return { valid: false, error: "Invalid webhook timestamp format." };
  }

  const diffSeconds = Math.abs(nowMs - eventMs) / 1000;
  if (diffSeconds > toleranceSeconds) {
    return { valid: false, error: "Webhook timestamp is outside allowed replay tolerance window." };
  }

  return { valid: true, timestampString: trimmed };
}

export function computeReplayDigest(triggerId: string, timestamp: string, signature: string): string {
  return createHash("sha256").update(`${triggerId}:${timestamp}:${signature}`).digest("hex");
}
