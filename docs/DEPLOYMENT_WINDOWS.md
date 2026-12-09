# Windows deployment notes

## Status

The application has been built and exercised locally on Windows, but a production Windows deployment, service configuration, backup schedule, and complete production recovery procedure have not been completed. An isolated database-and-document recovery rehearsal has been performed as described below. Do not deploy this prototype with live business data yet.

## Tested local toolchain

- Windows
- Node.js 24
- Corepack with pnpm 12
- PostgreSQL, local database `fv_operations`
- Next.js 16.4.5 and Prisma 7.10.1

Use the lockfile and Corepack; do not install dependencies with a different package manager.

## Required environment variables

Set these in the service environment or a protected environment file. Do not commit their values:

- `DATABASE_URL`: PostgreSQL connection string.
- `BETTER_AUTH_SECRET`: long, random secret kept private.
- `BETTER_AUTH_URL`: canonical application origin, including HTTPS and the public port if nonstandard.
- `FV_DOCUMENT_STORAGE_PATH`: absolute path to a private, persistent document directory outside the web root.

The configured auth origin must match the browser-facing origin. If a reverse proxy is used, configure it to preserve the expected host and HTTPS scheme and enforce a request-body limit for uploads.

## Build and start

From the repository root in PowerShell:

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm exec prisma generate
corepack pnpm run typecheck
corepack pnpm build
corepack pnpm start -- --hostname 127.0.0.1 --port 3000
```

The start command assumes the target has already been migrated through all required migrations. Do not run it against `fv_operations` while the eleven migrations below remain pending. For production, bind Next.js to loopback behind a configured HTTPS reverse proxy. Do not expose the app directly to the public network without TLS, proxy limits, and monitoring.

## Backups and migration safety

Before any schema migration:

1. Arrange a controlled maintenance window, stop application and external writers, and verify that no other sessions can write while capturing the database and document directory. A momentary empty connection list alone is not a write freeze.
2. Verify the target database and storage paths. Create a fresh PostgreSQL custom-format backup and a complete copy of the document-storage directory in an access-restricted location. Preserve them together with their capture time and database/version information.
3. Check that the archive can be listed, verify document-file hashes and database storage references, and restore the archive into a separate isolated database. Compare table counts and data hashes. Never restore over the operational database as a test.
4. Verify a recovery procedure that preserves or explicitly recreates required PostgreSQL roles, ownership, grants, application configuration, and document paths. A restore using `--no-owner --no-acl` verifies data but does not restore original ownership or access privileges.
5. Review the pending migrations and role effects, confirm recovery readiness, then apply migrations to the verified target during the maintenance window. Verify migration status and scoped application behavior before reopening access. Do not run the RBAC seed against the operational database.

The local `fv_operations` database has eleven pending migrations: `20261108160000_add_department_workflows`, `20261108163000_add_project_workflows`, `20261109070000_add_business_leads`, `20261109100000_add_suppliers`, `20261109110000_add_purchase_orders`, `20261109120000_order_variance_reason`, `20261109130000_add_supplier_deliveries`, `20261109140000_add_goods_receipts`, `20261109150000_receipt_corrections`, `20261109160000_receipt_reversals`, and `20261109170000_supplier_invoice_registration`. The business-lead migration adds `business.leads.read` and `business.leads.manage` to `OPS_BD_LEAD`; it does not assign departments. The supplier, purchase-order, delivery, receipt and invoice migrations do not grant roles. Invoice registration is incomplete and is not ready for operational use. Review migration effects before deployment. After satisfying the preceding prerequisites, the migration command is:

```powershell
corepack pnpm exec prisma migrate deploy
```

In a private loopback-only, password-protected PostgreSQL cluster, a custom-format operational backup was listed and restored with `--no-owner --no-acl`: all 15 source tables matched by row count and hash. All four document files were copied and SHA-256 verified, and all database-referenced files were present. Applying the three pending migrations to that restored copy succeeded; selected original business, user, role-assignment, and membership tables still matched the source, the new lead/workflow tables were empty, and `OPS_BD_LEAD` received both intended lead grants. A second isolated restore recreated the database owner as a non-login role and restored without `--no-owner --no-acl`; all 15 tables, public relation owners/ACLs, and database and public-schema owners/ACLs matched the source. It did not restore or verify cluster-wide role credentials, role memberships, other global privileges, or application configuration. No operational migration was applied. The database and document copies were not taken under a coordinated write freeze, so this is not a substitute for the fresh coordinated backup and full recovery verification above. The private rehearsal files and test cluster remain in place.

The department-scoping migration has been applied to the local `fv_operations` database. It creates Operations, assigns existing operational records and vehicle documents to Operations, and leaves all staff unassigned. Apply it to each other target only after confirming the database target and backup. Do not start the department-aware application code against a database where the migration is still pending.

Only after explicit approval of each exact account-to-department assignment, create `prisma\department-memberships.local.json` from those approved account emails and department codes, then run:

```powershell
node .\scripts\db\assign-departments.cjs
```

The local manifest is gitignored. The script adds only listed memberships and does not infer assignments or remove existing ones.

No automated backup/restore script or Windows service wrapper is currently provided. Add and rehearse these before production use.
