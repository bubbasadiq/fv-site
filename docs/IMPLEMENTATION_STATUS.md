# Implementation status

## Summary

Every page in the navigation is now backed by PostgreSQL. All 10 module dashboards are live, and all 48 working pages save real records with permission checks, department scoping and an audit trail. The application builds, all 22 migrations apply to a fresh PostgreSQL 16 database, and every automated suite passes.

The system is functionally complete for an internal go-live. It is not yet deployed. The production database, hosting, backups and staff accounts are outstanding. They are listed under "Before go-live" below.

## Coverage by module

| Module | Pages | Implementation |
| --- | --- | --- |
| Operations | Dashboard, Operational Records | Generic records |
| Business Development | Leads and Contacts; Opportunities, Tenders, Proposals | Dedicated leads register; register engine |
| Projects and Construction | Projects, Tasks, Site Diary, Site Reports, Issues | Dedicated project and work-item workflows |
| Procurement | Purchase Requests, Purchase Orders, Goods Receipt, Vendor Register; Supplier Quotations, Quotation Comparisons | Dedicated workflows including deliveries, receipts, invoices, verification and Finance handover; register engine |
| Finance and Approvals | Payment Requests, Approvals, Reconciliation | Dedicated workflow; receives verified supplier invoices automatically |
| Inventory and Stores | Stock Overview, Items and Materials, Material Requests, Stock Issues, Stock Transfers, Stock Counts | Append-only stock ledger |
| HR | Leave Requests; Employee Directory, Onboarding, Offboarding, HR Documents, Facilities | Dedicated workflow; register engine |
| Logistics and Assets | Vehicle Maintenance, vehicle compliance documents; Vehicles, Drivers, Trip Requests, Trip Assignments, Trip Reports | Dedicated workflow and documents; register engine |
| HSE and Incidents | Incidents, Corrective Actions; Inspections, Toolbox Talks, Drugs and Infirmary, HSE Reports | Dedicated workflow; register engine |
| Documents and Forms | Document Register, File Repository, Forms, Form Submissions, Document Requests | Register engine with attachments |
| Administration | Users, Departments, Roles; My account | Dedicated admin APIs |

## Building blocks

- **Register engine** (`lib/registers`): one definition per page gives fields, statuses, transitions, permissions, guards, unique fields, cross-record references and attachments. One API and one screen serve all 24 register pages.
- **Stock ledger** (`lib/inventory`): balances are the sum of immutable movements. A database trigger blocks edits and deletes. Item rows are locked during movements so stock cannot be overdrawn.
- **Procure to pay**: requisition, purchase order, delivery, goods receipt, invoice matching, verification by a second person, then an automatic payment request in Finance.
- **Administration**: accounts, roles, departments, password resets and deactivation, with safeguards that always leave an active System Administrator.

## Verification

| Suite | Result |
| --- | --- |
| `test-unauthenticated-boundaries.cjs` | 18/18 |
| `test-registers.cjs` | 40/40 |
| `test-admin.cjs` | 29/29 |
| `test-inventory.cjs` | 37/37 |
| `test-invoices.cjs` | 21/21 |
| `test-department-isolation.cjs` (original integration suite) | 254/254 |

All new API routes return 401 without a session. `tsc --noEmit` and `next build` pass.

## Before go-live

1. **Production database.** Provision PostgreSQL (for example Nobus managed PostgreSQL), apply every migration with `pnpm db:migrate`, then run `pnpm db:create-admin` and `pnpm db:seed-rbac`.
2. **Existing `fv_operations` data.** It is 15 migrations behind. Take a coordinated backup of the database and the document folder under a write freeze before migrating it, or start the production database fresh.
3. **Hosting.** Run the app behind HTTPS with a reverse proxy that caps request bodies at about 11 MB. Set `BETTER_AUTH_URL` to the public origin.
4. **Document storage.** `FV_DOCUMENT_STORAGE_PATH` must be a persistent, backed-up directory outside the web root.
5. **Logo.** The sidebar logo is still loaded from Vercel Blob storage. Copy it into `public/` and update `components/operations-client.tsx`.
6. **People.** Create departments and accounts from Administration and assign each person their roles and departments.
7. **Backups.** Schedule database dumps and document-folder backups, and rehearse a restore.

## Known limits

- Unique register fields (staff ID, plate number and similar) are enforced in the application under a lock, not by a database constraint.
- Register pages list the latest 500 records per register. Add paging if a register grows past that.
- Notifications and email (including self-service password reset by email) are not implemented. Administrators reset passwords from Administration.
- Stock receipts are recorded in Inventory and are not created automatically from procurement goods receipts.
