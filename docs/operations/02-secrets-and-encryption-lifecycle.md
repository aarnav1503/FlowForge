# 02 — Secrets & Encryption Lifecycle Guide

## 1. Secret Generation
```bash
# JWT signing secret (48 random bytes, base64url)
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# AES-256-GCM master encryption key (32 random bytes, hex)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 2. Storage & Exposure Rules
- Store secrets exclusively in your secret manager or restricted host env injection — never in git, Docker image layers, or frontend `VITE_*` variables.
- Losing `CREDENTIAL_ENCRYPTION_KEY` permanently renders stored encrypted webhook secrets unreadable. Back it up separately in an offline/encrypted vault.

## 3. Zero-Downtime Master Key Rotation (`CREDENTIAL_ENCRYPTION_KEY`)

FlowForge uses AES-256-GCM with random 12-byte IVs, authentication tags, and `keyVersion` metadata, paired with the operator-only CLI utility (`apps/api/src/scripts/rotate-webhook-secrets.cli.ts`).

### Exact Procedure
1. **Build the API** (compiles the CLI into `apps/api/dist/scripts/rotate-webhook-secrets.cli.js`):
   ```bash
   corepack pnpm --filter @flowforge/api build
   ```
2. **Stage the keyring:** move the current `CREDENTIAL_ENCRYPTION_KEY` into `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` (comma-separated list supported) and set the new CSPRNG key as `CREDENTIAL_ENCRYPTION_KEY`.
3. **Rolling restart API & worker** so running instances load the updated keyring (`decryptSecretWithKeyring()` transparently decrypts old records using the previous key while new writes use the new primary key).
4. **Dry-run (read-only inspection — makes zero DB writes):**
   ```bash
   corepack pnpm --filter @flowforge/api secrets:rotate-webhooks -- --dry-run
   ```
   Optional flags: `--batch-size=50` (`1..500`), `--target-key-version=<n>`.
5. **Execute live rotation (bounded transactional batches, conditional compare-and-swap writes):**
   ```bash
   corepack pnpm --filter @flowforge/api secrets:rotate-webhooks
   ```
   - Prints a sanitized JSON summary (`inspected`, `requiresMigration`, `migrated`, `skipped`, `skippedConcurrent`, `failed`). Never prints secrets, ciphertexts, IVs, or auth tags.
   - Safe to rerun after partial failure or interruption (already-migrated records are idempotently skipped).
   - Failed decryptions preserve the existing valid ciphertext untouched.
6. **Verify before retiring the old key (exits `0` ONLY when `requiresMigration == 0` AND `failed.length == 0`):**
   ```bash
   corepack pnpm --filter @flowforge/api secrets:rotate-webhooks -- --verify-only
   ```
   Also optionally verify in SQL that no unexpected old `secret_key_version` values remain:
   ```sql
   SELECT secret_key_version, COUNT(*) FROM triggers WHERE secret_ciphertext IS NOT NULL GROUP BY secret_key_version ORDER BY secret_key_version;
   ```
7. **Retire the old key (manual operator step only):** only AFTER step 6 exits `0`, remove the old key from `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` and rolling-restart API & worker. Never remove previous keys automatically.

### Recovery Behavior
- If a batch fails or the CLI terminates mid-run, committed batches remain valid under the new primary key and remaining rows remain valid under the old key; simply rerun step 5.
- If a trigger secret is concurrently rotated via the API while the script runs, the conditional update (`ciphertext`/`iv`/`authTag` match) skips overwriting it (`skippedConcurrent`).

## 4. Webhook Secret Rotation
- Use `POST /api/v1/triggers/:id/rotate-secret` (returns the new secret **exactly once**). Immediately invalidates the previous webhook secret.

## 5. Compromise Response
- **JWT secret compromise:** rotate `JWT_ACCESS_SECRET` immediately (invalidates all active 15m access tokens) and revoke rows in `refresh_sessions`.
- **Encryption key compromise:** execute Step 3 immediately and rotate all external webhook/API secrets.
