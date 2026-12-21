import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import {
  API_VERSION_PREFIX,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  WORKER_HEARTBEATS_SET,
  workerHeartbeatKey,
  type ExecutionEventEnvelope,
} from "@flowforge/shared";
import cookieParser from "cookie-parser";
import { io, type Socket } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../app.module";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";
import { ExecutionEventsService } from "./execution-events.service";
import { RealtimeGateway } from "./realtime.gateway";

function waitForConnectErrorOrDisconnect(socket: Socket, timeoutMs = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    socket.once("connect_error", done);
    socket.once("disconnect", done);
  });
}

function waitForConnected(socket: Socket, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket connection timeout")), timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe("Phase 6 Monitoring, Durable Events, Worker Health & Socket.IO Gateway (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let eventsService: ExecutionEventsService;
  let baseUrl = "";

  const runId = randomUUID().slice(0, 8);
  const emailA = `rt-a-${runId}@flowforge.test`;
  const emailB = `rt-b-${runId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let wsAId = "";
  let tokenB = "";
  let userBId = "";
  let wsBId = "";
  let wfId = "";
  let verId = "";
  let execId = "";

  const testWorkerIds = [
    `rt-healthy-${runId}`,
    `rt-shutdown-${runId}`,
    `rt-stale-${runId}`,
  ];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.use(cookieParser());
    app.useBodyParser("json", { limit: "2mb" });
    app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
    await app.listen(0, "127.0.0.1");

    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    eventsService = app.get(ExecutionEventsService);

    const regA = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailA, password, displayName: "RT Alice" });
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;
    wsAId = regA.body.workspaces[0].id;

    const regB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "RT Bob" });
    tokenB = regB.body.accessToken;
    userBId = regB.body.user.id;
    wsBId = regB.body.workspaces[0].id;

    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "tx_1", type: "transform", version: 1, position: { x: 200, y: 0 }, config: {} },
        { id: "tx_2", type: "transform", version: 1, position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" },
        { id: "e2", source: "tx_1", sourceHandle: "output", target: "tx_2", targetHandle: "input" },
      ],
    };

    const wf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Realtime Flow", draftGraph: graph });
    wfId = wf.body.id;

    const ver = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v1" });
    verId = ver.body.id;

    const exec = await prisma.workflowExecution.create({
      data: {
        workspaceId: wsAId,
        workflowId: wfId,
        workflowVersionId: verId,
        triggerType: "MANUAL",
        status: "RUNNING",
        triggerPayload: {},
        triggeredById: userAId,
        correlationId: randomUUID(),
      },
    });
    execId = exec.id;

    await prisma.nodeExecution.createMany({
      data: [
        { executionId: execId, nodeId: "t_1", nodeType: "manual_trigger", nodeVersion: 1, attempt: 1, status: "COMPLETED" },
        { executionId: execId, nodeId: "tx_1", nodeType: "transform", nodeVersion: 1, attempt: 1, status: "SKIPPED", skipReason: "BRANCH_NOT_TAKEN" },
      ],
    });
  });

  afterAll(async () => {
    const client = redis.getClient();
    if (client.status === "wait") await client.connect();
    for (const id of testWorkerIds) {
      await client.del(workerHeartbeatKey(id));
      await client.srem(WORKER_HEARTBEATS_SET, id);
    }

    const wsIds = [wsAId, wsBId].filter(Boolean);
    if (wsIds.length > 0) {
      await prisma.executionEvent.deleteMany({ where: { workspaceId: { in: wsIds } } });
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

  it("persists ordered redacted events, deduplicates by dedupKey, paginates, and exposes exact progress", async () => {
    const e1 = await eventsService.publish({
      executionId: execId,
      workspaceId: wsAId,
      workflowId: wfId,
      workflowVersionId: verId,
      eventType: "EXECUTION_STARTED",
      dedupKey: "start-once",
      payload: { apiKey: "secret-should-redact", worker: "w-1" },
    });
    const dup = await eventsService.publish({
      executionId: execId,
      workspaceId: wsAId,
      workflowId: wfId,
      workflowVersionId: verId,
      eventType: "EXECUTION_STARTED",
      dedupKey: "start-once",
      payload: { duplicate: true },
    });
    const e2 = await eventsService.publish({
      executionId: execId,
      workspaceId: wsAId,
      workflowId: wfId,
      workflowVersionId: verId,
      nodeId: "t_1",
      eventType: "NODE_COMPLETED",
      payload: { durationMs: 12 },
    });

    expect(e1?.sequence).toBe(1);
    expect(dup).toBeNull();
    expect(e2?.sequence).toBe(2);
    expect(e1?.payload.apiKey).toBe("[REDACTED]");
    expect(e1?.payload.worker).toBe("w-1");

    // REST cursor replay
    const page1 = await request(app.getHttpServer())
      .get(`/api/v1/executions/${execId}/events?afterSeq=0&limit=1`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0].sequence).toBe(1);
    expect(page1.body.pageInfo.hasMore).toBe(true);

    const page2 = await request(app.getHttpServer())
      .get(`/api/v1/executions/${execId}/events?afterSeq=1&limit=10`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0].eventType).toBe("NODE_COMPLETED");

    // Cross-workspace isolation
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/executions/${execId}/events`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);

    // Exact progress counts (1 completed, 1 skipped, 1 pending out of 3)
    const prog = await request(app.getHttpServer())
      .get(`/api/v1/executions/${execId}/progress`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(prog.status).toBe(200);
    expect(prog.body).toMatchObject({
      executionId: execId,
      status: "RUNNING",
      totalNodes: 3,
      completedNodes: 1,
      skippedNodes: 1,
      pendingNodes: 1,
      failedNodes: 0,
      runningNodes: 0,
    });

    // Date-range filter works cleanly
    const futureFrom = new Date(Date.now() + 86_400_000).toISOString();
    const emptyRange = await request(app.getHttpServer())
      .get(`/api/v1/executions?from=${encodeURIComponent(futureFrom)}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(emptyRange.status).toBe(200);
    expect(emptyRange.body.items).toHaveLength(0);
  });

  it("authenticates Socket.IO connections, enforces workspace authorization, replays missed events, and delivers live updates", async () => {
    // Missing/invalid token must be disconnected.
    const unauthSocket = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      reconnection: false,
    });
    expect(await waitForConnectErrorOrDisconnect(unauthSocket)).toBe(true);
    unauthSocket.close();

    // Connect Alice & Bob with valid tokens.
    const socketA = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      auth: { token: tokenA },
      reconnection: false,
    });
    const socketB = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      auth: { token: tokenB },
      reconnection: false,
    });

    try {
      await Promise.all([waitForConnected(socketA), waitForConnected(socketB)]);

      // Bob cannot subscribe to Alice's execution or workspace.
      const bobExecSub = (await socketB.emitWithAck(REALTIME_EVENTS.executionSubscribe, {
        executionId: execId,
      })) as { ok: boolean; error?: string };
      expect(bobExecSub.ok).toBe(false);
      expect(bobExecSub.error).toBe("NOT_FOUND");

      const bobWsSub = (await socketB.emitWithAck(REALTIME_EVENTS.workspaceSubscribe, {
        workspaceId: wsAId,
      })) as { ok: boolean; error?: string };
      expect(bobWsSub.ok).toBe(false);
      expect(bobWsSub.error).toBe("FORBIDDEN");

      // Alice subscribes with afterSeq=0 and receives missed events via replay.
      const receivedEvents: ExecutionEventEnvelope[] = [];
      socketA.on(REALTIME_EVENTS.executionEvent, (evt: ExecutionEventEnvelope) => {
        receivedEvents.push(evt);
      });

      const aliceSub = (await socketA.emitWithAck(REALTIME_EVENTS.executionSubscribe, {
        executionId: execId,
        afterSeq: 0,
      })) as { ok: boolean; replayedCount: number };
      expect(aliceSub.ok).toBe(true);
      expect(aliceSub.replayedCount).toBe(2);

      // Publish live event over Redis Pub/Sub -> received by Alice in real time!
      const livePromise = new Promise<ExecutionEventEnvelope>((resolve) => {
        socketA.on(REALTIME_EVENTS.executionEvent, (evt: ExecutionEventEnvelope) => {
          if (evt.eventType === "EXECUTION_PROGRESS") resolve(evt);
        });
      });

      await eventsService.publish({
        executionId: execId,
        workspaceId: wsAId,
        workflowId: wfId,
        workflowVersionId: verId,
        eventType: "EXECUTION_PROGRESS",
        payload: { completedNodes: 1, totalNodes: 3 },
      });

      const liveEvt = await livePromise;
      expect(liveEvt.sequence).toBe(3);
      expect(liveEvt.eventType).toBe("EXECUTION_PROGRESS");

      // Explicit replay after sequence 1 returns sequences 2 and 3.
      const replayRes = (await socketA.emitWithAck(REALTIME_EVENTS.executionReplay, {
        executionId: execId,
        afterSeq: 1,
      })) as { ok: boolean; items: ExecutionEventEnvelope[] };
      expect(replayRes.ok).toBe(true);
      expect(replayRes.items.map((e) => e.sequence)).toEqual([2, 3]);
    } finally {
      socketA.close();
      socketB.close();
    }
  });

  it("reports HEALTHY, SHUTTING_DOWN, and STALE worker heartbeats accurately", async () => {
    const client = redis.getClient();
    if (client.status === "wait") await client.connect();

    const nowIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 60_000).toISOString();

    await client.sadd(WORKER_HEARTBEATS_SET, ...testWorkerIds);
    await client.set(
      workerHeartbeatKey(testWorkerIds[0]!),
      JSON.stringify({
        workerId: testWorkerIds[0],
        status: "HEALTHY",
        startedAt: nowIso,
        lastHeartbeatAt: nowIso,
        concurrency: 5,
        activeJobs: 1,
        queues: ["workflow-execution"],
      }),
      "EX",
      60,
    );
    await client.set(
      workerHeartbeatKey(testWorkerIds[1]!),
      JSON.stringify({
        workerId: testWorkerIds[1],
        status: "SHUTTING_DOWN",
        startedAt: nowIso,
        lastHeartbeatAt: nowIso,
        concurrency: 5,
        activeJobs: 0,
        queues: ["workflow-execution"],
      }),
      "EX",
      60,
    );
    await client.set(
      workerHeartbeatKey(testWorkerIds[2]!),
      JSON.stringify({
        workerId: testWorkerIds[2],
        status: "HEALTHY",
        startedAt: staleIso,
        lastHeartbeatAt: staleIso,
        concurrency: 5,
        activeJobs: 0,
        queues: ["workflow-execution"],
      }),
      "EX",
      60,
    );

    // Unauthenticated call returns 401.
    expect((await request(app.getHttpServer()).get("/api/v1/health/workers")).status).toBe(401);

    const res = await request(app.getHttpServer())
      .get("/api/v1/health/workers")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);

    const byId = new Map<string, { status: string }>(
      res.body.items.map((w: { workerId: string; status: string }) => [w.workerId, w]),
    );
    expect(byId.get(testWorkerIds[0]!)?.status).toBe("HEALTHY");
    expect(byId.get(testWorkerIds[1]!)?.status).toBe("SHUTTING_DOWN");
    expect(byId.get(testWorkerIds[2]!)?.status).toBe("STALE");

    // Public /health/ready exposes minimal non-sensitive summary only.
    const ready = await request(app.getHttpServer()).get("/api/v1/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.checks.workers.activeCount).toBeGreaterThanOrEqual(1);
    expect(ready.body.checks.workers.items).toBeUndefined();
  });

  it("buffers live events arriving mid-replay and flushes strictly ordered without duplicates or gaps", async () => {
    const gateway = app.get(RealtimeGateway);
    const raceExec = await prisma.workflowExecution.create({
      data: {
        workspaceId: wsAId,
        workflowId: wfId,
        workflowVersionId: verId,
        triggerType: "MANUAL",
        status: "RUNNING",
        triggerPayload: {},
        triggeredById: userAId,
        correlationId: randomUUID(),
      },
    });

    const e1 = await eventsService.publish({
      executionId: raceExec.id,
      workspaceId: wsAId,
      workflowId: wfId,
      workflowVersionId: verId,
      eventType: "EXECUTION_CREATED",
      dedupKey: "exec:created",
    });
    const e2 = await eventsService.publish({
      executionId: raceExec.id,
      workspaceId: wsAId,
      workflowId: wfId,
      workflowVersionId: verId,
      eventType: "EXECUTION_QUEUED",
      dedupKey: "exec:queued",
    });
    expect(e1?.sequence).toBe(1);
    expect(e2?.sequence).toBe(2);

    const origListEvents = eventsService.listEvents.bind(eventsService);
    const spy = vi.spyOn(eventsService, "listEvents").mockImplementationOnce(async (ws, id, q) => {
      const res = await origListEvents(ws, id, q);
      // Simulate live events seq=3 & seq=4 (plus duplicate seq=2) arriving while DB replay is in flight!
      gateway.broadcastEvent({ ...e2!, sequence: 2 });
      gateway.broadcastEvent({
        ...e2!,
        id: randomUUID(),
        eventType: "EXECUTION_STARTED",
        sequence: 3,
      });
      gateway.broadcastEvent({
        ...e2!,
        id: randomUUID(),
        eventType: "EXECUTION_COMPLETED",
        sequence: 4,
      });
      return res;
    });

    const socket = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      auth: { token: tokenA },
      reconnection: false,
    });
    try {
      await waitForConnected(socket);
      const receivedSeqs: number[] = [];
      socket.on(REALTIME_EVENTS.executionEvent, (evt: ExecutionEventEnvelope) => {
        if (evt.executionId === raceExec.id) receivedSeqs.push(evt.sequence);
      });

      const ack = (await socket.emitWithAck(REALTIME_EVENTS.executionSubscribe, {
        executionId: raceExec.id,
        afterSeq: 0,
      })) as {
        ok: boolean;
        replayedCount: number;
        flushedLiveCount: number;
        lastSequence: number;
        hasMore: boolean;
      };

      await new Promise((r) => setTimeout(r, 150));
      expect(ack.ok).toBe(true);
      expect(ack.hasMore).toBe(false);
      expect(ack.replayedCount).toBe(2);
      expect(ack.flushedLiveCount).toBe(2);
      expect(ack.lastSequence).toBe(4);
      // Strictly ascending, zero gaps, zero duplicates!
      expect(receivedSeqs).toEqual([1, 2, 3, 4]);
    } finally {
      spy.mockRestore();
      socket.close();
    }
  });

  it("prunes expired worker heartbeat keys atomically while preserving active workers", async () => {
    const client = redis.getClient();
    if (client.status === "wait") await client.connect();
    const expiredId = `rt-expired-${runId}`;
    const aliveId = `rt-alive-${runId}`;
    testWorkerIds.push(expiredId, aliveId);

    const nowIso = new Date().toISOString();
    await client.del(workerHeartbeatKey(expiredId));
    await client.set(
      workerHeartbeatKey(aliveId),
      JSON.stringify({
        workerId: aliveId,
        instanceId: "inst-alive-1",
        status: "HEALTHY",
        startedAt: nowIso,
        lastHeartbeatAt: nowIso,
        concurrency: 5,
        activeJobs: 0,
        queues: ["workflow-execution"],
      }),
      "EX",
      60,
    );
    await client.sadd(WORKER_HEARTBEATS_SET, expiredId, aliveId);

    const res = await request(app.getHttpServer())
      .get("/api/v1/health/workers")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(res.status).toBe(200);

    const byId = new Map<string, { status: string }>(
      res.body.items.map((w: { workerId: string; status: string }) => [w.workerId, w]),
    );
    expect(byId.get(expiredId)?.status).toBe("STALE");
    expect(byId.get(aliveId)?.status).toBe("HEALTHY");

    // Expired ID must have been pruned from Redis registry; active ID remains.
    expect(await client.sismember(WORKER_HEARTBEATS_SET, expiredId)).toBe(0);
    expect(await client.sismember(WORKER_HEARTBEATS_SET, aliveId)).toBe(1);
  });

  it("enforces realtime origin allowlist, input validation, malformed cookie resilience, and inactive-user revocation", async () => {
    // 1. Disallowed browser Origin is disconnected.
    const badOriginSocket = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      auth: { token: tokenA },
      extraHeaders: { origin: "https://evil.example.com" },
      reconnection: false,
    });
    expect(await waitForConnectErrorOrDisconnect(badOriginSocket)).toBe(true);
    badOriginSocket.close();

    // 2. Malformed percent-encoded cookie without Bearer token is rejected safely (no crash).
    const badCookieSocket = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      extraHeaders: { cookie: "ff_access_token=%E0%A4%A" },
      reconnection: false,
    });
    expect(await waitForConnectErrorOrDisconnect(badCookieSocket)).toBe(true);
    badCookieSocket.close();

    // 3. Invalid cursor / malformed UUID on REST replay endpoint -> 400.
    const badRestCursor = await request(app.getHttpServer())
      .get(`/api/v1/executions/${execId}/events?afterSeq=-5`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(badRestCursor.status).toBe(400);

    const badRestUuid = await request(app.getHttpServer())
      .get("/api/v1/executions/not-a-uuid/events")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(badRestUuid.status).toBe(400);

    // 4. Invalid payloads on Socket.IO + deactivated user blocked from new subscriptions.
    const socketA = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      transports: ["websocket"],
      auth: { token: tokenA },
      reconnection: false,
    });
    try {
      await waitForConnected(socketA);

      const badSub = (await socketA.emitWithAck(REALTIME_EVENTS.executionSubscribe, {
        executionId: "bad-id",
      })) as { ok: boolean; error?: string };
      expect(badSub).toEqual({ ok: false, error: "VALIDATION_ERROR" });

      const badReplay = (await socketA.emitWithAck(REALTIME_EVENTS.executionReplay, {
        executionId: execId,
        afterSeq: -1,
      })) as { ok: boolean; error?: string };
      expect(badReplay).toEqual({ ok: false, error: "VALIDATION_ERROR" });

      // Deactivate Alice mid-connection and verify she cannot open new subscriptions.
      await prisma.user.update({ where: { id: userAId }, data: { isActive: false } });
      const blockedExec = (await socketA.emitWithAck(REALTIME_EVENTS.executionSubscribe, {
        executionId: execId,
      })) as { ok: boolean; error?: string };
      expect(blockedExec).toEqual({ ok: false, error: "NOT_FOUND" });

      const blockedWs = (await socketA.emitWithAck(REALTIME_EVENTS.workspaceSubscribe, {
        workspaceId: wsAId,
      })) as { ok: boolean; error?: string };
      expect(blockedWs).toEqual({ ok: false, error: "FORBIDDEN" });
    } finally {
      await prisma.user.update({ where: { id: userAId }, data: { isActive: true } });
      socketA.close();
    }
  });

  it("emits EXECUTION_CREATED -> EXECUTION_QUEUED consistently for manual executions", async () => {
    const execRes = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wfId}/execute`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ triggerInput: { hello: "world" } });
    expect(execRes.status).toBe(202);

    const events = await prisma.executionEvent.findMany({
      where: { executionId: execRes.body.executionId },
      orderBy: { sequence: "asc" },
    });
    expect(events.map((e) => e.eventType)).toEqual(["EXECUTION_CREATED", "EXECUTION_QUEUED"]);
  });
});
