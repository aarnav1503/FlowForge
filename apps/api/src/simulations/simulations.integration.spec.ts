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

describe("Phase 7 Simulations API (Integration & Production Isolation)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const runId = randomUUID().slice(0, 8);
  const emailA = `sim-a-${runId}@flowforge.test`;
  const emailB = `sim-b-${runId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let wsAId = "";
  let tokenB = "";
  let userBId = "";
  let wsBId = "";
  let wfId = "";
  let v1Id = "";

  const graphV1 = {
    schemaVersion: "1.0",
    nodes: [
      { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
      {
        id: "h_1",
        type: "http_request",
        version: 1,
        position: { x: 200, y: 0 },
        config: { method: "GET", url: "https://api.internal.test/v1/user", failOnHttpError: true },
      },
      {
        id: "tx_1",
        type: "transform",
        version: 1,
        position: { x: 400, y: 0 },
        config: {
          mode: "replace",
          mappings: [{ targetKey: "label", valueType: "literal", value: "from-v1" }],
        },
      },
    ],
    edges: [
      { id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
      { id: "e2", source: "h_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" },
    ],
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
      .send({ email: emailA, password, displayName: "Sim Alice" });
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;
    wsAId = regA.body.workspaces[0].id;

    const regB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "Sim Bob" });
    tokenB = regB.body.accessToken;
    userBId = regB.body.user.id;
    wsBId = regB.body.workspaces[0].id;

    const wf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Sim Flow", draftGraph: graphV1 });
    wfId = wf.body.id;
  });

  afterAll(async () => {
    const wsIds = [wsAId, wsBId].filter(Boolean);
    if (wsIds.length > 0) {
      await prisma.simulationNodeResult.deleteMany({
        where: { simulationRun: { workspaceId: { in: wsIds } } },
      });
      await prisma.simulationRun.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.executionEvent.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.executionLog.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.nodeExecution.deleteMany({ where: { execution: { workspaceId: { in: wsIds } } } });
      await prisma.workflowExecution.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workflow.updateMany({
        where: { workspaceId: { in: wsIds } },
        data: { activeVersionId: null },
      });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId: { in: wsIds } } } });
      await prisma.workflow.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspace.deleteMany({ where: { id: { in: wsIds } } });
    }
    const userIds = [userAId, userBId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.refreshSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app.close();
  });

  it("requires authentication and saved immutable version before simulating", async () => {
    const unauth = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/simulate`)
      .send({});
    expect(unauth.status).toBe(401);

    const noVersion = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/simulate`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ triggerInput: { ok: true } });
    expect(noVersion.status).toBe(400);
    expect(noVersion.body.error.code).toBe("NO_WORKFLOW_VERSION");
  });

  it("pins simulation to immutable WorkflowVersion, isolates completely from production execution tables, and enforces workspace isolation", async () => {
    const ver1 = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v1" });
    expect(ver1.status).toBe(201);
    v1Id = ver1.body.id;

    // Run simulation against v1 with mock HTTP fixture.
    const simRes = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/simulate`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        workflowVersionId: v1Id,
        triggerInput: { userId: "u-1", apiKey: "secret-should-redact" },
        httpFixtures: [
          {
            nodeId: "h_1",
            status: 200,
            headers: { "content-type": "application/json", authorization: "Bearer hide-me" },
            body: { name: "Alice" },
          },
        ],
      });
    expect(simRes.status).toBe(201);
    expect(simRes.body.status).toBe("COMPLETED");
    expect(simRes.body.workflowVersionId).toBe(v1Id);
    expect(simRes.body.completedNodes).toBe(3);
    expect(simRes.body.triggerInput.apiKey).toBe("[REDACTED]");
    expect(simRes.body.traceEvents.length).toBeGreaterThanOrEqual(5);

    const simId = simRes.body.id;

    // Mutate workflow draft & save v2 — simulation 1 must remain pinned to v1!
    const wfCurrent = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${wfId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    const graphV2 = {
      ...graphV1,
      nodes: [
        graphV1.nodes[0],
        graphV1.nodes[1],
        {
          ...graphV1.nodes[2],
          config: {
            mode: "replace",
            mappings: [{ targetKey: "label", valueType: "literal", value: "from-v2" }],
          },
        },
      ],
    };
    await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${wfId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ draftRevision: wfCurrent.body.draftRevision, draftGraph: graphV2 });
    const ver2 = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v2" });
    expect(ver2.status).toBe(201);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/simulations/${simId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(detail.status).toBe(200);
    expect(detail.body.workflowVersionId).toBe(v1Id);
    const txResult = detail.body.nodeResults.find((n: { nodeId: string }) => n.nodeId === "tx_1");
    expect(txResult.output).toEqual({ label: "from-v1" });

    // Ordered node results endpoint.
    const nodesRes = await request(app.getHttpServer())
      .get(`/api/v1/simulations/${simId}/nodes`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(nodesRes.status).toBe(200);
    expect(nodesRes.body.items.map((n: { executionOrder: number }) => n.executionOrder)).toEqual([1, 2, 3]);

    // History listing.
    const history = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${wfId}/simulations`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(history.status).toBe(200);
    expect(history.body.items).toHaveLength(1);

    // Cancelling an already terminal simulation returns 409 CONFLICT.
    const cancelRes = await request(app.getHttpServer())
      .post(`/api/v1/simulations/${simId}/cancel`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(cancelRes.status).toBe(409);

    // Cross-workspace isolation: Bob cannot read or simulate Alice's workflow/simulation.
    expect(
      (await request(app.getHttpServer()).get(`/api/v1/simulations/${simId}`).set("Authorization", `Bearer ${tokenB}`))
        .status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/workflows/${wfId}/simulate`)
          .set("Authorization", `Bearer ${tokenB}`)
          .send({ workflowVersionId: v1Id })
      ).status,
    ).toBe(404);

    // Invalid fixture rejected with 400.
    const badFixture = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/simulate`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        workflowVersionId: v1Id,
        httpFixtures: [{ nodeId: "h_1", status: 999, body: {} }],
      });
    expect(badFixture.status).toBe(400);

    // STRICT PRODUCTION ISOLATION PROOF: zero production execution records created!
    expect(await prisma.workflowExecution.count({ where: { workspaceId: wsAId } })).toBe(0);
    expect(await prisma.nodeExecution.count({ where: { execution: { workspaceId: wsAId } } })).toBe(0);
    expect(await prisma.executionEvent.count({ where: { workspaceId: wsAId } })).toBe(0);
  });
});
