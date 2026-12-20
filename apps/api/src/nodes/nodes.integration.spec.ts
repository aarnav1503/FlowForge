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

describe("Phase 3 Node Discovery & Validation API (Integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const email = `nodes-test-${randomUUID().slice(0, 8)}@flowforge.test`;
  const password = "StrongTestPassword!123";
  let token = "";
  let userId = "";
  let workspaceId = "";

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

    const reg = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email, password, displayName: "Node Tester" });
    token = reg.body.accessToken;
    userId = reg.body.user.id;
    workspaceId = reg.body.workspaces[0].id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await app.close();
  });

  it("enforces authentication on node discovery and validation endpoints", async () => {
    expect((await request(app.getHttpServer()).get("/api/v1/nodes")).status).toBe(401);
    expect((await request(app.getHttpServer()).get("/api/v1/nodes/http_request")).status).toBe(401);
    expect((await request(app.getHttpServer()).get("/api/v1/nodes/http_request/1")).status).toBe(401);
    expect(
      (
        await request(app.getHttpServer())
          .post("/api/v1/nodes/validate")
          .send({ type: "delay", version: 1, config: {} })
      ).status,
    ).toBe(401);
  });

  it("lists all 7 core nodes deterministically with zero runtime leakage", async () => {
    const res = await request(app.getHttpServer())
      .get("/api/v1/nodes")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(7);
    expect(res.body.items.map((n: { type: string }) => n.type)).toEqual([
      "manual_trigger",
      "webhook_trigger",
      "http_request",
      "condition",
      "transform",
      "delay",
      "merge",
    ]);

    for (const item of res.body.items) {
      expect(item.execute).toBeUndefined();
      expect(item.simulate).toBeUndefined();
      expect(item.configSchema).toBeUndefined();
      expect(item.configJsonSchema).toBeDefined();
      expect(item.compatibility.minSchemaVersion).toBe("1.0");
    }
  });

  it("supports category filtering and rejects invalid category", async () => {
    const triggers = await request(app.getHttpServer())
      .get("/api/v1/nodes?category=trigger")
      .set("Authorization", `Bearer ${token}`);
    expect(triggers.status).toBe(200);
    expect(triggers.body.items.map((n: { type: string }) => n.type)).toEqual([
      "manual_trigger",
      "webhook_trigger",
    ]);

    const badCat = await request(app.getHttpServer())
      .get("/api/v1/nodes?category=arbitrary_code")
      .set("Authorization", `Bearer ${token}`);
    expect(badCat.status).toBe(400);
  });

  it("returns versions for a node type and exact manifest for type+version", async () => {
    const byType = await request(app.getHttpServer())
      .get("/api/v1/nodes/merge")
      .set("Authorization", `Bearer ${token}`);
    expect(byType.status).toBe(200);
    expect(byType.body.type).toBe("merge");
    expect(byType.body.versions).toEqual([1]);
    expect(byType.body.latestVersion).toBe(1);
    expect(byType.body.manifests[0].inputs.map((p: { id: string }) => p.id)).toEqual([
      "input_a",
      "input_b",
    ]);
    expect(byType.body.manifests[0].defaultConfig.joinPolicy).toBe("ANY_ACTIVE");

    const exact = await request(app.getHttpServer())
      .get("/api/v1/nodes/condition/1")
      .set("Authorization", `Bearer ${token}`);
    expect(exact.status).toBe(200);
    expect(exact.body.outputs.map((p: { id: string }) => p.id)).toEqual(["true", "false"]);

    const unknownType = await request(app.getHttpServer())
      .get("/api/v1/nodes/shell_exec")
      .set("Authorization", `Bearer ${token}`);
    expect(unknownType.status).toBe(404);
    expect(unknownType.body.error.code).toBe("NODE_TYPE_NOT_FOUND");

    const unsupportedVersion = await request(app.getHttpServer())
      .get("/api/v1/nodes/delay/99")
      .set("Authorization", `Bearer ${token}`);
    expect(unsupportedVersion.status).toBe(404);
    expect(unsupportedVersion.body.error.code).toBe("NODE_VERSION_UNSUPPORTED");

    const badVersion = await request(app.getHttpServer())
      .get("/api/v1/nodes/delay/abc")
      .set("Authorization", `Bearer ${token}`);
    expect(badVersion.status).toBe(400);
  });

  it("validates node configs, applies defaults, blocks prototype keys, and validates connections", async () => {
    const valid = await request(app.getHttpServer())
      .post("/api/v1/nodes/validate")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "delay",
        version: 1,
        config: {},
        connection: {
          sourceType: "manual_trigger",
          sourceVersion: 1,
          sourceHandle: "output",
          targetType: "delay",
          targetVersion: 1,
          targetHandle: "input",
        },
      });
    expect(valid.status).toBe(200);
    expect(valid.body.valid).toBe(true);
    expect(valid.body.connectionValid).toBe(true);
    expect(valid.body.normalizedConfig).toEqual({ duration: 5, unit: "seconds" });

    const invalidProto = await request(app.getHttpServer())
      .post("/api/v1/nodes/validate")
      .set("Authorization", `Bearer ${token}`)
      .send('{"type":"transform","version":1,"config":{"__proto__":{"isAdmin":true}}}')
      .set("Content-Type", "application/json");
    expect(invalidProto.status).toBe(200);
    expect(invalidProto.body.valid).toBe(false);
    expect(
      invalidProto.body.errors.some((e: { code: string }) => e.code === "FORBIDDEN_CONFIG_KEY"),
    ).toBe(true);

    const invalidPort = await request(app.getHttpServer())
      .post("/api/v1/nodes/validate")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "merge",
        version: 1,
        config: {},
        connection: {
          sourceType: "condition",
          sourceVersion: 1,
          sourceHandle: "unknown_branch",
          targetType: "merge",
          targetVersion: 1,
          targetHandle: "input_a",
        },
      });
    expect(invalidPort.status).toBe(200);
    expect(invalidPort.body.valid).toBe(false);
    expect(invalidPort.body.connectionValid).toBe(false);
    expect(invalidPort.body.errors.some((e: { code: string }) => e.code === "EDGE_INVALID_PORT")).toBe(
      true,
    );
  });
});
