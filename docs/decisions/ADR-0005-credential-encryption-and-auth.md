# ADR-0005: Auth Sessions and AES-256-GCM Credential Encryption

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
`PLAN.md` specifies password hashing, protected routes, workspace isolation, and encrypted credentials at rest without selecting exact algorithms or token lifecycle.

## Decision
- **Password hashing:** `Argon2id`.
- **Sessions:** Short-lived JWT access token (`15m`) + opaque rotated refresh token (`7d`) stored SHA-256 hashed in `refresh_sessions` with `family_id` reuse detection, delivered via `HttpOnly; SameSite=Lax; Secure (prod)` cookies (also accepting `Authorization: Bearer`).
- **Credential vault:** Authenticated **AES-256-GCM** encryption with unique 12-byte random IV per record and `key_version` column for future rotation/KMS migration. Write-only API after creation; only `apps/worker` decrypts just-in-time.

## Consequences
- **Positive:** Strong modern cryptographic defaults; immediate logout/revocation support; clear path from local env master key to KMS.
- **Negative:** Losing `CREDENTIAL_ENCRYPTION_KEY` without backup renders stored credentials unrecoverable (must be highlighted in ops docs).
