import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { API_VERSION_PREFIX } from "@flowforge/shared";
import { AppModule } from "../app.module";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";

describe("Authentication rate limiting (integration)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let env: ApiEnv;
  let original: ApiEnv;
  const createdEmails: string[] = [];
  const password = "StrongTestPassword!123";

  // A fresh address per case keeps counters in the shared Redis independent.
  const randomIp = () => {
    const [a, b, c] = Buffer.from(randomUUID().replace(/-/g, ""), "hex");
    return `10.${a}.${b}.${c}`;
  };
  const newEmail = () => {
    const email = `rl-${randomUUID().slice(0, 12)}@flowforge.test`;
    createdEmails.push(email);
    return email;
  };
  const post = (path: string, ip: string, body: object = {}) =>
    request(app.getHttpServer()).post(`/api/v1/auth/${path}`).set("X-Real-IP", ip).send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.use(cookieParser());
    app.setGlobalPrefix(API_VERSION_PREFIX.replace(/^\//, ""));
    await app.init();
    prisma = app.get(PrismaService);
    env = app.get(API_ENV_TOKEN);
    original = { ...env };
  });

  beforeEach(() => {
    Object.assign(env, {
      AUTH_TRUST_X_REAL_IP: true,
      AUTH_RATE_LIMIT_LOGIN_MAX: 3,
      AUTH_RATE_LIMIT_LOGIN_IP_MAX: 5,
      AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: 6,
      AUTH_RATE_LIMIT_REGISTER_MAX: 2,
      AUTH_RATE_LIMIT_REGISTER_IP_MAX: 3,
      AUTH_RATE_LIMIT_REFRESH_IP_MAX: 2,
    });
  });

  afterAll(async () => {
    Object.assign(env, original);
    const users = await prisma.user.findMany({
      where: { email: { in: createdEmails } },
      select: { id: true, workspaceMembers: { select: { workspaceId: true } } },
    });
    const workspaceIds = users.flatMap((user) => user.workspaceMembers.map((m) => m.workspaceId));
    await prisma.workspaceMember.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.refreshSession.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await app.close();
  });

  it("lets a normal register, login and refresh through", async () => {
    const ip = randomIp();
    const email = newEmail();
    await post("register", ip, { email, password, displayName: "Rate Test" }).expect(201);
    const login = await post("login", ip, { email, password }).expect(200);
    expect(login.body.user.email).toBe(email);
    const cookies = login.headers["set-cookie"] as unknown as string[];
    expect(cookies.join(";")).toMatch(/ff_refresh_token=.*HttpOnly/);
    await post("refresh", ip)
      .set("Cookie", cookies)
      .set("Origin", "http://localhost:5173")
      .expect(200);
  });

  it("limits repeated logins for one address and account, with a consistent 429", async () => {
    const ip = randomIp();
    const email = newEmail();
    await post("register", ip, { email, password, displayName: "Rate Test" }).expect(201);
    for (let i = 0; i < 3; i++) {
      await post("login", ip, { email, password: "wrong-password" }).expect(401);
    }
    // Case and whitespace variants share the bucket, even with the right password.
    const blocked = await post("login", ip, { email: ` ${email.toUpperCase()} `, password });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.headers["set-cookie"]).toBeUndefined();
    // The account is not locked for the same person on another address.
    await post("login", randomIp(), { email, password }).expect(200);
  });

  it("limits one address spraying many accounts", async () => {
    const ip = randomIp();
    for (let i = 0; i < 5; i++) {
      await post("login", ip, { email: newEmail(), password }).expect(401);
    }
    await post("login", ip, { email: newEmail(), password }).expect(429);
  });

  it("limits guesses against one account spread across addresses", async () => {
    const email = newEmail();
    for (let i = 0; i < 6; i++) {
      await post("login", randomIp(), { email, password }).expect(401);
    }
    await post("login", randomIp(), { email, password }).expect(429);
  });

  it("does not let one blocked address use up the account allowance", async () => {
    const email = newEmail();
    await post("register", randomIp(), { email, password, displayName: "Rate Test" }).expect(201);
    const attacker = randomIp();
    for (let i = 0; i < 12; i++) await post("login", attacker, { email, password: "wrong" });
    await post("login", randomIp(), { email, password }).expect(200);
  });

  it("limits registration per address", async () => {
    const ip = randomIp();
    for (let i = 0; i < 3; i++) {
      await post("register", ip, { email: newEmail(), password, displayName: "R" }).expect(201);
    }
    await post("register", ip, { email: newEmail(), password, displayName: "R" }).expect(429);
  });

  it("limits refresh attempts that carry a token, but not anonymous ones", async () => {
    const ip = randomIp();
    for (let i = 0; i < 4; i++) await post("refresh", ip).expect(401);
    await post("refresh", ip, { refreshToken: "not-a-real-token" }).expect(401);
    await post("refresh", ip, { refreshToken: "not-a-real-token" }).expect(401);
    await post("refresh", ip, { refreshToken: "not-a-real-token" }).expect(429);
  });

  it("ignores X-Real-IP unless the proxy is trusted", async () => {
    env.AUTH_TRUST_X_REAL_IP = false;
    // The socket address is shared by the whole suite, so give it a unique window key.
    const prefix = env.WORKER_QUEUE_PREFIX;
    env.WORKER_QUEUE_PREFIX = `rl-test-${randomUUID()}`;
    try {
      for (let i = 0; i < 5; i++) {
        await post("login", randomIp(), { email: newEmail(), password }).expect(401);
      }
      await post("login", randomIp(), { email: newEmail(), password }).expect(429);
    } finally {
      env.WORKER_QUEUE_PREFIX = prefix;
    }
  });

  it("keeps limiting when Redis is unavailable", async () => {
    const redis = app.get(RedisService);
    const working = redis.consumeRateLimit;
    redis.consumeRateLimit = () => Promise.reject(new Error("redis down"));
    try {
      const ip = randomIp();
      const email = newEmail();
      for (let i = 0; i < 3; i++) await post("login", ip, { email, password }).expect(401);
      await post("login", ip, { email, password }).expect(429);
    } finally {
      redis.consumeRateLimit = working;
    }
  });
});
