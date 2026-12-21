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
import { DagExecutionEngine } from "./execution-engine.js";
import { createWorkerHealthServer } from "./health.js";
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

  const scheduler = new ScheduledTriggerDispatcher({
    prisma,
    batchSize: env.SCHEDULER_BATCH_SIZE,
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

  const engine = new DagExecutionEngine({
    prisma,
    workerId: env.WORKER_ID,
    maxNodeConcurrency: env.WORKER_MAX_NODE_CONCURRENCY,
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
            await engine.execute(job.data);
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
            await engine.execute(job.data, {
              resumeNodeId: job.data.resumeNodeId,
              resumeAttempt: job.data.resumeAttempt,
            });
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

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker:${env.WORKER_ID}] Received ${signal}, shutting down gracefully...`);
    clearInterval(schedulerTimer);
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
