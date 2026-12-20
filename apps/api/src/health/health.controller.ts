import { Controller, Get, Inject, Res } from "@nestjs/common";
import { Response } from "express";
import { APP_NAME } from "@flowforge/shared";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  @Get("live")
  getLive() {
    return {
      status: "ok",
      service: `${APP_NAME.toLowerCase()}-api`,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  @Get("ready")
  async getReady(@Res({ passthrough: true }) res: Response) {
    const [database, redis] = await Promise.all([
      this.prisma.checkHealth(),
      this.redis.checkHealth(),
    ]);

    const ready = database.status === "up" && redis.status === "up";
    res.status(ready ? 200 : 503);

    return {
      status: ready ? "ready" : "not_ready",
      service: `${APP_NAME.toLowerCase()}-api`,
      timestamp: new Date().toISOString(),
      checks: {
        database,
        redis,
      },
    };
  }
}
