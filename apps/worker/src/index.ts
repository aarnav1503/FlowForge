import { Worker } from "bullmq";
import Redis from "ioredis";
import { QUEUE_NAMES } from "@flowforge/shared";
import { getWorkerEnv } from "./env.js";
import { createWorkerHealthServer } from "./health.js";

/**
 * FlowForge Worker — Phase 1 shell.
 * Verifies environment, Redis connectivity, BullMQ worker initialization,
 * lightweight health HTTP endpoint, and graceful shutdown.
 * Actual node execution logic is intentionally deferred to Phase 4.
 */
async function start(): Promise<void> {
  const env = getWorkerEnv();

  const redisOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    connectTimeout: 3000,
  };

  const connection = env.REDIS_URL
    ? new Redis(env.REDIS_URL, redisOptions)
    : new Redis({
        ...redisOptions,
        host: env.REDIS_HOST,
        port: env.REDIS_PORT,
        password: env.REDIS_PASSWORD || undefined,
      });

  connection.on("error", (err) => {
    console.warn(`[worker:${env.WORKER_ID}] Redis connection error: ${err.message}`);
  });

  let queueWorker: Worker | undefined;
  let workerInitialized = false;

  const initBullMQ = async (): Promise<boolean> => {
    try {
      if (connection.status === "wait") {
        await connection.connect();
      }
      if (connection.status !== "ready") {
        return false;
      }
      const pong = await Promise.race([
        connection.ping(),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Redis ping timeout")), 2000),
        ),
      ]);
      if (pong !== "PONG") return false;

      if (!workerInitialized) {
        queueWorker = new Worker(
          QUEUE_NAMES.workflowExecution,
          async (job) => {
            throw new Error(
              `Execution engine not implemented in Phase 1 (received job ${job.id ?? "unknown"})`,
            );
          },
          {
            connection,
            prefix: env.WORKER_QUEUE_PREFIX,
            concurrency: env.WORKER_CONCURRENCY,
          },
        );
        queueWorker.on("error", (err) => {
          console.warn(`[worker:${env.WORKER_ID}] BullMQ error: ${err.message}`);
        });
        workerInitialized = true;
        console.log(
          `[worker:${env.WORKER_ID}] BullMQ worker registered on queue "${QUEUE_NAMES.workflowExecution}" (concurrency=${env.WORKER_CONCURRENCY})`,
        );
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      console.warn(`[worker:${env.WORKER_ID}] Redis not ready: ${msg}`);
      return false;
    }
  };

  const healthServer = createWorkerHealthServer({
    workerId: env.WORKER_ID,
    queueName: QUEUE_NAMES.workflowExecution,
    checkRedis: initBullMQ,
  });

  await new Promise<void>((resolve) => {
    healthServer.listen(env.WORKER_HEALTH_PORT, "0.0.0.0", resolve);
  });

  console.log(
    `[worker:${env.WORKER_ID}] Health server listening on http://0.0.0.0:${env.WORKER_HEALTH_PORT}/health/live`,
  );

  // Attempt initial Redis connection (non-fatal if Redis starts shortly after worker).
  await initBullMQ();

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker:${env.WORKER_ID}] Received ${signal}, shutting down gracefully...`);
    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    if (queueWorker) {
      await queueWorker.close();
    }
    if (connection.status !== "end") {
      try {
        await connection.quit();
      } catch {
        connection.disconnect();
      }
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void start();
