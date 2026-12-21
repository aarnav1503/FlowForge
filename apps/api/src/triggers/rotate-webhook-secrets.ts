import type { PrismaClient } from "@prisma/client";
import {
  decryptSecretWithKeyring,
  reEncryptSecretEnvelope,
  type EncryptedSecretEnvelope,
} from "./webhook-crypto";

export interface RotateWebhookSecretsOptions {
  prisma: PrismaClient;
  primaryKey: string;
  previousKeys: readonly string[];
  /** Explicit key version to stamp on migrated rows (defaults to row.secretKeyVersion + 1). */
  targetKeyVersion?: number;
  /** Maximum rows processed per transaction batch (clamped 1..500, default 50). */
  batchSize?: number;
  /** When true, inspects and reports without modifying any database rows. */
  dryRun?: boolean;
  /** Optional test hook invoked right before conditional write to simulate concurrent edits. */
  beforeRowUpdate?: (triggerId: string) => Promise<void>;
}

export interface KeyRotationFailure {
  triggerId: string;
  keyVersion: number | null;
  reason: "DECRYPT_FAILED" | "REENCRYPT_FAILED";
}

export interface KeyRotationReport {
  dryRun: boolean;
  batchSize: number;
  inspected: number;
  requiresMigration: number;
  migrated: number;
  skipped: number;
  skippedConcurrent: number;
  failed: KeyRotationFailure[];
}

/**
 * Operator-only, batch-transactional AES-256-GCM webhook secret key rotator.
 *
 * Safety invariants:
 * - Never logs, prints, or returns plaintext secrets, ciphertext, IVs, or auth tags.
 * - Never overwrites a record if decryption or re-encryption fails.
 * - Uses conditional updates on the exact observed ciphertext/IV/authTag so
 *   concurrent secret rotations or edits are never silently overwritten.
 * - Fully idempotent and safe to rerun after partial failure.
 * - Never deletes secrets or encryption keys automatically.
 */
export async function rotateWebhookSecrets(
  options: RotateWebhookSecretsOptions,
): Promise<KeyRotationReport> {
  const batchSize = Math.min(Math.max(1, options.batchSize ?? 50), 500);
  const dryRun = options.dryRun === true;

  const report: KeyRotationReport = {
    dryRun,
    batchSize,
    inspected: 0,
    requiresMigration: 0,
    migrated: 0,
    skipped: 0,
    skippedConcurrent: 0,
    failed: [],
  };

  let cursorId: string | undefined;

  for (;;) {
    const batch = await options.prisma.trigger.findMany({
      where: {
        secretCiphertext: { not: null },
        secretIv: { not: null },
        secretAuthTag: { not: null },
        ...(cursorId ? { id: { gt: cursorId } } : {}),
      },
      orderBy: { id: "asc" },
      take: batchSize,
      select: {
        id: true,
        secretCiphertext: true,
        secretIv: true,
        secretAuthTag: true,
        secretKeyVersion: true,
        secretHint: true,
      },
    });

    if (batch.length === 0) {
      break;
    }

    cursorId = batch[batch.length - 1]!.id;

    // Prepare updates purely in memory per row so failed decrypt/encrypt never aborts valid rows.
    const plannedUpdates: Array<{
      row: (typeof batch)[number];
      newEnvelope: EncryptedSecretEnvelope;
    }> = [];

    for (const row of batch) {
      report.inspected += 1;
      const envelope: EncryptedSecretEnvelope = {
        ciphertext: row.secretCiphertext!,
        iv: row.secretIv!,
        authTag: row.secretAuthTag!,
        keyVersion: row.secretKeyVersion ?? 1,
        hint: row.secretHint ?? "••••",
      };

      let usedKeyIndex: number;
      try {
        const res = decryptSecretWithKeyring(envelope, options.primaryKey, options.previousKeys);
        usedKeyIndex = res.usedKeyIndex;
      } catch {
        // Never include secret material or raw crypto error details in failure report.
        report.failed.push({
          triggerId: row.id,
          keyVersion: row.secretKeyVersion,
          reason: "DECRYPT_FAILED",
        });
        continue;
      }

      // Already encrypted under current primary key — idempotently skip.
      if (usedKeyIndex === 0) {
        report.skipped += 1;
        continue;
      }

      report.requiresMigration += 1;
      if (dryRun) {
        continue;
      }

      const nextKeyVersion = options.targetKeyVersion ?? (row.secretKeyVersion ?? 1) + 1;
      let newEnvelope: EncryptedSecretEnvelope;
      try {
        newEnvelope = reEncryptSecretEnvelope(
          envelope,
          options.primaryKey,
          options.previousKeys,
          options.primaryKey,
          nextKeyVersion,
        );
      } catch {
        report.failed.push({
          triggerId: row.id,
          keyVersion: row.secretKeyVersion,
          reason: "REENCRYPT_FAILED",
        });
        continue;
      }

      plannedUpdates.push({ row, newEnvelope });
    }

    if (!dryRun && plannedUpdates.length > 0) {
      for (const { row } of plannedUpdates) {
        if (options.beforeRowUpdate) {
          await options.beforeRowUpdate(row.id);
        }
      }

      await options.prisma.$transaction(async (tx) => {
        for (const { row, newEnvelope } of plannedUpdates) {
          // Conditional compare-and-swap on exact observed ciphertext/IV/authTag:
          // guarantees concurrent edits/rotations are never silently overwritten.
          const updated = await tx.trigger.updateMany({
            where: {
              id: row.id,
              secretCiphertext: row.secretCiphertext,
              secretIv: row.secretIv,
              secretAuthTag: row.secretAuthTag,
            },
            data: {
              secretCiphertext: newEnvelope.ciphertext,
              secretIv: newEnvelope.iv,
              secretAuthTag: newEnvelope.authTag,
              secretKeyVersion: newEnvelope.keyVersion,
              secretHint: newEnvelope.hint,
            },
          });

          if (updated.count === 1) {
            report.migrated += 1;
          } else {
            report.skipped += 1;
            report.skippedConcurrent += 1;
          }
        }
      });
    }

    if (batch.length < batchSize) {
      break;
    }
  }

  return report;
}
