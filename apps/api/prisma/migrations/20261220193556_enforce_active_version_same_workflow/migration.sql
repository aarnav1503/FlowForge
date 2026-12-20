-- DropForeignKey
ALTER TABLE "workflows" DROP CONSTRAINT "workflows_active_version_id_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "workflow_versions_id_workflow_id_key" ON "workflow_versions"("id", "workflow_id");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_active_version_id_id_key" ON "workflows"("active_version_id", "id");

-- AddForeignKey
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_active_version_id_id_fkey" FOREIGN KEY ("active_version_id", "id") REFERENCES "workflow_versions"("id", "workflow_id") ON DELETE RESTRICT ON UPDATE CASCADE;

