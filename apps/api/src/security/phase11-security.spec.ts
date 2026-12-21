import { randomBytes } from "node:crypto";
import { ArgumentsHost, HttpStatus } from "@nestjs/common";
import * as jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { isBlockedIpAddress, safeHttpRequest } from "@flowforge/node-sdk/runtime";
import { AuthService } from "../auth/auth.service";
import { ApiExceptionFilter } from "../common/http-exception.filter";
import type { ApiEnv } from "../env";
import {
  decryptSecretWithKeyring,
  encryptSecret,
  reEncryptSecretEnvelope,
} from "../triggers/webhook-crypto";

describe("Phase 11 Security Hardening Suite", () => {
  it("enforces JWT HS256 algorithm, issuer, and audience claims strictly", () => {
    const secret = randomBytes(48).toString("base64url");
    const env = {
      JWT_ACCESS_SECRET: secret,
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_SECRET_IS_EPHEMERAL: false,
    } as ApiEnv;
    const auth = new AuthService({} as never, env);

    const validToken = jwt.sign(
      { sub: "user-1", email: "a@b.com", type: "access" },
      secret,
      { algorithm: "HS256", issuer: "flowforge-api", audience: "flowforge-client", expiresIn: 60 },
    );
    expect(auth.verifyAccessToken(validToken)).toEqual({
      sub: "user-1",
      email: "a@b.com",
      type: "access",
    });

    const wrongIssuer = jwt.sign(
      { sub: "user-1", email: "a@b.com", type: "access" },
      secret,
      { algorithm: "HS256", issuer: "evil-service", audience: "flowforge-client", expiresIn: 60 },
    );
    expect(() => auth.verifyAccessToken(wrongIssuer)).toThrow();

    const wrongAudience = jwt.sign(
      { sub: "user-1", email: "a@b.com", type: "access" },
      secret,
      { algorithm: "HS256", issuer: "flowforge-api", audience: "other-app", expiresIn: 60 },
    );
    expect(() => auth.verifyAccessToken(wrongAudience)).toThrow();

    const missingClaims = jwt.sign(
      { sub: "user-1", email: "a@b.com", type: "access" },
      secret,
      { algorithm: "HS256", expiresIn: 60 },
    );
    expect(() => auth.verifyAccessToken(missingClaims)).toThrow();
  });

  it("supports zero-downtime AES-256-GCM keyring rotation and rejects tampered envelopes", () => {
    const oldKey = randomBytes(32).toString("hex");
    const newKey = randomBytes(32).toString("hex");
    const wrongKey = randomBytes(32).toString("hex");
    const plaintext = "whsec_live_super_secret_token_1234";

    const v1 = encryptSecret(plaintext, oldKey, 1);

    // Primary key fails, previous key succeeds cleanly (zero-downtime rotation).
    const decryptedOld = decryptSecretWithKeyring(v1, newKey, [oldKey]);
    expect(decryptedOld).toEqual({ plaintext, usedKeyIndex: 1 });

    // Re-encrypt onto new primary key v2.
    const v2 = reEncryptSecretEnvelope(v1, newKey, [oldKey], newKey, 2);
    expect(v2.keyVersion).toBe(2);
    expect(decryptSecretWithKeyring(v2, newKey, [])).toEqual({ plaintext, usedKeyIndex: 0 });

    // Wrong keyring fails cleanly without leaking plaintext.
    expect(() => decryptSecretWithKeyring(v2, wrongKey, [])).toThrow(
      "Failed to decrypt secret with configured keyring.",
    );

    // Tampered authTag / ciphertext must fail GCM authentication.
    const tampered = { ...v2, ciphertext: Buffer.from("tampered-bytes").toString("base64") };
    expect(() => decryptSecretWithKeyring(tampered, newKey, [])).toThrow();
  });

  it("blocks IPv4-mapped, expanded IPv6, IPv4-compatible, metadata, mixed DNS, and strips cross-origin credentials", async () => {
    const blocked = [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::",
      "::1",
      "fe80::1%eth0",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "0:0:0:0:0:ffff:7f00:1",
      "::127.0.0.1",
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }
    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);

    // Mixed public + private DNS record must fail closed.
    await expect(
      safeHttpRequest(
        { method: "GET", url: "https://mixed.example.test/api" },
        {
          dnsLookup: async () => [
            { address: "93.184.216.34", family: 4 },
            { address: "10.0.0.2", family: 4 },
          ],
          transport: async () => {
            throw new Error("Should never reach transport");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED" });

    // Non-HTTP protocol blocked.
    await expect(
      safeHttpRequest({ method: "GET", url: "file:///etc/passwd" }),
    ).rejects.toMatchObject({ code: "HTTP_PROTOCOL_NOT_ALLOWED" });

    // Cross-origin redirect strips Authorization, Cookie, x-api-key, x-auth-token, private-token.
    const seenHeaders: Array<Record<string, string>> = [];
    let hop = 0;
    const res = await safeHttpRequest(
      {
        method: "GET",
        url: "https://origin-a.example.test/start",
        headers: {
          Authorization: "Bearer secret",
          Cookie: "sid=abc",
          "X-API-Key": "k1",
          "X-Auth-Token": "t1",
          "Private-Token": "p1",
          Accept: "application/json",
        },
      },
      {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async (args) => {
          hop += 1;
          seenHeaders.push(args.headers);
          if (hop === 1) {
            return {
              status: 302,
              statusText: "Found",
              headers: { location: "https://origin-b.example.test/final" } as Record<string, string>,
              body: Buffer.alloc(0),
            };
          }
          return {
            status: 200,
            statusText: "OK",
            headers: { "content-type": "application/json" } as Record<string, string>,
            body: Buffer.from('{"ok":true}'),
          };
        },
      },
    );
    expect(res.status).toBe(200);
    expect(seenHeaders[1]?.Authorization).toBeUndefined();
    expect(seenHeaders[1]?.Cookie).toBeUndefined();
    expect(seenHeaders[1]?.["X-API-Key"]).toBeUndefined();
    expect(seenHeaders[1]?.["X-Auth-Token"]).toBeUndefined();
    expect(seenHeaders[1]?.["Private-Token"]).toBeUndefined();
    expect(seenHeaders[1]?.Accept).toBe("application/json");
  });

  it("sanitizes unhandled internal errors without exposing stack traces or secrets", () => {
    const filter = new ApiExceptionFilter();
    let capturedStatus = 0;
    let capturedBody: Record<string, unknown> = {};
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ correlationId: "corr-sec-1" }),
        getResponse: () => ({
          getHeader: () => "corr-sec-1",
          status: (s: number) => {
            capturedStatus = s;
            return {
              json: (b: Record<string, unknown>) => {
                capturedBody = b;
              },
            };
          },
        }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new Error("DB password leaked: postgres://admin:supersecret@db"), host);
    expect(capturedStatus).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(JSON.stringify(capturedBody)).not.toContain("supersecret");
    expect(JSON.stringify(capturedBody)).not.toContain("stack");
    expect(capturedBody).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
        correlationId: "corr-sec-1",
      },
    });
  });
});
