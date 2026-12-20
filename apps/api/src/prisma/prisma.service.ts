import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkHealth(): Promise<{ status: "up" | "down"; error?: string }> {
    try {
      await this.$queryRaw`SELECT 1`;
      return { status: "up" };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database connection failed";
      this.logger.warn(`Database readiness check failed: ${message}`);
      return { status: "down", error: "Database unreachable" };
    }
  }
}
