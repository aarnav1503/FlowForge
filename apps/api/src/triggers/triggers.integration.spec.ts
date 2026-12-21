import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { API_VERSION_PREFIX } from "@flowforge/shared";
import cookieParser from "cookie-parser";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../app.module";
import { PrismaService } from "../prisma/prisma.service";
import { computeHmacSignature } from "./webhook-crypto";

describe("Phase 5 Triggers & Webhooks API (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const runId = randomUUID().slice(0, 8);
  const emailA = `trig-a-${runId}@flowforge.test`;
  const emailB = `trig-b-${runId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let workspaceAId = "";
  let tokenB = "";
  let userBId = "";
  let workspaceBId = "";
  let workflowId = "";

  const validGraph = {
    schemaVersion: "1.0",
    nodes: [
      { id: "t_1", type: "webhook_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
      {
        id: "tx_1",
        type: "transform",
        version: 1,
        position: { x: 200, y: 0 },
        config: {
          mode: "replace",
          mappings: [{ targetKey: "ok", valueType: "literal", value: true }],
        },
      },
    ],
    edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" }],
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    app.use(cookieParser());
    app.useBodyParser("json", { limit: "2mb" });
    app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
    await app.init();

    prisma = app.get(PrismaService);

    const regA = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailA, password, displayName: "Trigger Alice" });
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;
    workspaceAId = regA.body.workspaces[0].id;

    const regB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "Trigger Bob" });
    tokenB = regB.body.accessToken;
    userBId = regB.body.user.id;
    workspaceBId = regB.body.workspaces[0].id;

    const wf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Webhook Flow", draftGraph: validGraph });
    workflowId = wf.body.id;
  });

  afterAll(async () => {
    const wsIds = [workspaceAId, workspaceBId].filter(Boolean);
    if (wsIds.length > 0) {
      await prisma.executionEvent.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.webhookDelivery.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.executionLog.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.nodeExecution.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.workflowExecution.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.trigger.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workflow.updateMany({ where: { workspaceId: { in: wsIds } }, data: { activeVersionId: null } });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId: { in: wsIds } } } });
      await prisma.workflow.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspace.deleteMany({ where: { id: { in: wsIds } } });
    }
    const userIds = [userAId, userBId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app.close();
  });

  it("encrypts webhook secrets at rest, enforces HMAC/timestamp/replay/dedup, rotation, disable, and isolation", async () => {
    const created = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${workflowId}/triggers/webhook`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Orders Webhook" });

    expect(created.status).toBe(201);
    expect(created.body.webhookSecret).toMatch(/^whsec_/);
    expect(created.body.pathToken).toBeTruthy();

    const triggerId = created.body.id as string;
    const pathToken = created.body.pathToken as string;
    const initialSecret = created.body.webhookSecret as string;

    // DB stores ONLY encrypted envelope — never plaintext secret.
    const dbRow = await prisma.trigger.findUniqueOrThrow({ where: { id: triggerId } });
    expect(dbRow.secretCiphertext).toBeTruthy();
    expect(dbRow.secretIv).toBeTruthy();
    expect(dbRow.secretAuthTag).toBeTruthy();
    expect(dbRow.secretCiphertext).not.toContain(initialSecret);

    // GET never returns secret or encrypted fields.
    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/triggers/${triggerId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.webhookSecret).toBeUndefined();
    expect(getRes.body.secretCiphertext).toBeUndefined();

    // Workspace isolation: Bob gets 404.
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/triggers/${triggerId}`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);

    const payload = JSON.stringify({ orderId: "ORD-1", total: 100 });
    const tsNow = String(Math.floor(Date.now() / 1000));
    const validSig = computeHmacSignature(initialSecret, tsNow, payload);

    // Invalid signature -> 401.
    const badSig = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", tsNow)
      .set("x-flowforge-signature", "sha256=deadbeef")
      .send(payload);
    expect(badSig.status).toBe(401);
    expect(badSig.body.error.code).toBe("WEBHOOK_SIGNATURE_INVALID");

    // Expired timestamp -> 401.
    const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
    const expiredSig = computeHmacSignature(initialSecret, oldTs, payload);
    const expired = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", oldTs)
      .set("x-flowforge-signature", expiredSig)
      .send(payload);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe("WEBHOOK_TIMESTAMP_INVALID");

    // Unsupported Content-Type -> 415.
    const badCt = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/xml")
      .send("<x/>");
    expect(badCt.status).toBe(415);

    // Valid signed webhook with delivery ID -> 202 Accepted.
    const accepted = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", tsNow)
      .set("x-flowforge-signature", validSig)
      .set("idempotency-key", "deliv-001")
      .send(payload);
    expect(accepted.status).toBe(202);
    expect(accepted.body.deduplicated).toBe(false);
    expect(accepted.body.executionId).toBeTruthy();

    // Duplicate delivery ID -> 200 deduplicated with SAME executionId.
    const dup = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", tsNow)
      .set("x-flowforge-signature", validSig)
      .set("idempotency-key", "deliv-001")
      .send(payload);
    expect(dup.status).toBe(200);
    expect(dup.body.deduplicated).toBe(true);
    expect(dup.body.executionId).toBe(accepted.body.executionId);

    // Exact signature+timestamp replay WITHOUT delivery ID -> 401 WEBHOOK_REPLAY_DETECTED.
    const replay = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", tsNow)
      .set("x-flowforge-signature", validSig)
      .send(payload);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("WEBHOOK_REPLAY_DETECTED");

    // Secret rotation invalidates old secret and accepts new secret.
    const rotated = await request(app.getHttpServer())
      .post(`/api/v1/triggers/${triggerId}/rotate-secret`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(rotated.status).toBe(200);
    const newSecret = rotated.body.webhookSecret as string;
    expect(newSecret).not.toBe(initialSecret);

    const ts2 = String(Math.floor(Date.now() / 1000) + 1);
    const oldAfterRotate = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", ts2)
      .set("x-flowforge-signature", computeHmacSignature(initialSecret, ts2, payload))
      .send(payload);
    expect(oldAfterRotate.status).toBe(401);

    const newAfterRotate = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", ts2)
      .set("x-flowforge-signature", computeHmacSignature(newSecret, ts2, payload))
      .send(payload);
    expect(newAfterRotate.status).toBe(202);

    // Verify webhook execution emits consistent EXECUTION_CREATED -> EXECUTION_QUEUED lifecycle events.
    const whEvents = await prisma.executionEvent.findMany({
      where: { executionId: newAfterRotate.body.executionId },
      orderBy: { sequence: "asc" },
    });
    expect(whEvents.map((e) => e.eventType)).toEqual(["EXECUTION_CREATED", "EXECUTION_QUEUED"]);

    // Deliveries endpoint redacts signature/auth headers.
    const deliveries = await request(app.getHttpServer())
      .get(`/api/v1/triggers/${triggerId}/deliveries`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(deliveries.status).toBe(200);
    expect(deliveries.body.items.length).toBeGreaterThanOrEqual(3);
    for (const d of deliveries.body.items) {
      if (d.headersRedacted?.["x-flowforge-signature"]) {
        expect(d.headersRedacted["x-flowforge-signature"]).toBe("[REDACTED]");
      }
    }

    // Disabling trigger blocks new deliveries.
    const disabled = await request(app.getHttpServer())
      .post(`/api/v1/triggers/${triggerId}/disable`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.enabled).toBe(false);

    const afterDisable = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${pathToken}`)
      .set("Content-Type", "application/json")
      .set("x-flowforge-timestamp", ts2)
      .set("x-flowforge-signature", computeHmacSignature(newSecret, ts2, payload))
      .send(payload);
    expect(afterDisable.status).toBe(403);
  });

  it("validates cron/timezone on schedule triggers and supports lifecycle management", async () => {
    const badCron = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${workflowId}/triggers/schedule`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Bad", cronExpression: "invalid", timezone: "UTC" });
    expect(badCron.status).toBe(400);

    const badTz = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${workflowId}/triggers/schedule`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Bad TZ", cronExpression: "0 * * * *", timezone: "Invalid/Zone" });
    expect(badTz.status).toBe(400);

    const created = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${workflowId}/triggers/schedule`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        name: "Hourly Sync",
        cronExpression: "0 * * * *",
        timezone: "America/New_York",
        catchUpPolicy: "RUN_ONCE",
      });
    expect(created.status).toBe(201);
    expect(created.body.nextRunAt).toBeTruthy();

    const del = await request(app.getHttpServer())
      .delete(`/api/v1/triggers/${created.body.id}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(del.status).toBe(204);

    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/triggers/${created.body.id}`)
          .set("Authorization", `Bearer ${tokenA}`)
      ).status,
    ).toBe(404);
  });
});
