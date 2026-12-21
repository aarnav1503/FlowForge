-- CreateEnum
CREATE TYPE "TriggerType" AS ENUM ('WEBHOOK', 'SCHEDULE');

-- CreateEnum
CREATE TYPE "WebhookAuthMode" AS ENUM ('HMAC_SHA256', 'HEADER_TOKEN');

-- CreateEnum
CREATE TYPE "ScheduleCatchUpPolicy" AS ENUM ('SKIP_MISSED', 'RUN_ONCE');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('ACCEPTED', 'DUPLICATE', 'REJECTED');

-- AlterEnum
ALTER TYPE "ExecutionTriggerType" ADD VALUE 'SCHEDULE';

-- AlterTable
ALTER TABLE "workflow_executions" ADD COLUMN     "scheduled_for" TIMESTAMPTZ(6),
ADD COLUMN     "trigger_id" UUID;

-- CreateTable
CREATE TABLE "triggers" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "type" "TriggerType" NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL,
    "path_token" VARCHAR(64),
    "webhook_auth_mode" "WebhookAuthMode",
    "secret_ciphertext" TEXT,
    "secret_iv" TEXT,
    "secret_auth_tag" TEXT,
    "secret_key_version" INTEGER,
    "secret_hint" VARCHAR(16),
    "next_run_at" TIMESTAMPTZ(6),
    "last_triggered_at" TIMESTAMPTZ(6),
    "last_failure_at" TIMESTAMPTZ(6),
    "last_error_code" VARCHAR(64),
    "created_by_id" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "triggers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" UUID NOT NULL,
    "trigger_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "execution_id" UUID,
    "delivery_id" VARCHAR(128),
    "status" "WebhookDeliveryStatus" NOT NULL,
    "http_method" VARCHAR(10) NOT NULL,
    "content_type" VARCHAR(120),
    "payload_bytes" INTEGER NOT NULL,
    "headers_redacted" JSONB NOT NULL,
    "error_code" VARCHAR(64),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "triggers_path_token_key" ON "triggers"("path_token");

-- CreateIndex
CREATE INDEX "triggers_workspace_id_workflow_id_deleted_at_idx" ON "triggers"("workspace_id", "workflow_id", "deleted_at");

-- CreateIndex
CREATE INDEX "triggers_type_enabled_deleted_at_next_run_at_idx" ON "triggers"("type", "enabled", "deleted_at", "next_run_at");

-- CreateIndex
CREATE INDEX "webhook_deliveries_trigger_id_received_at_idx" ON "webhook_deliveries"("trigger_id", "received_at" DESC);

-- CreateIndex
CREATE INDEX "webhook_deliveries_workspace_id_received_at_idx" ON "webhook_deliveries"("workspace_id", "received_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_deliveries_trigger_id_delivery_id_key" ON "webhook_deliveries"("trigger_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_executions_trigger_id_scheduled_for_key" ON "workflow_executions"("trigger_id", "scheduled_for");

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_trigger_id_fkey" FOREIGN KEY ("trigger_id") REFERENCES "triggers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_workflow_version_id_workflow_id_fkey" FOREIGN KEY ("workflow_version_id", "workflow_id") REFERENCES "workflow_versions"("id", "workflow_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_trigger_id_fkey" FOREIGN KEY ("trigger_id") REFERENCES "triggers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "workflow_executions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

