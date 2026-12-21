import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HealthController } from "./health.controller";
import { AuthGuard } from "../auth/auth.guard";
import { PrismaService } from "../prisma/prisma.service";
import { WorkerHealthService } from "../realtime/worker-health.service";
import { RedisService } from "../redis/redis.service";

describe("HealthController", () => {
  let app: INestApplication;
  const prismaMock = {
    checkHealth: vi.fn<() => Promise<{ status: "up" | "down"; error?: string }>>(),
  };
  const redisMock = {
    checkHealth: vi.fn<() => Promise<{ status: "up" | "down"; error?: string }>>(),
  };
  const workerHealthMock = {
    getPublicSummary: vi.fn(async () => ({ status: "up" as const, activeCount: 1 })),
    listWorkers: vi.fn(async () => []),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisMock },
        { provide: WorkerHealthService, useValue: workerHealthMock },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/v1/health/live returns 200 ok", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/health/live");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("flowforge-api");
  });

  it("GET /api/v1/health/ready returns 200 when database and redis are up", async () => {
    prismaMock.checkHealth.mockResolvedValueOnce({ status: "up" });
    redisMock.checkHealth.mockResolvedValueOnce({ status: "up" });

    const res = await request(app.getHttpServer()).get("/api/v1/health/ready");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ready");
    expect(res.body.checks.database.status).toBe("up");
    expect(res.body.checks.redis.status).toBe("up");
  });

  it("GET /api/v1/health/ready returns 503 when a dependency is down", async () => {
    prismaMock.checkHealth.mockResolvedValueOnce({ status: "up" });
    redisMock.checkHealth.mockResolvedValueOnce({ status: "down", error: "Redis unreachable" });

    const res = await request(app.getHttpServer()).get("/api/v1/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("not_ready");
    expect(res.body.checks.redis.status).toBe("down");
  });
});
