# Architecture

## Request and application flow

- The Next.js App Router serves the operations application.
- The root page obtains the current Better Auth session on the server and redirects unauthenticated users to `/sign-in`.
- `components/operations-client.tsx` renders the client-side dashboard, navigation, remaining generic-record pages, department membership UI, and the sign-out control. Dedicated project and department workflow views use separate components.
- `/api/auth/[...all]` delegates authentication requests to Better Auth.
- PostgreSQL is accessed through Prisma. The generated Prisma client is under `app/generated/prisma`.

## Identity and authorization

Better Auth stores users, sessions, accounts, and verification records in PostgreSQL. User-role, role-permission, role, and permission models provide the current RBAC structure. API handlers resolve the session and use `lib/permissions.ts` to check permission codes.

Permission codes remain the first authorization layer. `Department` and `UserDepartment` add many-to-many department membership as the row-level scope for operational records and vehicle documents. A user must satisfy both the relevant role permission and department membership where applicable. Users without memberships receive empty reads and cannot create or upload department-owned data.

## Data model

- `Department` and `UserDepartment`: department catalogue and explicit user memberships; accounts may belong to multiple departments.
- `OperationalRecord`: a generic module key, title, description, status, optional owner name, creator, department, and timestamps.
- `Project`: department-owned project register with a unique per-department code, client, site, planned dates, constrained lifecycle status, and creator.
- `DepartmentWorkflow`: typed workflow kind and status, generated department-unique reference, financial/asset fields, validated workflow-specific JSON details, department, creator, and timestamps. Supported flows are procurement requests, finance payment approvals, fleet maintenance work orders, HR leave requests, and HSE incidents.
- `ProjectWorkItem`: project-linked tasks, diaries, reports, and issues with kind-specific validation and lifecycle rules.
- `BusinessLead`: department-owned lead/contact information, follow-up, lifecycle status, and edit version.
- `Supplier`: department-owned procurement contact, active status, and optimistic edit version.
- `PurchaseOrder` and `PurchaseOrderLine`: department-owned order linked to an approved requisition and active supplier at creation, with priced lines and a separate approval lifecycle. Linked deliveries and goods receipts track arrival and accepted/rejected quantities; supplier invoice discrepancies are recalculated under the order lock, but invoices cannot yet be verified or handed over.
- `AuditEvent`: actor, entity, action, summary, optional change data, and timestamp.
- `VehicleDocument`: vehicle reference, document type, department, filename and content metadata, expiry, uploader, and timestamps. Its vehicle/document-type uniqueness is department-scoped.
- Better Auth models: `User`, `Session`, `Account`, and `Verification`.
- Authorization models: `Role`, `Permission`, `UserRole`, and `RolePermission`.

Workflow details are validated against a strict field set for each workflow kind. Every creation and lifecycle transition writes an `AuditEvent` in the same database transaction. A requester cannot approve their own procurement, finance, or HR request. Finance read-all permission applies only to finance workflows; it never grants write authority, and all writes require membership in the record's department. Projects have a separate explicit read-all permission; other modules do not inherit executive global access.

The department migration seeds `OPERATIONS` and assigns all pre-existing operational records and vehicle documents to it. It is applied to the local `fv_operations` database; no existing users were assigned. Deploy it to another target database before starting the department-aware application there. Use the ignored `prisma/department-memberships.local.json` file and `scripts/db/assign-departments.cjs` only after explicit approval of each exact account-to-department mapping.

The department-workflow, project-workflow, business-lead, supplier, purchase-order, order-variance, supplier-delivery, goods-receipt, receipt-correction, receipt-reversal and supplier-invoice-registration migrations remain pending on `fv_operations`. The lead migration grants lead read/manage permissions to the existing `OPS_BD_LEAD` role without creating memberships. Follow [DEPLOYMENT_WINDOWS.md](./DEPLOYMENT_WINDOWS.md) before applying them.

## File storage

Vehicle-document bytes are written to the absolute directory configured by `FV_DOCUMENT_STORAGE_PATH`. The service creates random storage keys, limits accepted file signatures to PDF/JPEG/PNG/WEBP, and keeps files outside the public web root. PostgreSQL stores metadata and the storage key.

The storage directory must be backed up and protected separately from the database. Uploads are department-scoped; the route limits the streaming multipart body before parsing, then validates file size and signature. See [SECURITY.md](./SECURITY.md).

## API surfaces

- `GET/POST /api/records`: authenticated, permission-checked generic operational records.
- `GET/POST /api/projects`: project register scoped by department membership; executive reads require `projects.read.all`.
- `GET/PATCH /api/projects/[id]`: scoped project details, audit history, and validated project updates/status transitions. Updating requires both `projects.manage` and membership in the project's department.
- `GET/POST /api/workflows?module=...`: permission-checked, department-scoped lists and creation for `PROCUREMENT`, `FINANCE`, `FLEET`, `HR`, and `HSE`.
- `GET/PATCH /api/workflows/[id]?module=...`: scoped workflow details and audit history; validated status transitions require both the relevant role permission and membership. Approval and reconciliation actions use separate permissions.
- `GET/POST /api/projects/[id]/work-items` and `GET/PATCH /api/projects/[id]/work-items/[itemId]`: project-scoped work items with audited changes.
- `GET/POST /api/business-leads` and `GET/PATCH /api/business-leads/[id]`: membership-scoped leads, strict validation, optimistic concurrency, and before/after audit history.
- `GET/POST /api/suppliers` and `GET/PATCH /api/suppliers/[id]`: procurement-permission and membership-scoped supplier contacts, optimistic concurrency, and before/after audit history.
- `GET/POST /api/purchase-orders` and `GET/PATCH /api/purchase-orders/[id]`: department-scoped purchase orders, validated lines, duplicate-submission keys, and audited separated approval.
- `POST /api/purchase-orders/[id]/invoices`: department-scoped invoice registration, transactional audit and recalculated discrepancy holds; no verification, attachments or handover.
- `GET /api/dashboard`: permission- and department-scoped aggregate counts.
- `GET /api/departments`: authenticated current-user department memberships for UI selection.
- `GET /api/vehicle-documents`: authenticated, permission-checked vehicle-document metadata.
- Vehicle-document upload and download routes: authenticated and permission-checked.
- `/api/health/db`: local database connectivity health check.

The generic operational-record API remains for modules without a dedicated workflow. Each corresponding pending migration must be applied to a target database before using its workflow endpoints.
