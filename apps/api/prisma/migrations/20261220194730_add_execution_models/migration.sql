-- CreateEnum
CREATE TYPE "ExecutionTriggerType" AS ENUM ('MANUAL', 'WEBHOOK', 'RETRY');

-- CreateEnum
CREATE TYPE "ExecutionStatus" AS ENUM ('QUEUED', 'RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NodeExecutionStatus" AS ENUM ('PENDING', 'RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ExecutionLogLevel" AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR');

-- CreateTable
CREATE TABLE "workflow_executions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "trigger_type" "ExecutionTriggerType" NOT NULL,
    "status" "ExecutionStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotency_key" VARCHAR(128),
    "queue_job_id" VARCHAR(128),
    "worker_id" VARCHAR(128),
    "trigger_payload" JSONB NOT NULL,
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "cancel_requested_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "resume_at" TIMESTAMPTZ(6),
    "triggered_by_id" UUID,
    "correlation_id" VARCHAR(64) NOT NULL,
    "last_sequence" INTEGER NOT NULL DEFAULT 0,
    "queued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "workflow_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "node_executions" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "node_id" VARCHAR(64) NOT NULL,
    "node_type" VARCHAR(64) NOT NULL,
    "node_version" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "status" "NodeExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "input_summary" JSONB,
    "output" JSONB,
    "output_truncated" BOOLEAN NOT NULL DEFAULT false,
    "active_handles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "skip_reason" VARCHAR(64),
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "metadata" JSONB,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "node_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_logs" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "node_execution_id" UUID,
    "node_id" VARCHAR(64),
    "sequence" INTEGER NOT NULL,
    "level" "ExecutionLogLevel" NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "message" TEXT NOT NULL,
    "meta" JSONB,
    "timestamp" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "execution_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_executions_workspace_id_queued_at_idx" ON "workflow_executions"("workspace_id", "queued_at" DESC);

-- CreateIndex
CREATE INDEX "workflow_executions_workflow_id_queued_at_idx" ON "workflow_executions"("workflow_id", "queued_at" DESC);

-- CreateIndex
CREATE INDEX "workflow_executions_status_queued_at_idx" ON "workflow_executions"("status", "queued_at");

-- CreateIndex
CREATE INDEX "workflow_executions_resume_at_idx" ON "workflow_executions"("resume_at");

-- CreateIndex
CREATE INDEX "node_executions_execution_id_started_at_idx" ON "node_executions"("execution_id", "started_at" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "node_executions_execution_id_node_id_attempt_key" ON "node_executions"("execution_id", "node_id", "attempt");

-- CreateIndex
CREATE INDEX "execution_logs_execution_id_level_idx" ON "execution_logs"("execution_id", "level");

-- CreateIndex
CREATE INDEX "execution_logs_execution_id_timestamp_idx" ON "execution_logs"("execution_id", "timestamp" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "execution_logs_execution_id_sequence_key" ON "execution_logs"("execution_id", "sequence");

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workflow_version_id_fkey" FOREIGN KEY ("workflow_version_id") REFERENCES "workflow_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_triggered_by_id_fkey" FOREIGN KEY ("triggered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "node_executions" ADD CONSTRAINT "node_executions_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "workflow_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_logs" ADD CONSTRAINT "execution_logs_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "workflow_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_logs" ADD CONSTRAINT "execution_logs_node_execution_id_fkey" FOREIGN KEY ("node_execution_id") REFERENCES "node_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

