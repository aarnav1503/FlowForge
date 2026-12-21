import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rotateWebhookSecrets } from "./rotate-webhook-secrets";
import { decryptSecret, encryptSecret } from "./webhook-crypto";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

describe("Phase 11 Webhook Secret Key Rotation Utility (Integration vs PostgreSQL)", () => {
  let prisma: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let userId = "";
  let wsId = "";
  let wfId = "";
  let verId = "";

  const oldKey = randomBytes(32).toString("hex");
  const newKey = randomBytes(32).toString("hex");
  const wrongKey = randomBytes(32).toString("hex");

  const currentPlain = `whsec_current_${runId}`;
  const oldPlain = `whsec_previous_${runId}`;
  const tamperedPlain = `whsec_tampered_${runId}`;
  const concurrentPlain = `whsec_concurrent_${runId}`;

  let currentTrigId = "";
  let oldTrigId = "";
  let tamperedTrigId = "";
  let concurrentTrigId = "";

  beforeAll(async () => {
    prisma = new PrismaClient();
    const user = await prisma.user.create({
      data: {
        email: `rot-${runId}@flowforge.test`,
        passwordHash: "$argon2id$placeholder",
        displayName: "Rotation Tester",
      },
    });
    const ws = await prisma.workspace.create({
      data: { name: "Rotation WS", slug: `rot-ws-${runId}`, isPersonal: true },
    });
    await prisma.workspaceMember.create({
      data: { workspaceId: ws.id, userId: user.id, role: "OWNER" },
    });
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: ws.id,
        createdById: user.id,
        name: "Rotation Flow",
        draftGraph: { schemaVersion: "1.0", nodes: [], edges: [] },
        latestVersionNumber: 1,
      },
    });
    const ver = await prisma.workflowVersion.create({
      data: {
        workflowId: wf.id,
        versionNumber: 1,
        source: "MANUAL_SAVE",
        snapshotName: "Rotation Flow",
        graphJson: { schemaVersion: "1.0", nodes: [], edges: [] },
        graphHash: "c".repeat(64),
        schemaVersion: "1.0",
        createdById: user.id,
      },
    });

    userId = user.id;
    wsId = ws.id;
    wfId = wf.id;
    verId = ver.id;

    const encCurrent = encryptSecret(currentPlain, newKey, 2);
    const encOld = encryptSecret(oldPlain, oldKey, 1);
    const encTampered = encryptSecret(tamperedPlain, oldKey, 1);
    const encConcurrent = encryptSecret(concurrentPlain, oldKey, 1);

    const makeTrig = (name: string, env: typeof encCurrent) =>
      prisma.trigger.create({
        data: {
          workspaceId: wsId,
          workflowId: wfId,
          workflowVersionId: verId,
          type: "WEBHOOK",
          name,
          enabled: false,
          config: {},
          pathToken: `tok_${randomBytes(16).toString("hex")}`,
          webhookAuthMode: "HMAC_SHA256",
          secretCiphertext: env.ciphertext,
          secretIv: env.iv,
          secretAuthTag: env.authTag,
          secretKeyVersion: env.keyVersion,
          secretHint: env.hint,
          createdById: userId,
        },
        select: { id: true },
      });

    currentTrigId = (await makeTrig("Current Key", encCurrent)).id;
    oldTrigId = (await makeTrig("Old Key", encOld)).id;
    tamperedTrigId = (await makeTrig("Tampered", {
      ...encTampered,
      ciphertext: Buffer.from("corrupted-ciphertext").toString("base64"),
    })).id;
    concurrentTrigId = (await makeTrig("Concurrent", encConcurrent)).id;
  });

  afterAll(async () => {
    if (wsId) {
      await prisma.trigger.deleteMany({ where: { workspaceId: wsId } });
      await prisma.workflow.updateMany({ where: { workspaceId: wsId }, data: { activeVersionId: null } });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId: wsId } } });
      await prisma.workflow.deleteMany({ where: { workspaceId: wsId } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: wsId } });
      await prisma.workspace.deleteMany({ where: { id: wsId } });
    }
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("supports dry-run without modifying database, rejects wrong keys safely, migrates old keys, preserves tampered rows, guards concurrent writes, and is idempotent", async () => {
    const oldBefore = await prisma.trigger.findUniqueOrThrow({ where: { id: oldTrigId } });
    const tamperedBefore = await prisma.trigger.findUniqueOrThrow({ where: { id: tamperedTrigId } });

    // 1. Dry-run never mutates DB (scoped via batch inspection — check our test rows directly!).
    const dryReport = await rotateWebhookSecrets({
      prisma,
      primaryKey: newKey,
      previousKeys: [oldKey],
      dryRun: true,
    });
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.requiresMigration).toBeGreaterThanOrEqual(2); // oldTrig + concurrentTrig
    expect(dryReport.migrated).toBe(0);
    expect(dryReport.failed.some((f) => f.triggerId === tamperedTrigId)).toBe(true);
    const oldAfterDry = await prisma.trigger.findUniqueOrThrow({ where: { id: oldTrigId } });
    expect(oldAfterDry.secretCiphertext).toBe(oldBefore.secretCiphertext);

    // 2. Wrong/unavailable keys fail safely without overwriting valid ciphertext.
    const wrongReport = await rotateWebhookSecrets({
      prisma,
      primaryKey: wrongKey,
      previousKeys: [],
      dryRun: false,
    });
    expect(wrongReport.migrated).toBe(0);
    expect(wrongReport.failed.some((f) => f.triggerId === oldTrigId)).toBe(true);
    const oldAfterWrong = await prisma.trigger.findUniqueOrThrow({ where: { id: oldTrigId } });
    expect(oldAfterWrong.secretCiphertext).toBe(oldBefore.secretCiphertext);

    // 3. Live rotation with concurrent modification on `concurrentTrigId`!
    const concurrentWinnerEnv = encryptSecret(`whsec_winner_${runId}`, newKey, 9);
    const liveReport = await rotateWebhookSecrets({
      prisma,
      primaryKey: newKey,
      previousKeys: [oldKey],
      batchSize: 50,
      dryRun: false,
      beforeRowUpdate: async (id) => {
        if (id === concurrentTrigId) {
          await prisma.trigger.update({
            where: { id: concurrentTrigId },
            data: {
              secretCiphertext: concurrentWinnerEnv.ciphertext,
              secretIv: concurrentWinnerEnv.iv,
              secretAuthTag: concurrentWinnerEnv.authTag,
              secretKeyVersion: concurrentWinnerEnv.keyVersion,
              secretHint: concurrentWinnerEnv.hint,
            },
          });
        }
      },
    });

    // No plaintext secrets appear anywhere in serialized report.
    const reportJson = JSON.stringify(liveReport);
    expect(reportJson).not.toContain(currentPlain);
    expect(reportJson).not.toContain(oldPlain);
    expect(reportJson).not.toContain(tamperedPlain);
    expect(reportJson).not.toContain(concurrentPlain);

    expect(liveReport.migrated).toBe(1); // oldTrigId only
    expect(liveReport.skippedConcurrent).toBe(1); // concurrentTrigId protected!
    expect(liveReport.failed.some((f) => f.triggerId === tamperedTrigId)).toBe(true);

    // oldTrigId migrated to newKey and decrypts cleanly with newKey ALONE.
    const oldAfter = await prisma.trigger.findUniqueOrThrow({ where: { id: oldTrigId } });
    expect(oldAfter.secretKeyVersion).toBe(2);
    expect(
      decryptSecret(
        {
          ciphertext: oldAfter.secretCiphertext!,
          iv: oldAfter.secretIv!,
          authTag: oldAfter.secretAuthTag!,
          keyVersion: oldAfter.secretKeyVersion!,
          hint: oldAfter.secretHint!,
        },
        newKey,
      ),
    ).toBe(oldPlain);

    // currentTrigId was untouched.
    const curAfter = await prisma.trigger.findUniqueOrThrow({ where: { id: currentTrigId } });
    expect(curAfter.secretKeyVersion).toBe(2);

    // concurrentTrigId retained the concurrent winner's ciphertext untouched!
    const concAfter = await prisma.trigger.findUniqueOrThrow({ where: { id: concurrentTrigId } });
    expect(concAfter.secretCiphertext).toBe(concurrentWinnerEnv.ciphertext);
    expect(concAfter.secretKeyVersion).toBe(9);

    // tamperedTrigId ciphertext preserved verbatim.
    const tampAfter = await prisma.trigger.findUniqueOrThrow({ where: { id: tamperedTrigId } });
    expect(tampAfter.secretCiphertext).toBe(tamperedBefore.secretCiphertext);

    // 4. Rerun is 100% idempotent (0 additional migrations).
    const rerun = await rotateWebhookSecrets({
      prisma,
      primaryKey: newKey,
      previousKeys: [oldKey],
      dryRun: false,
    });
    expect(rerun.migrated).toBe(0);
    expect(rerun.requiresMigration).toBe(0);
    expect(rerun.failed.some((f) => f.triggerId === tamperedTrigId)).toBe(true);
  });
});
