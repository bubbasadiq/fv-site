# Security status

## Current controls

- Better Auth requires provisioned accounts; self-service registration is disabled.
- Application pages and protected APIs require a valid session.
- APIs check role-derived permission codes on the server.
- Record reads and vehicle-document metadata, upload/replacement, and downloads are additionally scoped to the signed-in user's department memberships. Creating a record or uploading a document requires membership in the selected department.
- After the migration is applied, users with no department membership receive no persisted department-scoped records or documents. The local membership assignment script adds only explicitly listed accounts.
- Uploads check the request origin against the configured canonical `BETTER_AUTH_URL`, validate file signatures, sanitize the original filename, generate random storage keys, and write files outside the public web root.
- The upload route enforces a 10 MB plus 64 KB request-body cap while streaming, before multipart parsing; it also checks the file itself against the 10 MB limit.
- Record creation and vehicle-document upload/replacement create audit events.
- Procurement, finance payments, fleet maintenance, HR leave, and HSE incident creation and status changes are audited transactionally with the workflow change.
- Workflow reads require module-specific role permissions and department scope. Finance read-all oversight applies only to finance workflows; it grants no write permission. Every workflow write requires current department membership.
- The management dashboard returns aggregates only. Each category is gated by its own role permission and scoped through department membership or that category's explicit read-all permission.
- Business lead reads require `business.leads.read` and department membership; writes also require `business.leads.manage`. Executive record/project read-all permissions do not grant lead access. Updates use version checks and record changed values in the restricted audit history.
- Supplier reads require `procurement.read` and department membership; writes additionally require `procurement.manage`. Version-checked edits and before/after audit entries are transactional. No executive read-all permission grants supplier access.
- Purchase order reads require `procurement.read` and membership; creation and submission require `procurement.manage`, and approval requires `procurement.approve` by someone other than the creator. Order creation validates the linked requisition and supplier in the same department, and creation and transitions are audited transactionally.
- Supplier invoice registration requires `procurement.read`, `procurement.manage` and membership in the order department. Receipt and invoice changes recalculate discrepancy holds under the purchase-order lock. Awaiting review does not authorize payment; verification and handover are not implemented.
- Project tasks, site diaries, site reports, and issues are scoped through their parent project's department. Work-item writes require both project-management permission and department membership; executive cross-department project reads do not enable writes.
- Procurement, payment, and leave approvals are separated from the requesting account. Finance payment approval and reconciliation use distinct permissions.
- Approval and rejection decision notes are restricted to the workflow's authorized audit history and are saved transactionally with the status transition.
- API responses for vehicle-document metadata are private and non-cacheable.
- Production dependency audit currently reports zero known production vulnerabilities.

## High-priority gaps

### Existing isolated test server network exposure

The preserved test application on port 3033 is a Node process bound to the wildcard IPv6 address. A request to the host's Wi-Fi IPv4 address succeeded locally. The active Public Windows Firewall profile defaults to blocking inbound traffic, but an enabled local inbound TCP allow rule targets the same Node executable on any port and any address. Treat the service as potentially reachable from the LAN; this has not been confirmed from another device and effective policy or upstream filtering may affect reachability. A narrowly scoped inbound block for TCP port 3033 was attempted, but Windows refused it because the session is not elevated; no rule, process, or binding was changed. An administrator must apply a targeted rule and verify effective policy and remote access. New verification servers were bound to loopback.

### Explicit staff membership rollout remains pending

The department-scoping migration has been applied to the local `fv_operations` database. It seeded Operations and backfilled the four existing records and four vehicle documents; aggregate verification confirmed that it created no user memberships. Staff access remains unavailable until confirmed accounts are explicitly assigned. Deploy the migration before starting this application against any other database.

### Upload ingress configuration

The route now caps and buffers the multipart request body before parsing, with 64 KB allowed for multipart framing and fields beyond the 10 MB file limit. Configure a reverse-proxy request limit as an additional protection and ensure it is not smaller than the route's supported upload size.

### Generic endpoints do not implement business lifecycle rules

Operational records accept a free-form module key and generic draft content. Role checks do not replace workflow validation, ownership rules, approval transitions, or data retention policies.

The typed department, project, lead, supplier, and purchase-order APIs validate their supported payloads and record audit events. All eleven additive migrations remain unapplied to the operational database. A private isolated restore and migration rehearsal verified table data and document hashes for the earlier three migrations. A second isolated restore verified database, public-schema, and public-relation owners/ACLs using a recreated non-login owner role. Capture was not coordinated under a write freeze, and cluster-wide credentials, role memberships, other global privileges, and application configuration were not recovered or tested. Complete those recovery safeguards before deployment. The lead migration adds read/manage permissions to `OPS_BD_LEAD`, so its impact on existing role holders must be reviewed before deployment.

## Operational requirements before production

- Store secrets outside source control and set `BETTER_AUTH_URL` to the canonical HTTPS origin.
- Restrict the document-storage directory to the app service identity; back it up separately from PostgreSQL.
- Create coordinated private database and document backups and verify restoration of data, files, roles, ownership, and privileges before schema changes or production use.
- Use `prisma/department-memberships.local.json` only for explicitly approved exact account-to-department mappings; never assign accounts based on role or guesswork.
- Configure HTTPS, monitoring, log retention, incident response, and an account-provisioning/offboarding process.
- Use an isolated test database for write/upload authorization tests. The expanded project, department workflow, and lead API matrix passed 149/149 locally, including dashboard permission and scope checks; broader browser-level checks remain outstanding.

## Audit scope and limits

The dependency result is from `pnpm audit --prod` against the current lockfile. It is not a formal penetration test, and it does not establish that the remaining application-level gaps are safe. Authentication, records, project, project-work-item, business-lead, supplier, purchase-order, document, department-workflow, and dashboard permission and lifecycle matrices have been exercised locally, including against a fresh isolated database. Broader browser-level checks and full production recovery/deployment rehearsal remain outstanding. Procurement quotations and invoice matching, finance integrations, Business Development opportunities, tenders and proposals, inventory, trip operations, central document management, and user/role/department administration are not yet implemented as complete workflows.
