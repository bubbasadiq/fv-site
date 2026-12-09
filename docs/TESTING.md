# Testing

## Validation commands

Run these from the repository root:

```powershell
corepack pnpm run typecheck
corepack pnpm build
corepack pnpm exec prisma validate
corepack pnpm exec prisma migrate status
corepack pnpm audit --prod
```

The production build is configured for one worker to avoid memory exhaustion on the constrained Windows host.

## API boundary tests

The local integration scripts accept `BASE_URL` so they can target the correct application instance. Start the app with `BETTER_AUTH_URL` set to the same origin. For example:

```powershell
$env:BASE_URL = "http://127.0.0.1:3030"
node .\scripts\tests\test-unauthenticated-boundaries.cjs
node .\scripts\tests\test-records-read.cjs
```

The role-matrix scripts pace logins to respect authentication throttling. Override `AUTH_TEST_LOGIN_DELAY_MS` only when the configured rate limits are known to allow a shorter interval. Do not run these login matrices concurrently.

The department and workflow integration suite additionally requires a fresh isolated database named `fv_operations_test` (or `fv_operations_test_*`) on loopback port `55432` or `55433`, an absolute empty `TEST_DOCUMENT_STORAGE_PATH`, and a loopback `BASE_URL`. It migrates no source data: Operations records and document bytes are copied from `DATABASE_URL` read-only into the test database.

```powershell
$env:TEST_DATABASE_URL = "postgresql://<test-user>@127.0.0.1:55432/fv_operations_test"
$env:TEST_DOCUMENT_STORAGE_PATH = "C:\path\to\private\test-documents"
$env:BASE_URL = "http://127.0.0.1:3030"
node .\scripts\tests\test-department-isolation.cjs
```

The script refuses a non-loopback or non-test database and requires a fresh database with no users, records, documents, projects, business leads, suppliers, purchase orders, audit events, or workflow rows. Apply all repository migrations to that isolated database before running the suite. Never point `TEST_DATABASE_URL` at the operational database.

Test credentials and their manifest are local-only files. The scripts report status codes and roles, not passwords, cookies, or response bodies. Keep the local credentials private and clean up provisioned test accounts using the matching cleanup workflow when no longer needed.

## Local test database and accounts

The suites below need a local PostgreSQL database with every migration applied, an administrator, the RBAC seed and the test accounts:

```
pnpm db:migrate
ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD="choose-12-chars" pnpm db:create-admin
ADMIN_EMAIL=you@example.com pnpm db:seed-rbac
pnpm test:seed        # refuses to run unless DATABASE_URL is localhost
```

`test:seed` creates eight departments and one `@fv.test` account per role with the password in `TEST_PASSWORD` (default `DevPass-12345`). Never run it against a shared or production database.

## Feature suites

Start the app with `BETTER_AUTH_URL` equal to `BASE_URL`, then run:

```
pnpm test:registers    # register engine: validation, scoping, references, versions, approvals, guards, files
pnpm test:admin        # accounts, roles, departments, resets, deactivation (needs ADMIN_TEST_EMAIL and ADMIN_TEST_PASSWORD)
pnpm test:inventory    # stores, items, movements, material requests, counts, concurrency
pnpm test:invoices     # requisition to purchase order to receipt to invoice verification and Finance approval
```

Each suite signs in once per account and waits 10.5 seconds between sign-ins to respect authentication throttling.

## Latest verified results

- After department scoping changes: Prisma schema validation, client generation, typecheck, and production build passed.
- After department scoping changes: unauthenticated API boundary checks passed 6/6; the database health route returned HTTP 200.
- The department migration was applied to the local `fv_operations` database; read-only verification confirmed four records, four vehicle documents, and zero memberships in Operations. No real account mappings were changed.
- Production dependency audit: 0 critical, 0 high, 0 moderate, 0 low.
- The post-migration `GET /api/records` role matrix passed 13/13 roles, including the expected 403 for `SYSTEM_ADMIN`.
- Sign-in and sign-out: passed; the session was absent after sign-out.
- A fresh loopback-only PostgreSQL database was migrated through all seven migrations, then the department and project end-to-end suite passed 62/62. It covered role-plus-membership enforcement, multi-department users, executive read-only oversight, cross-department/guessed IDs, project validation and lifecycle, audit history, upload/replacement/download, cross-origin rejection, and access to all four existing Operations records and all four existing vehicle documents.
- The isolated database was a fresh copy target; source Operations records and document bytes were read-only during setup. Test database and document artifacts were removed after verification.
- The expanded suite passed **98/98** on a fresh loopback PostgreSQL test cluster migrated through all eight migrations. It exercised procurement approval/order/receipt, finance separation of duties/payment/reconciliation and CFO read-only scope, fleet work orders, HR leave approval, HSE corrective-action closure, validation, audit trails, cross-department IDs, and the original department/project/document cases.
- A production-build browser smoke test signed in to the isolated database, opened Procurement and Finance, submitted a finance request, and saw its generated reference and audit entry.
- Test writes and copied Operations files remained in the isolated test database and temporary directory; the source database was verified read-only before and after the suite.
- An earlier run applied all nine migrations to a fresh loopback-only database and passed **125/125** API end-to-end checks. Additional coverage verified task/diary/report/issue creation, validation, status lifecycles, audit history, department membership requirements, cross-department ID concealment, and executive read-only project oversight.
- A production-build browser smoke test used only an isolated test account and database to create a project task through the Tasks and Assignments page, then verified the saved detail and audit history.
- During the final integration run, the app's document-storage path was explicitly directed to the isolated test directory. No test uploads were left in the configured source document storage.
- The current production build passed TypeScript checking and `next build`. Its unauthenticated API boundary suite passed **7/7**, including `GET /api/dashboard` returning 401 without a session.
- A fresh loopback-only PostgreSQL cluster ran all nine migrations and the department/workflow API suite passed **129/129**. Added checks verified that Operations, Finance-only, executive read-all, and unassigned users receive only the dashboard categories and counts permitted by their roles and department scope. The isolated database and all test files were removed after the run; `fv_operations` was not modified.
- After Business Development leads were added, Prisma validation and client generation, TypeScript checking, and the production build passed. The unauthenticated suite passed **9/9**; a fresh loopback-only database migrated through all ten migrations passed **149/149** API checks, including lead validation, read/write permissions, department isolation, lifecycle transitions, concurrent edits, audit values, and scoped dashboard counts.
- An isolated upgrade fixture verified the business-lead migration grants both lead permissions to `OPS_BD_LEAD`, grants neither to `BOARD_EXECUTIVE`, and creates no memberships. A production-build browser test using an isolated account created a lead, edited its notes and status, and displayed the before/after audit history. The test services and files were left in place at the user's request.
- A private PostgreSQL custom archive was restored into a password-protected loopback cluster with `--no-owner --no-acl`. All 15 source and restored tables matched by count and hash; all four database-referenced files were present in the copied document directory and passed SHA-256 comparison. The three pending migrations succeeded on the restored copy. Follow-up comparisons confirmed selected original business, user, role-assignment, and membership rows remained unchanged, with two intended `OPS_BD_LEAD` lead grants and empty new lead/workflow tables. A second isolated restore used a recreated non-login owner role and preserved ownership and ACLs: all 15 tables and database, public-schema, and public-relation owners/ACLs matched. The operational database was read-only. The copies were not made under a coordinated write freeze; cluster-wide credentials, role memberships, other global privileges, and application configuration were not recovered or tested.
- After correcting notification and administration placeholder text, a non-incremental TypeScript check and static wording checks passed. The preserved test servers on ports 3030 and 3033 remained responsive.
- A separate production build and loopback browser session verified that Notifications and System administration each report that the feature is not available. The unauthenticated API suite passed **9/9** against that build.
- After fixing shared currency validation, a second separate production build passed and the fresh isolated department/workflow API suite passed **158/158**. The added cases verify exact persisted procurement and finance values including `0.29`, `1.1`, `1.15`, and `999999999999.99`, and reject excessive precision and values above the database limit. The earlier test-directory setup attempt failed safely before test accounts or business fixtures were created; the suite then passed after removing the newly created empty directory so the test itself could create it. The isolated test database, document files, and test server remain in place.
- The approval-note production build passed; a fresh loopback-only database passed **162/162** integration checks and the unauthenticated suite passed **9/9**. New checks cover note length, non-approval rejection, procurement approval audit, and trimmed finance rejection notes. In a production-build browser test, an isolated finance approver entered a note, approved an isolated payment, and saw the saved note in the audit history. The verification server, database, and documents remain in place.
- The supplier schema validated, the isolated production build passed, and a fresh isolated database with all 11 migrations passed **176/176** workflow and authorization checks and **11/11** unauthenticated checks. Supplier tests cover contact validation, permission and department isolation, creation, edits, deactivation, stale updates, and audit values. An isolated browser account created and edited a supplier and saw the before/after audit entry. The test server, database, and files remain in place.
- The purchase-order schema validated, a separate production build passed, and a fresh isolated database with 12 migrations passed **190/190** workflow and authorization checks and **13/13** unauthenticated checks. Order cases covered approved requisitions, active and department-scoped suppliers, line validation, duplicate submissions, invalid transitions, separation of approval and audit notes. An isolated browser account created a draft order and saw its line and audit history. The build preceded final informational UI wording changes. Delivery, receipt, invoice matching and finance handover tests remain outstanding.
- The order-variance migration and production build succeeded in isolation. The suite passed **201/201**, and unauthenticated checks passed **13/13**. Tests covered currency mismatch, the exact estimate boundary, release of cancelled commitments, cumulative over-estimate justification, creation audit, independent approval and rejection, and concurrent submissions; an isolated browser showed the estimate, justification and audit.
- After the final variance UI change, the production build passed and the isolated suite passed **205/205**, including legacy orders blocked and subsequently allowed on submission and approval as commitments change.
- A fresh isolated database migrated through all 14 migrations; the delivery build passed, the expanded suite passed **216/216**, and unauthenticated checks passed **15/15**. Tests cover order approval, management permission, invalid dates, concurrent duplicates, rescheduling, version conflicts, arrival and audit. An isolated browser account scheduled a delivery and displayed its audit. The subsequent back-navigation reset was included in the goods-receipt build.
- A fresh isolated database migrated through all 15 migrations; the goods-receipt production build passed, the suite passed **227/227**, and unauthenticated checks passed **16/16**. Tests cover partial receipts, rejected goods, duplicate references and submissions, over-receipts, concurrent receipts, order-line scope and audit. An isolated browser account recorded a receipt and confirmed the remaining quantity updated. Receipt corrections, invoice matching and Finance handover are not yet implemented.
- A fresh isolated database migrated through all 16 migrations; the receipt-correction build passed, the suite passed **234/234**, and unauthenticated checks passed **17/17**. Tests cover permissions, creator separation, mandatory reason, over-acceptance, concurrent version conflicts and before/after audit. An isolated browser approver saved a correction and saw its audit. Invoice matching and Finance handover remain unimplemented.
- Fresh isolated databases migrated through all 17 migrations; the receipt-reversal production build passed, the suite passed **241/241**, and unauthenticated checks passed **17/17**. Tests covered line additions/removals, concurrent and duplicate reversals, replacement quantities and audit history. An isolated browser reversal updated the displayed balance. The reversal migration was applied only to isolated databases.
- The supplier-invoice schema validated and an isolated production build passed. A fresh loopback database migrated through all 18 migrations passed **251/251** integration checks and **18/18** unauthenticated checks. Added cases cover partial registration, exact totals, supplier-level duplicate numbers, concurrent quantity checks, currency and price holds, permission boundaries and audit. Registration-time observations are not verified matches; receipt changes, supporting documents, hold resolution, Finance handover and payment integration remain untested and unimplemented. No browser test of this panel was performed. The test database, files and server remain in place.
- The invoice-recalculation production build passed. A separate fresh isolated database migrated through the same 18 migrations passed **254/254** integration checks and **18/18** unauthenticated checks. Additional cases exercise receipt reversals that create invoice holds, replacement receipts that clear quantity discrepancies, and cumulative over-invoicing holding all affected invoices. Verification, invoice correction/cancellation, document support, hold resolution, handover and payment integration remain unimplemented; these results do not demonstrate reconciliation. Test services and files remain in place.

## Tests still required

- Confirm the proposed real-user-to-department mapping before assigning any real account; current membership count remains zero.
- Add broader browser-level checks for role-specific action visibility and every module's create/approval form.
- Verify uploads at the maximum supported size and one byte beyond the multipart request-body cap, using an isolated test server.
- Perform a fresh coordinated database-and-files backup and verify recovery of PostgreSQL roles, ownership, grants, and application configuration before operational migration. Rehearse Windows LAN deployment and application recovery before production use.
