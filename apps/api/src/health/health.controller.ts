import { Controller, Get, Inject, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { APP_NAME } from "@flowforge/shared";
import { AuthGuard } from "../auth/auth.guard";
import { PrismaService } from "../prisma/prisma.service";
import { WorkerHealthService } from "../realtime/worker-health.service";
import { RedisService } from "../redis/redis.service";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(WorkerHealthService) private readonly workerHealth: WorkerHealthService,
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
    const [database, redis, workers] = await Promise.all([
      this.prisma.checkHealth(),
      this.redis.checkHealth(),
      this.workerHealth.getPublicSummary(),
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
        workers,
      },
    };
  }

  @Get("workers")
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "List worker heartbeat health snapshots (authenticated)" })
  async getWorkers() {
    const items = await this.workerHealth.listWorkers();
    return {
      items,
      summary: {
        total: items.length,
        healthy: items.filter((w) => w.status === "HEALTHY").length,
        shuttingDown: items.filter((w) => w.status === "SHUTTING_DOWN").length,
        stale: items.filter((w) => w.status === "STALE").length,
      },
    };
  }
}
