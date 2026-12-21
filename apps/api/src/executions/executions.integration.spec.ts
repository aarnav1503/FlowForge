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

describe("Phase 4 Executions API (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const runId = randomUUID().slice(0, 8);
  const emailA = `exec-api-a-${runId}@flowforge.test`;
  const emailB = `exec-api-b-${runId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let workspaceAId = "";
  let tokenB = "";
  let userBId = "";
  let workspaceBId = "";

  const executableGraph = {
    schemaVersion: "1.0",
    nodes: [
      { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
      {
        id: "tx_1",
        type: "transform",
        version: 1,
        position: { x: 200, y: 0 },
        config: {
          mode: "replace",
          mappings: [{ targetKey: "greeting", valueType: "literal", value: "hi" }],
        },
      },
    ],
    edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" }],
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.use(cookieParser());
    app.useBodyParser("json", { limit: "2mb" });
    app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
    await app.init();

    prisma = app.get(PrismaService);

    const regA = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailA, password, displayName: "Exec Alice" });
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;
    workspaceAId = regA.body.workspaces[0].id;

    const regB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "Exec Bob" });
    tokenB = regB.body.accessToken;
    userBId = regB.body.user.id;
    workspaceBId = regB.body.workspaces[0].id;
  });

  afterAll(async () => {
    const wsIds = [workspaceAId, workspaceBId].filter(Boolean);
    if (wsIds.length > 0) {
      await prisma.executionLog.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.nodeExecution.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.workflowExecution.deleteMany({ where: { workspaceId: { in: wsIds } } });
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

  it("enforces auth, auto-snapshots on execute, redacts secrets, isolates workspaces, and cancels queued runs", async () => {
    expect((await request(app.getHttpServer()).get("/api/v1/executions")).status).toBe(401);

    const wf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "API Execute Snapshot Flow", draftGraph: executableGraph });
    expect(wf.status).toBe(201);

    // Invalid empty draft cannot execute (400).
    const emptyWf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Empty Flow" });
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/workflows/${emptyWf.body.id}/execute`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({})
      ).status,
    ).toBe(400);

    const execRes = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf.body.id}/execute`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ triggerInput: { apiKey: "super-secret-value", user: "alice" } });

    expect(execRes.status).toBe(202);
    expect(execRes.body.status).toBe("QUEUED");
    const executionId = execRes.body.executionId as string;

    // Verify immutable AUTO_SNAPSHOT_ON_EXECUTE version created and secret redacted.
    const ver = await prisma.workflowVersion.findUniqueOrThrow({
      where: { id: execRes.body.workflowVersionId },
    });
    expect(ver.source).toBe("AUTO_SNAPSHOT_ON_EXECUTE");

    const dbExec = await prisma.workflowExecution.findUniqueOrThrow({ where: { id: executionId } });
    expect((dbExec.triggerPayload as Record<string, unknown>).apiKey).toBe("[REDACTED]");
    expect((dbExec.triggerPayload as Record<string, unknown>).user).toBe("alice");

    // Workspace isolation: Bob cannot read, list, inspect logs, or cancel Alice's execution.
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/executions/${executionId}`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/executions/${executionId}/logs`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/executions/${executionId}/cancel`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);

    // Cancel queued execution.
    const cancelRes = await request(app.getHttpServer())
      .post(`/api/v1/executions/${executionId}/cancel`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(cancelRes.status).toBe(202);
    expect(cancelRes.body.status).toBe("CANCELLED");

    // Cancelling again (terminal state) must return 409.
    const cancelAgain = await request(app.getHttpServer())
      .post(`/api/v1/executions/${executionId}/cancel`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error.code).toBe("INVALID_STATE_TRANSITION");

    // Filtered listing returns the cancelled execution.
    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${wf.body.id}/executions?status=CANCELLED`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].id).toBe(executionId);
  });
});
