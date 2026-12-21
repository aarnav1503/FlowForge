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

describe("Phase 10 Workflow Version Control, Diff & Safe Restore API (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const runId = randomUUID().slice(0, 8);
  const emailA = `vc-a-${runId}@flowforge.test`;
  const emailB = `vc-b-${runId}@flowforge.test`;
  const emailV = `vc-v-${runId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let wsAId = "";
  let tokenB = "";
  let userBId = "";
  let wsBId = "";
  let tokenV = "";
  let userVId = "";
  let wsVId = "";

  let wf1Id = "";
  let wf2Id = "";
  let v1Id = "";
  let v2Id = "";
  let v3Id = "";
  let wf2VerId = "";

  const graphV1 = {
    schemaVersion: "1.0",
    nodes: [
      { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
      {
        id: "h_1",
        type: "http_request",
        version: 1,
        position: { x: 200, y: 0 },
        config: { method: "GET", url: "https://api.example.com/v1", timeoutMs: 5000 },
      },
    ],
    edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" }],
  };

  const graphV2 = {
    schemaVersion: "1.0",
    nodes: [
      { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
      {
        id: "h_1",
        type: "http_request",
        version: 1,
        position: { x: 200, y: 0 },
        config: { method: "POST", url: "https://api.example.com/v1", timeoutMs: 5000 },
      },
      {
        id: "d_1",
        type: "delay",
        version: 1,
        position: { x: 420, y: 0 },
        config: { duration: 5, unit: "seconds" },
      },
    ],
    edges: [
      { id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
      { id: "e2", source: "h_1", sourceHandle: "output", target: "d_1", targetHandle: "input" },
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
      .send({ email: emailA, password, displayName: "VC Alice" });
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;
    wsAId = regA.body.workspaces[0].id;

    const regB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "VC Bob" });
    tokenB = regB.body.accessToken;
    userBId = regB.body.user.id;
    wsBId = regB.body.workspaces[0].id;

    const regV = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailV, password, displayName: "VC Viewer" });
    tokenV = regV.body.accessToken;
    userVId = regV.body.user.id;
    wsVId = regV.body.workspaces[0].id;

    await prisma.workspaceMember.create({
      data: { workspaceId: wsAId, userId: userVId, role: "VIEWER" },
    });

    const wf1 = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Versioned Flow", draftGraph: graphV1 });
    wf1Id = wf1.body.id;

    const ver1 = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf1Id}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v1" });
    v1Id = ver1.body.id;

    await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${wf1Id}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ expectedRevision: 1, draftGraph: graphV2 });
    const ver2 = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf1Id}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v2", changeDescription: "Switch to POST and add delay" });
    v2Id = ver2.body.id;

    const ver3 = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf1Id}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "v3" });
    v3Id = ver3.body.id;

    const wf2 = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Other Flow", draftGraph: graphV1 });
    wf2Id = wf2.body.id;
    const wf2Ver = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf2Id}/versions`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "other-v1" });
    wf2VerId = wf2Ver.body.id;
  });

  afterAll(async () => {
    const wsIds = [wsAId, wsBId, wsVId].filter(Boolean);
    if (wsIds.length > 0) {
      await prisma.workflowExecution.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workflow.updateMany({ where: { workspaceId: { in: wsIds } }, data: { activeVersionId: null } });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId: { in: wsIds } } } });
      await prisma.workflow.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: { in: wsIds } } });
      await prisma.workspace.deleteMany({ where: { id: { in: wsIds } } });
    }
    const uIds = [userAId, userBId, userVId].filter(Boolean);
    if (uIds.length > 0) {
      await prisma.refreshSession.deleteMany({ where: { userId: { in: uIds } } });
      await prisma.user.deleteMany({ where: { id: { in: uIds } } });
    }
    await app.close();
  });

  it("paginates version history deterministically by versionNumber DESC with safe creator metadata", async () => {
    const seen: number[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 4; i += 1) {
      const url = `/api/v1/workflows/${wf1Id}/versions?limit=1${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${tokenV}`).set("X-Workspace-Id", wsAId);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      const item = res.body.items[0];
      seen.push(item.versionNumber);
      // Safe creator metadata only (no email or passwordHash).
      expect(item.createdBy).toEqual({ id: userAId, displayName: "VC Alice" });
      expect(item.createdBy.email).toBeUndefined();
      expect(item.createdBy.passwordHash).toBeUndefined();
      if (!res.body.pageInfo.hasMore) break;
      cursor = res.body.pageInfo.nextCursor;
    }
    expect(seen).toEqual([3, 2, 1]);
  });

  it("compares two versions accurately with field-level config diff and enforces authorization/cross-workflow isolation", async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${wf1Id}/versions/compare?from=${v1Id}&to=${v2Id}`)
      .set("Authorization", `Bearer ${tokenV}`)
      .set("X-Workspace-Id", wsAId);
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      addedNodes: 1,
      removedNodes: 0,
      modifiedNodes: 1,
      addedEdges: 1,
      removedEdges: 0,
      modifiedEdges: 0,
    });
    expect(res.body.addedNodeIds).toEqual(["d_1"]);
    expect(res.body.modifiedNodeIds).toEqual(["h_1"]);
    expect(res.body.nodes.modified[0].configChanges).toEqual([
      expect.objectContaining({ path: "method", kind: "MODIFIED", before: "GET", after: "POST" }),
    ]);

    // Cross-workflow version comparison rejected with 404.
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/workflows/${wf1Id}/versions/compare?from=${v1Id}&to=${wf2VerId}`)
          .set("Authorization", `Bearer ${tokenA}`)
      ).status,
    ).toBe(404);

    // Cross-workspace rejected with 404.
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/workflows/${wf1Id}/versions/compare?from=${v1Id}&to=${v2Id}`)
          .set("Authorization", `Bearer ${tokenB}`)
      ).status,
    ).toBe(404);

    // Malformed UUID rejected with 400.
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/workflows/${wf1Id}/versions/compare?from=bad&to=${v2Id}`)
          .set("Authorization", `Bearer ${tokenA}`)
      ).status,
    ).toBe(400);
  });

  it("restores v1 safely as v4, preserves v1-v3 verbatim, enforces optimistic concurrency, RBAC, and zero auto-execution", async () => {
    // Unauthenticated -> 401; VIEWER -> 403; cross-workflow version -> 404.
    expect(
      (await request(app.getHttpServer()).post(`/api/v1/workflows/${wf1Id}/versions/${v1Id}/restore`).send({ expectedRevision: 2 })).status,
    ).toBe(401);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/workflows/${wf1Id}/versions/${v1Id}/restore`)
          .set("Authorization", `Bearer ${tokenV}`)
          .set("X-Workspace-Id", wsAId)
          .send({ expectedRevision: 2 })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/workflows/${wf1Id}/versions/${wf2VerId}/restore`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ expectedRevision: 2 })
      ).status,
    ).toBe(404);

    // Stale revision -> 409 CONFLICT.
    const stale = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf1Id}/versions/${v1Id}/restore`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ expectedRevision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("DRAFT_REVISION_CONFLICT");

    const v1Before = await prisma.workflowVersion.findUniqueOrThrow({ where: { id: v1Id } });
    const v3Before = await prisma.workflowVersion.findUniqueOrThrow({ where: { id: v3Id } });

    // Concurrent restore attempts with same expectedRevision=2: strictly ONE succeeds (201), ONE conflicts (409)!
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/workflows/${wf1Id}/versions/${v1Id}/restore`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ expectedRevision: 2, reason: "Rollback to v1" }),
      request(app.getHttpServer())
        .post(`/api/v1/workflows/${wf1Id}/versions/${v1Id}/restore`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ expectedRevision: 2, reason: "Concurrent rollback" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    expect(winner.body.newVersion.versionNumber).toBe(4);
    expect(winner.body.newVersion.source).toBe("RESTORE");
    expect(winner.body.newVersion.restoredFromVersionId).toBe(v1Id);
    expect(winner.body.newVersion.graphHash).toBe(v1Before.graphHash);
    expect(winner.body.newVersion.isActive).toBe(true);
    expect(winner.body.workflow.activeVersionId).toBe(winner.body.newVersion.id);
    expect(winner.body.workflow.draftRevision).toBe(3);

    // Historical versions v1-v3 remain strictly untouched.
    const v1After = await prisma.workflowVersion.findUniqueOrThrow({ where: { id: v1Id } });
    const v3After = await prisma.workflowVersion.findUniqueOrThrow({ where: { id: v3Id } });
    expect(v1After.graphHash).toBe(v1Before.graphHash);
    expect(v3After.graphHash).toBe(v3Before.graphHash);

    // No automatic execution triggered by restore.
    expect(await prisma.workflowExecution.count({ where: { workspaceId: wsAId } })).toBe(0);
  });

  it("rejects restoring an invalid/unsupported historical snapshot safely without rewriting", async () => {
    const badVer = await prisma.workflowVersion.create({
      data: {
        workflowId: wf2Id,
        versionNumber: 2,
        source: "MANUAL_SAVE",
        snapshotName: "Unsupported Node",
        graphJson: {
          schemaVersion: "1.0",
          nodes: [{ id: "legacy_1", type: "removed_legacy_node", version: 1, position: { x: 0, y: 0 }, config: {} }],
          edges: [],
        },
        graphHash: "b".repeat(64),
        schemaVersion: "1.0",
        createdById: userAId,
      },
    });
    await prisma.workflow.update({ where: { id: wf2Id }, data: { latestVersionNumber: 2 } });

    const res = await request(app.getHttpServer())
      .post(`/api/v1/workflows/${wf2Id}/versions/${badVer.id}/restore`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ expectedRevision: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("RESTORE_VALIDATION_FAILED");
  });
});
