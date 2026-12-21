import { PrismaClient } from "@prisma/client";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import {
  executionCancelFlagKey,
  QUEUE_NAMES,
  type ExecutionJobPayload,
  type ExecutionResumeJobPayload,
} from "@flowforge/shared";
import { getWorkerEnv } from "./env.js";
import { ExecutionEventPublisher } from "./event-publisher.js";
import { DagExecutionEngine } from "./execution-engine.js";
import { createWorkerHealthServer } from "./health.js";
import { WorkerHeartbeatReporter } from "./heartbeat.js";
import { ScheduledTriggerDispatcher } from "./scheduler.js";

/**
 * FlowForge Worker — Phase 4 BullMQ DAG execution runtime.
 * Processes `workflow-execution` and delayed `workflow-resume` jobs.
 */
async function start(): Promise<void> {
  const env = getWorkerEnv();
  const prisma = env.DATABASE_URL ? new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } }) : new PrismaClient();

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

  const executionQueue = new Queue<ExecutionJobPayload>(QUEUE_NAMES.workflowExecution, {
    connection,
    prefix: env.WORKER_QUEUE_PREFIX,
  });

  const resumeQueue = new Queue<ExecutionResumeJobPayload>(QUEUE_NAMES.workflowResume, {
    connection,
    prefix: env.WORKER_QUEUE_PREFIX,
  });

  let activeJobs = 0;

  const eventPublisher = new ExecutionEventPublisher({
    prisma,
    publishToBus: async (channel, message) => {
      if (connection.status === "wait") {
        await connection.connect();
      }
      await connection.publish(channel, message);
    },
  });

  const scheduler = new ScheduledTriggerDispatcher({
    prisma,
    batchSize: env.SCHEDULER_BATCH_SIZE,
    eventPublisher,
    enqueueExecution: async (payload, jobId) => {
      const job = await executionQueue.add("execute", payload, {
        jobId,
        attempts: 2,
        backoff: { type: "exponential", delay: 500 },
        removeOnComplete: 200,
        removeOnFail: 500,
      });
      return job.id;
    },
  });

  const heartbeat = new WorkerHeartbeatReporter({
    client: connection,
    workerId: env.WORKER_ID,
    concurrency: env.WORKER_CONCURRENCY,
    queues: [QUEUE_NAMES.workflowExecution, QUEUE_NAMES.workflowResume],
    ttlSeconds: env.WORKER_HEARTBEAT_TTL_SECONDS,
    getActiveJobs: () => activeJobs,
  });

  const engine = new DagExecutionEngine({
    prisma,
    workerId: env.WORKER_ID,
    maxNodeConcurrency: env.WORKER_MAX_NODE_CONCURRENCY,
    eventPublisher,
    isCancelFlagSet: async (executionId) => {
      if (connection.status !== "ready") return false;
      const val = await connection.get(executionCancelFlagKey(executionId));
      return val === "1";
    },
    scheduleResume: async (payload, delayMs) => {
      const job = await resumeQueue.add("resume", payload, {
        delay: delayMs,
        jobId: `resume-${payload.executionId}-${payload.resumeNodeId}-${payload.resumeAttempt}`,
        removeOnComplete: 100,
        removeOnFail: 200,
      });
      return job.id;
    },
  });

  let executionWorker: Worker<ExecutionJobPayload> | undefined;
  let resumeWorker: Worker<ExecutionResumeJobPayload> | undefined;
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
        executionWorker = new Worker<ExecutionJobPayload>(
          QUEUE_NAMES.workflowExecution,
          async (job) => {
            activeJobs += 1;
            try {
              await engine.execute(job.data);
            } finally {
              activeJobs = Math.max(0, activeJobs - 1);
            }
          },
          {
            connection,
            prefix: env.WORKER_QUEUE_PREFIX,
            concurrency: env.WORKER_CONCURRENCY,
          },
        );
        executionWorker.on("error", (err) => {
          console.warn(`[worker:${env.WORKER_ID}] Execution worker error: ${err.message}`);
        });

        resumeWorker = new Worker<ExecutionResumeJobPayload>(
          QUEUE_NAMES.workflowResume,
          async (job) => {
            activeJobs += 1;
            try {
              await engine.execute(job.data, {
                resumeNodeId: job.data.resumeNodeId,
                resumeAttempt: job.data.resumeAttempt,
              });
            } finally {
              activeJobs = Math.max(0, activeJobs - 1);
            }
          },
          {
            connection,
            prefix: env.WORKER_QUEUE_PREFIX,
            concurrency: env.WORKER_CONCURRENCY,
          },
        );
        resumeWorker.on("error", (err) => {
          console.warn(`[worker:${env.WORKER_ID}] Resume worker error: ${err.message}`);
        });

        workerInitialized = true;
        console.log(
          `[worker:${env.WORKER_ID}] BullMQ workers listening on "${QUEUE_NAMES.workflowExecution}" & "${QUEUE_NAMES.workflowResume}" (concurrency=${env.WORKER_CONCURRENCY})`,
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

  await initBullMQ();

  const reportHeartbeatSafe = async () => {
    try {
      if (connection.status === "ready") {
        await heartbeat.report();
      }
    } catch (err) {
      console.warn(
        `[worker:${env.WORKER_ID}] Heartbeat error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  };
  await reportHeartbeatSafe();
  const heartbeatTimer = setInterval(() => void reportHeartbeatSafe(), env.WORKER_HEARTBEAT_INTERVAL_MS);

  let schedulerBusy = false;
  const schedulerTimer = setInterval(() => {
    if (schedulerBusy || !workerInitialized) return;
    schedulerBusy = true;
    void scheduler
      .dispatchDue()
      .catch((err) => {
        console.warn(
          `[worker:${env.WORKER_ID}] Scheduler poll error: ${err instanceof Error ? err.message : "unknown"}`,
        );
      })
      .finally(() => {
        schedulerBusy = false;
      });
  }, env.SCHEDULER_POLL_INTERVAL_MS);

  let republishBusy = false;
  const republishTimer = setInterval(() => {
    if (republishBusy || connection.status !== "ready") return;
    republishBusy = true;
    void eventPublisher
      .republishUnpublished({ limit: 50, minAgeMs: 2_000 })
      .catch(() => {
        // Non-fatal; logged inside republishUnpublished.
      })
      .finally(() => {
        republishBusy = false;
      });
  }, 15_000);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker:${env.WORKER_ID}] Received ${signal}, shutting down gracefully...`);
    clearInterval(schedulerTimer);
    clearInterval(heartbeatTimer);
    clearInterval(republishTimer);
    try {
      if (connection.status === "ready") {
        await heartbeat.markShuttingDown();
      }
    } catch {
      // Best-effort during shutdown.
    }
    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    if (executionWorker) await executionWorker.close();
    if (resumeWorker) await resumeWorker.close();
    await executionQueue.close();
    await resumeQueue.close();
    await prisma.$disconnect();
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
