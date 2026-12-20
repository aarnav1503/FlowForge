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
import { WorkflowsService } from "./workflows.service";

const validExecutableGraph = {
  schemaVersion: "1.0",
  nodes: [
    {
      id: "trigger_1",
      type: "manual_trigger",
      version: 1,
      position: { x: 100, y: 150 },
      config: {},
    },
    {
      id: "check_1",
      type: "condition",
      version: 1,
      position: { x: 350, y: 150 },
      config: { combinator: "and", rules: [] },
    },
    {
      id: "transform_1",
      type: "transform",
      version: 1,
      position: { x: 600, y: 100 },
      config: { mode: "replace", mappings: [] },
    },
  ],
  edges: [
    {
      id: "edge_1",
      source: "trigger_1",
      sourceHandle: "output",
      target: "check_1",
      targetHandle: "input",
    },
    {
      id: "edge_2",
      source: "check_1",
      sourceHandle: "true",
      target: "transform_1",
      targetHandle: "input",
    },
  ],
};

const cyclicGraph = {
  schemaVersion: "1.0",
  nodes: [
    { id: "trigger_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
    { id: "step_a", type: "transform", version: 1, position: { x: 100, y: 0 }, config: {} },
    { id: "step_b", type: "delay", version: 1, position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [
    { id: "e_0", source: "trigger_1", sourceHandle: "output", target: "step_a", targetHandle: "input" },
    { id: "e_1", source: "step_a", sourceHandle: "output", target: "step_b", targetHandle: "input" },
    { id: "e_2", source: "step_b", sourceHandle: "output", target: "step_a", targetHandle: "input" },
  ],
};

function extractRefreshCookie(setCookieHeader: string[] | string | undefined): string | undefined {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const cookie of cookies) {
    const match = cookie.match(/ff_refresh_token=([^;]+)/);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

describe("Phase 2 Auth, Workspace Isolation, Workflow CRUD & Versions (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let workflowsService: WorkflowsService;

  const testRunId = randomUUID().slice(0, 8);
  const emailA = `owner-a-${testRunId}@flowforge.test`;
  const emailB = `owner-b-${testRunId}@flowforge.test`;
  const emailViewer = `viewer-${testRunId}@flowforge.test`;
  const password = "StrongTestPassword!123";

  let tokenA = "";
  let userAId = "";
  let workspaceAId = "";
  let tokenB = "";
  let workspaceBId = "";
  let tokenViewer = "";
  let viewerUserId = "";
  let createdWorkflowId = "";
  let version1Id = "";
  let refreshCookieA = "";

  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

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
    workflowsService = app.get(WorkflowsService);
  });

  afterAll(async () => {
    // Clean up test rows in FK-safe order (versions -> workflows -> memberships -> workspaces -> users).
    if (createdWorkspaceIds.length > 0) {
      await prisma.workflow.updateMany({
        where: { workspaceId: { in: createdWorkspaceIds } },
        data: { activeVersionId: null },
      });
      await prisma.workflowVersion.deleteMany({
        where: { workflow: { workspaceId: { in: createdWorkspaceIds } } },
      });
      await prisma.workflow.deleteMany({
        where: { workspaceId: { in: createdWorkspaceIds } },
      });
      await prisma.workspaceMember.deleteMany({
        where: { workspaceId: { in: createdWorkspaceIds } },
      });
      await prisma.workspace.deleteMany({
        where: { id: { in: createdWorkspaceIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await app.close();
  });

  it("rejects unauthenticated requests to workflow endpoints with 401", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/workflows");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
    expect(res.body.error.correlationId).toBeDefined();
  });

  it("registers users with Argon2id hashes, personal workspaces, and no secret leaks", async () => {
    const resA = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailA, password, displayName: "Alice" });
    expect(resA.status).toBe(201);
    expect(resA.body.user.email).toBe(emailA);
    expect(resA.body.user.passwordHash).toBeUndefined();
    expect(resA.body.refreshToken).toBeUndefined();
    expect(resA.body.workspaces).toHaveLength(1);
    expect(resA.body.workspaces[0].role).toBe("OWNER");

    tokenA = resA.body.accessToken;
    userAId = resA.body.user.id;
    workspaceAId = resA.body.workspaces[0].id;
    refreshCookieA = extractRefreshCookie(resA.headers["set-cookie"]) ?? "";
    expect(refreshCookieA.length).toBeGreaterThan(20);
    createdUserIds.push(userAId);
    createdWorkspaceIds.push(workspaceAId);

    // Verify stored password hash is Argon2id and refresh session stores SHA-256 hash only.
    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: userAId } });
    expect(dbUser.passwordHash).toMatch(/^\$argon2id\$/);
    const dbSession = await prisma.refreshSession.findFirstOrThrow({ where: { userId: userAId } });
    expect(dbSession.tokenHash).not.toBe(refreshCookieA);
    expect(dbSession.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    // Duplicate email rejected with 409.
    const dup = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailA, password, displayName: "Alice Again" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_EMAIL");

    // Register User B.
    const resB = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailB, password, displayName: "Bob" });
    expect(resB.status).toBe(201);
    tokenB = resB.body.accessToken;
    workspaceBId = resB.body.workspaces[0].id;
    createdUserIds.push(resB.body.user.id);
    createdWorkspaceIds.push(workspaceBId);

    // Register Viewer and add as VIEWER to Workspace A.
    const resViewer = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: emailViewer, password, displayName: "Vera" });
    expect(resViewer.status).toBe(201);
    tokenViewer = resViewer.body.accessToken;
    viewerUserId = resViewer.body.user.id;
    createdUserIds.push(viewerUserId);
    createdWorkspaceIds.push(resViewer.body.workspaces[0].id);

    await prisma.workspaceMember.create({
      data: { workspaceId: workspaceAId, userId: viewerUserId, role: "VIEWER" },
    });
  });

  it("rotates refresh tokens and revokes family on token reuse attack", async () => {
    const loginRes = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: emailA, password });
    expect(loginRes.status).toBe(200);
    const setCookies = Array.isArray(loginRes.headers["set-cookie"])
      ? loginRes.headers["set-cookie"]
      : [];
    const accessCookieHeader = setCookies.find((c: string) => c.startsWith("ff_access_token=")) ?? "";
    const refreshCookieHeader =
      setCookies.find((c: string) => c.startsWith("ff_refresh_token=")) ?? "";
    expect(accessCookieHeader).toContain("HttpOnly");
    expect(accessCookieHeader).toContain("SameSite=Lax");
    expect(accessCookieHeader).toContain("Path=/");
    expect(refreshCookieHeader).toContain("HttpOnly");
    expect(refreshCookieHeader).toContain("SameSite=Lax");
    expect(refreshCookieHeader).toContain("Path=/api/v1/auth");
    expect(refreshCookieHeader).toContain("Expires=");

    const initialRefresh = extractRefreshCookie(loginRes.headers["set-cookie"])!;
    expect(initialRefresh).toBeTruthy();

    // Cookie-authenticated POST without Origin/Referer must be blocked by CSRF guard.
    const csrfBlocked = await request(app.getHttpServer())
      .post("/api/v1/auth/refresh")
      .set("Cookie", `ff_refresh_token=${initialRefresh}`)
      .send({});
    expect(csrfBlocked.status).toBe(403);
    expect(csrfBlocked.body.error.code).toBe("CSRF_ORIGIN_REJECTED");

    // Concurrent rotation race: strictly one succeeds (200), one fails (401 TOKEN_REUSED).
    const [race1, race2] = await Promise.all([
      request(app.getHttpServer())
        .post("/api/v1/auth/refresh")
        .set("Origin", "http://localhost:5173")
        .set("Cookie", `ff_refresh_token=${initialRefresh}`)
        .send({}),
      request(app.getHttpServer())
        .post("/api/v1/auth/refresh")
        .set("Origin", "http://localhost:5173")
        .set("Cookie", `ff_refresh_token=${initialRefresh}`)
        .send({}),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 401]);
    const winner = race1.status === 200 ? race1 : race2;
    const loser = race1.status === 401 ? race1 : race2;
    expect(loser.body.error.code).toBe("TOKEN_REUSED");
    const rotatedRefresh = extractRefreshCookie(winner.headers["set-cookie"])!;
    expect(rotatedRefresh).not.toBe(initialRefresh);

    // Sequential reuse of the old refresh token MUST fail and revoke the family.
    const reuseRes = await request(app.getHttpServer())
      .post("/api/v1/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", `ff_refresh_token=${initialRefresh}`)
      .send({});
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("TOKEN_REUSED");

    // Even the rotated token from that compromised family is now rejected.
    const afterReuse = await request(app.getHttpServer())
      .post("/api/v1/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", `ff_refresh_token=${rotatedRefresh}`)
      .send({});
    expect(afterReuse.status).toBe(401);
  });

  it("validates graphs via POST /workflows/validate without persisting", async () => {
    const beforeCount = await prisma.workflow.count({ where: { workspaceId: workspaceAId } });

    const validRes = await request(app.getHttpServer())
      .post("/api/v1/workflows/validate")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ graph: validExecutableGraph, mode: "execute" });
    expect(validRes.status).toBe(200);
    expect(validRes.body.valid).toBe(true);
    expect(validRes.body.errors).toHaveLength(0);

    const cycleRes = await request(app.getHttpServer())
      .post("/api/v1/workflows/validate")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ graph: cyclicGraph, mode: "draft" });
    expect(cycleRes.status).toBe(200);
    expect(cycleRes.body.valid).toBe(false);
    expect(cycleRes.body.errors.some((e: { code: string }) => e.code === "GRAPH_CYCLE_DETECTED")).toBe(true);

    const afterCount = await prisma.workflow.count({ where: { workspaceId: workspaceAId } });
    expect(afterCount).toBe(beforeCount);
  });

  it("rejects invalid graphs and mass-assigned protected fields on create", async () => {
    const cyclicCreate = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Bad Cycle", draftGraph: cyclicGraph });
    expect(cyclicCreate.status).toBe(400);
    expect(cyclicCreate.body.error.code).toBe("WORKFLOW_VALIDATION_FAILED");

    const massAssign = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Sneaky", workspaceId: workspaceBId, draftRevision: 99 });
    expect(massAssign.status).toBe(400);
    expect(massAssign.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("creates, retrieves, lists (paginated, search, status), and updates with optimistic concurrency", async () => {
    const create1 = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        name: "Order Review Flow",
        description: "Initial flow",
        draftGraph: validExecutableGraph,
      });
    expect(create1.status).toBe(201);
    expect(create1.body.status).toBe("DRAFT");
    expect(create1.body.draftRevision).toBe(1);
    expect(create1.body.latestVersionNumber).toBe(0);
    createdWorkflowId = create1.body.id;

    // Additional workflows for pagination/search/status tests.
    await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Alpha Billing Flow" });
    const pausedWf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Order Archive Flow" });
    await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${pausedWf.body.id}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ status: "PAUSED", expectedRevision: 1 });

    // Retrieve single workflow includes draftGraph.
    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.draftGraph.nodes).toHaveLength(3);

    // List omits draftGraph and supports cursor pagination.
    const page1 = await request(app.getHttpServer())
      .get("/api/v1/workflows?limit=2")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.items[0].draftGraph).toBeUndefined();
    expect(page1.body.pageInfo.hasMore).toBe(true);
    expect(page1.body.pageInfo.nextCursor).toBeTruthy();

    const page2 = await request(app.getHttpServer())
      .get(`/api/v1/workflows?limit=2&cursor=${encodeURIComponent(page1.body.pageInfo.nextCursor)}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.pageInfo.hasMore).toBe(false);

    // Search filter & status filter.
    const searchRes = await request(app.getHttpServer())
      .get("/api/v1/workflows?search=order&status=PAUSED")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.items).toHaveLength(1);
    expect(searchRes.body.items[0].name).toBe("Order Archive Flow");

    // Valid update increments revision.
    const updateOk = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Order Review Flow v2", expectedRevision: 1 });
    expect(updateOk.status).toBe(200);
    expect(updateOk.body.draftRevision).toBe(2);

    // Stale revision rejected with 409 conflict.
    const staleUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Stale Overwrite", expectedRevision: 1 });
    expect(staleUpdate.status).toBe(409);
    expect(staleUpdate.body.error.code).toBe("DRAFT_REVISION_CONFLICT");
    expect(staleUpdate.body.error.details.currentRevision).toBe(2);

    // Invalid graph update does NOT increment revision.
    const badUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ draftGraph: cyclicGraph, expectedRevision: 2 });
    expect(badUpdate.status).toBe(400);
    const checkRev = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(checkRev.body.draftRevision).toBe(2);
  });

  it("creates immutable, monotonically numbered version snapshots safely under concurrency", async () => {
    // Concurrent snapshots must allocate distinct sequential version numbers (1 and 2).
    const [snapA, snapB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/workflows/${createdWorkflowId}/versions`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ label: "Snapshot A" }),
      request(app.getHttpServer())
        .post(`/api/v1/workflows/${createdWorkflowId}/versions`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ label: "Snapshot B" }),
    ]);

    expect(snapA.status).toBe(201);
    expect(snapB.status).toBe(201);
    const versionNums = [snapA.body.versionNumber, snapB.body.versionNumber].sort((a, b) => a - b);
    expect(versionNums).toEqual([1, 2]);
    expect(snapA.body.graphHash).toMatch(/^[0-9a-f]{64}$/);
    expect(snapA.body.graphHash).toBe(snapB.body.graphHash);
    version1Id = snapA.body.versionNumber === 1 ? snapA.body.id : snapB.body.id;

    // Modify draft after snapshot — snapshot v1 must remain unchanged.
    const modifiedGraph = {
      ...validExecutableGraph,
      nodes: [
        ...validExecutableGraph.nodes,
        { id: "extra_delay", type: "delay", version: 1, position: { x: 850, y: 150 }, config: {} },
      ],
    };
    const editRes = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Order Review Flow v3", draftGraph: modifiedGraph, expectedRevision: 2 });
    expect(editRes.status).toBe(200);

    const fetchedV1 = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}/versions/${version1Id}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(fetchedV1.status).toBe(200);
    expect(fetchedV1.body.snapshotName).toBe("Order Review Flow v2");
    expect(fetchedV1.body.graphJson.nodes).toHaveLength(3);

    // Phase 4 helper: auto-snapshot for execution creates AUTO_SNAPSHOT_ON_EXECUTE version 3.
    const autoSnap = await workflowsService.createAutoSnapshotForExecution(
      workspaceAId,
      createdWorkflowId,
      userAId,
    );
    expect(autoSnap.versionNumber).toBe(3);
    expect(autoSnap.source).toBe("AUTO_SNAPSHOT_ON_EXECUTE");
    expect(autoSnap.createdById).toBe(userAId);

    // Version listing returns newest first.
    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}/versions`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.map((v: { versionNumber: number }) => v.versionNumber)).toEqual([
      3, 2, 1,
    ]);
  });

  it("enforces workspace isolation (IDOR prevention) and role-based permissions", async () => {
    // User B cannot read, update, snapshot, or delete User A's workflow.
    const bGet = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(bGet.status).toBe(404);

    const bPatch = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ name: "Hijacked", expectedRevision: 3 });
    expect(bPatch.status).toBe(404);

    // User B supplying Workspace A header receives 403.
    const bHeader = await request(app.getHttpServer())
      .get("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenB}`)
      .set("X-Workspace-Id", workspaceAId);
    expect(bHeader.status).toBe(403);
    expect(bHeader.body.error.code).toBe("WORKSPACE_ACCESS_DENIED");

    // Viewer can read Workspace A workflow, cannot mutate or delete it.
    const viewerGet = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenViewer}`)
      .set("X-Workspace-Id", workspaceAId);
    expect(viewerGet.status).toBe(200);

    const viewerDelete = await request(app.getHttpServer())
      .delete(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenViewer}`)
      .set("X-Workspace-Id", workspaceAId);
    expect(viewerDelete.status).toBe(403);
    expect(viewerDelete.body.error.code).toBe("FORBIDDEN");
  });

  it("enforces same-workflow activeVersionId constraint and blocks version mutations via API", async () => {
    const otherWf = await request(app.getHttpServer())
      .post("/api/v1/workflows")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Other Workflow" });
    expect(otherWf.status).toBe(201);

    // PostgreSQL composite FK MUST reject pointing otherWf.activeVersionId at createdWorkflowId's version.
    await expect(
      prisma.workflow.update({
        where: { id: otherWf.body.id },
        data: { activeVersionId: version1Id },
      }),
    ).rejects.toThrow();

    // Pointing createdWorkflowId.activeVersionId at its OWN version MUST succeed.
    const ownActive = await prisma.workflow.update({
      where: { id: createdWorkflowId },
      data: { activeVersionId: version1Id },
      select: { activeVersionId: true },
    });
    expect(ownActive.activeVersionId).toBe(version1Id);

    // No PATCH/DELETE routes exist for immutable versions.
    const patchVer = await request(app.getHttpServer())
      .patch(`/api/v1/workflows/${createdWorkflowId}/versions/${version1Id}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ label: "mutated" });
    expect(patchVer.status).toBe(404);

    const deleteVer = await request(app.getHttpServer())
      .delete(`/api/v1/workflows/${createdWorkflowId}/versions/${version1Id}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(deleteVer.status).toBe(404);

    // Clear activeVersionId again so afterAll cleanup can delete cleanly.
    await prisma.workflow.update({
      where: { id: createdWorkflowId },
      data: { activeVersionId: null },
    });
  });

  it("soft-deletes workflows while preserving immutable WorkflowVersion history", async () => {
    const delRes = await request(app.getHttpServer())
      .delete(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(delRes.status).toBe(204);

    // Deleted workflow is hidden from GET/PATCH/DELETE.
    const getAfter = await request(app.getHttpServer())
      .get(`/api/v1/workflows/${createdWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(getAfter.status).toBe(404);

    // Historical immutable versions remain intact in PostgreSQL.
    const preservedVersions = await prisma.workflowVersion.findMany({
      where: { workflowId: createdWorkflowId },
    });
    expect(preservedVersions).toHaveLength(3);
  });

  it("supports GET /auth/me and logout revocation", async () => {
    const meRes = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe(emailA);
    expect(meRes.body.user.passwordHash).toBeUndefined();

    const logoutRes = await request(app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", `ff_refresh_token=${refreshCookieA}`);
    expect(logoutRes.status).toBe(204);

    const afterLogout = await request(app.getHttpServer())
      .post("/api/v1/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", `ff_refresh_token=${refreshCookieA}`)
      .send({});
    expect(afterLogout.status).toBe(401);
  });
});
