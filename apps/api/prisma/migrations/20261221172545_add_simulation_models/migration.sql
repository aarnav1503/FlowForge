-- CreateEnum
CREATE TYPE "SimulationStatus" AS ENUM ('VALIDATING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SimulationNodeStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED', 'UNSUPPORTED');

-- CreateTable
CREATE TABLE "simulation_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "requested_by_id" UUID,
    "status" "SimulationStatus" NOT NULL DEFAULT 'VALIDATING',
    "trigger_input" JSONB NOT NULL,
    "fixtures_summary" JSONB NOT NULL,
    "options" JSONB NOT NULL,
    "trace_events" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "total_nodes" INTEGER NOT NULL DEFAULT 0,
    "completed_nodes" INTEGER NOT NULL DEFAULT 0,
    "failed_nodes" INTEGER NOT NULL DEFAULT 0,
    "skipped_nodes" INTEGER NOT NULL DEFAULT 0,
    "unsupported_nodes" INTEGER NOT NULL DEFAULT 0,
    "cancel_requested_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "simulation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulation_node_results" (
    "id" UUID NOT NULL,
    "simulation_run_id" UUID NOT NULL,
    "node_id" VARCHAR(64) NOT NULL,
    "node_type" VARCHAR(64) NOT NULL,
    "node_version" INTEGER NOT NULL,
    "execution_order" INTEGER NOT NULL,
    "status" "SimulationNodeStatus" NOT NULL,
    "input_refs" JSONB,
    "output" JSONB,
    "output_truncated" BOOLEAN NOT NULL DEFAULT false,
    "active_handles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "selected_branch" VARCHAR(32),
    "skip_reason" VARCHAR(64),
    "simulated_delay_ms" INTEGER,
    "mocked" BOOLEAN NOT NULL DEFAULT false,
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "metadata" JSONB,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "simulation_node_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "simulation_runs_workspace_id_started_at_idx" ON "simulation_runs"("workspace_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "simulation_runs_workflow_id_started_at_idx" ON "simulation_runs"("workflow_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "simulation_runs_workspace_id_status_idx" ON "simulation_runs"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "simulation_node_results_simulation_run_id_execution_order_idx" ON "simulation_node_results"("simulation_run_id", "execution_order" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "simulation_node_results_simulation_run_id_node_id_key" ON "simulation_node_results"("simulation_run_id", "node_id");

-- AddForeignKey
ALTER TABLE "simulation_runs" ADD CONSTRAINT "simulation_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulation_runs" ADD CONSTRAINT "simulation_runs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulation_runs" ADD CONSTRAINT "simulation_runs_workflow_version_id_workflow_id_fkey" FOREIGN KEY ("workflow_version_id", "workflow_id") REFERENCES "workflow_versions"("id", "workflow_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulation_runs" ADD CONSTRAINT "simulation_runs_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulation_node_results" ADD CONSTRAINT "simulation_node_results_simulation_run_id_fkey" FOREIGN KEY ("simulation_run_id") REFERENCES "simulation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

