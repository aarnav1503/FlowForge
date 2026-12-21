import { randomUUID } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import type { ExecutionJobPayload } from "@flowforge/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExecutionEventPublisher } from "./event-publisher.js";
import { ScheduledTriggerDispatcher } from "./scheduler.js";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

describe("Phase 5 ScheduledTriggerDispatcher (Worker Integration vs PostgreSQL)", () => {
  let prisma: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let userId = "";
  let workspaceId = "";
  let workflowId = "";
  let versionId = "";

  const enqueued: Array<{ payload: ExecutionJobPayload; jobId: string }> = [];

  beforeAll(async () => {
    prisma = new PrismaClient();
    const user = await prisma.user.create({
      data: {
        email: `sched-${runId}@flowforge.test`,
        passwordHash: "$argon2id$placeholder",
        displayName: "Scheduler Tester",
      },
    });
    const ws = await prisma.workspace.create({
      data: { name: "Sched WS", slug: `sched-ws-${runId}`, isPersonal: true },
    });
    await prisma.workspaceMember.create({
      data: { workspaceId: ws.id, userId: user.id, role: "OWNER" },
    });
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: ws.id,
        createdById: user.id,
        name: "Scheduled Flow",
        draftGraph: { schemaVersion: "1.0", nodes: [], edges: [] },
        latestVersionNumber: 1,
      },
    });
    const ver = await prisma.workflowVersion.create({
      data: {
        workflowId: wf.id,
        versionNumber: 1,
        source: "AUTO_SNAPSHOT_ON_EXECUTE",
        snapshotName: "Scheduled Flow",
        graphJson: { schemaVersion: "1.0", nodes: [], edges: [] },
        graphHash: "1".repeat(64),
        schemaVersion: "1.0",
        createdById: user.id,
      },
    });

    userId = user.id;
    workspaceId = ws.id;
    workflowId = wf.id;
    versionId = ver.id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.executionEvent.deleteMany({ where: { workspaceId } });
      await prisma.executionLog.deleteMany({ where: { execution: { workspaceId } } });
      await prisma.nodeExecution.deleteMany({ where: { execution: { workspaceId } } });
      await prisma.workflowExecution.deleteMany({ where: { workspaceId } });
      await prisma.trigger.deleteMany({ where: { workspaceId } });
      await prisma.workflow.updateMany({ where: { workspaceId }, data: { activeVersionId: null } });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId } } });
      await prisma.workflow.deleteMany({ where: { workspaceId } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("dispatches due schedule strictly once under concurrent polls, and handles SKIP_MISSED vs RUN_ONCE", async () => {
    enqueued.length = 0;
    const now = new Date("2026-12-21T12:00:00.000Z");

    const dueTrigger = await prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        type: "SCHEDULE",
        name: "Due Now",
        enabled: true,
        config: { cronExpression: "*/5 * * * *", timezone: "UTC", catchUpPolicy: "SKIP_MISSED" },
        nextRunAt: new Date(now.getTime() - 10_000), // within grace window
        createdById: userId,
      },
    });

    const missedSkipTrigger = await prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        type: "SCHEDULE",
        name: "Missed Skip",
        enabled: true,
        config: { cronExpression: "*/5 * * * *", timezone: "UTC", catchUpPolicy: "SKIP_MISSED" },
        nextRunAt: new Date(now.getTime() - 60 * 60_000), // 1h overdue
        createdById: userId,
      },
    });

    const missedOnceTrigger = await prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        type: "SCHEDULE",
        name: "Missed Run Once",
        enabled: true,
        config: { cronExpression: "*/5 * * * *", timezone: "UTC", catchUpPolicy: "RUN_ONCE" },
        nextRunAt: new Date(now.getTime() - 60 * 60_000), // 1h overdue
        createdById: userId,
      },
    });

    const disabledTrigger = await prisma.trigger.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        type: "SCHEDULE",
        name: "Disabled",
        enabled: false,
        config: { cronExpression: "*/5 * * * *", timezone: "UTC", catchUpPolicy: "RUN_ONCE" },
        nextRunAt: new Date(now.getTime() - 10_000),
        createdById: userId,
      },
    });

    const eventPublisher = new ExecutionEventPublisher({ prisma });
    const dispatcher = new ScheduledTriggerDispatcher({
      prisma,
      eventPublisher,
      enqueueExecution: async (payload, jobId) => {
        enqueued.push({ payload, jobId });
        return jobId;
      },
    });

    // Run two concurrent polls simulating two worker replicas.
    const [s1, s2] = await Promise.all([dispatcher.dispatchDue(now), dispatcher.dispatchDue(now)]);
    expect(s1.enqueued + s2.enqueued).toBe(2); // dueTrigger + missedOnceTrigger only!
    expect(s1.skippedMissed + s2.skippedMissed).toBe(1); // missedSkipTrigger skipped!

    // Disabled trigger must never enqueue.
    expect(enqueued.some((e) => e.payload.triggerId === disabledTrigger.id)).toBe(false);
    expect(enqueued.filter((e) => e.payload.triggerId === dueTrigger.id)).toHaveLength(1);
    expect(enqueued.filter((e) => e.payload.triggerId === missedOnceTrigger.id)).toHaveLength(1);
    expect(enqueued.some((e) => e.payload.triggerId === missedSkipTrigger.id)).toBe(false);

    // Verify lifecycle event consistency: scheduled executions emit EXECUTION_CREATED -> EXECUTION_QUEUED.
    for (const item of enqueued) {
      const evts = await prisma.executionEvent.findMany({
        where: { executionId: item.payload.executionId },
        orderBy: { sequence: "asc" },
      });
      expect(evts.map((e) => e.eventType)).toEqual(["EXECUTION_CREATED", "EXECUTION_QUEUED"]);
    }

    // Every advanced nextRunAt is strictly in the future (> now).
    for (const id of [dueTrigger.id, missedSkipTrigger.id, missedOnceTrigger.id]) {
      const updated = await prisma.trigger.findUniqueOrThrow({ where: { id } });
      expect(updated.nextRunAt!.getTime()).toBeGreaterThan(now.getTime());
    }
  });
});
