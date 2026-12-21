-- CreateEnum
CREATE TYPE "ExecutionEventType" AS ENUM ('EXECUTION_CREATED', 'EXECUTION_QUEUED', 'EXECUTION_STARTED', 'EXECUTION_WAITING', 'EXECUTION_RESUMED', 'EXECUTION_PROGRESS', 'EXECUTION_COMPLETED', 'EXECUTION_FAILED', 'EXECUTION_CANCELLED', 'NODE_STARTED', 'NODE_WAITING', 'NODE_RETRY_SCHEDULED', 'NODE_COMPLETED', 'NODE_FAILED', 'NODE_SKIPPED', 'NODE_CANCELLED');

-- AlterTable
ALTER TABLE "workflow_executions" ADD COLUMN     "last_event_sequence" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "execution_events" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "node_execution_id" UUID,
    "node_id" VARCHAR(64),
    "event_type" "ExecutionEventType" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "dedup_key" VARCHAR(160),
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "timestamp" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "execution_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "execution_events_execution_id_sequence_idx" ON "execution_events"("execution_id", "sequence" ASC);

-- CreateIndex
CREATE INDEX "execution_events_workspace_id_timestamp_idx" ON "execution_events"("workspace_id", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "execution_events_workflow_id_timestamp_idx" ON "execution_events"("workflow_id", "timestamp" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "execution_events_execution_id_sequence_key" ON "execution_events"("execution_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "execution_events_execution_id_dedup_key_key" ON "execution_events"("execution_id", "dedup_key");

-- AddForeignKey
ALTER TABLE "execution_events" ADD CONSTRAINT "execution_events_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "workflow_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_events" ADD CONSTRAINT "execution_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_events" ADD CONSTRAINT "execution_events_node_execution_id_fkey" FOREIGN KEY ("node_execution_id") REFERENCES "node_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

