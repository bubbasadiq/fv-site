-- PostgreSQL truncated this index name to 63 characters when it was first
-- created. Rename it to the name Prisma expects so schema checks report no drift.
ALTER INDEX IF EXISTS "DepartmentWorkflow_departmentId_workflowType_status_createdAt_i"
  RENAME TO "DepartmentWorkflow_departmentId_workflowType_status_created_idx";
