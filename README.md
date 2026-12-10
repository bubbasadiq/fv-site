# Frontera Verde Operations

The internal operating workspace for Frontera Verde Nigeria. One authenticated application covers Business Development, Projects and Construction, Procurement, Inventory and Stores, HR, Logistics and Assets, HSE, and Documents, with role-based permissions and department-scoped data.

The application is an internal prototype. See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for what is complete and what is not.

## Stack

- Next.js 16 (App Router) and React 19
- PostgreSQL through Prisma 7 (`@prisma/adapter-pg`)
- Better Auth (email and password, self-registration disabled)
- Tailwind CSS 4
- Private document storage on the local filesystem

## Repository layout

```
app/
  page.tsx                 Server-side session check, renders the operations shell
  sign-in/                 Sign-in page
  api/                     Route handlers, one folder per resource
  generated/prisma/        Generated Prisma client (ignored, run pnpm db:generate)
components/
  operations-client.tsx    Shell: navigation, home dashboard, generic record pages
  workspaces/              One component per functional module
  ui/                      Shared UI primitives
lib/
  auth.ts                  Better Auth configuration
  prisma.ts                Prisma client singleton
  permissions.ts           Role permission checks
  department-access.ts     Department membership and scoping
  registers/               Register engine: page definitions, validation, access rules
  inventory/               Stock ledger services and material request rules
  validation/              Input validation and lifecycle rules per domain
  procurement/             Procurement business logic (invoice matching)
  storage/                 Private document storage and multipart handling
  admin.ts                 Administration helpers
prisma/
  schema.prisma            Data model
  migrations/              Ordered SQL migrations
  seed-rbac.cjs            Role and permission seed
scripts/
  db/                      First admin account, department assignment, RBAC inspection
  tests/                   Test accounts, API boundary, feature and integration suites
docs/                      Architecture, security, testing, deployment, user guide
```

Import application code through the `@/` alias, for example `import { prisma } from "@/lib/prisma"`.

## Deploying

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for a Linux server with nginx, HTTPS, systemd and backups. Run `pnpm db:check` against a scratch PostgreSQL server before releasing a schema change.

## Getting started

Requirements: Node.js 22 or later, Corepack with pnpm 12, and PostgreSQL 16 or later.

```
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env        # then fill in the values
pnpm db:generate
pnpm db:migrate              # only against a database you intend to migrate
pnpm db:create-admin         # first time only, with ADMIN_EMAIL and ADMIN_NAME set
pnpm db:seed-rbac            # first time only, with ADMIN_EMAIL set
pnpm dev
```

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build`, `pnpm start` | Production build and server |
| `pnpm typecheck` | TypeScript check |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:validate` | Validate the Prisma schema |
| `pnpm db:status` | Show pending migrations |
| `pnpm db:migrate` | Apply pending migrations |
| `pnpm db:check` | Prove migrations match `schema.prisma` (needs `CHECK_DATABASE_URL`, a scratch server) |
| `pnpm db:create-admin` | Create the first administrator on a new database |
| `pnpm db:seed-rbac` | Create roles and permissions and make the administrator a System Administrator |
| `pnpm test:unauth` | Unauthenticated API boundary checks |
| `pnpm test:records` | Records read permission matrix |
| `pnpm test:rbac` | Role permission matrix |
| `pnpm test:seed` | Local test accounts, one per role (localhost only) |
| `pnpm test:registers`, `test:admin`, `test:inventory`, `test:invoices` | Feature suites |
| `pnpm test:integration` | Full department and workflow suite on an isolated database |

Read [docs/TESTING.md](docs/TESTING.md) before running any test suite. The integration suite refuses to run against anything except a fresh loopback test database.

## Adding a page

Most pages are registers. Add a definition to `lib/registers/definitions.ts` with the module and page names used in the navigation, its fields, statuses, transitions and permission codes. The API, screen, validation, audit trail and attachments come from the engine. Write dedicated code only when a page needs logic the engine does not cover, as Inventory does.

## Working rules

- Never commit build output, `.env` files, test credentials or `*.local.*` files. `.gitignore` covers them.
- Every schema change ships as a new migration in `prisma/migrations`. Never edit an applied migration.
- Every write goes through a permission check, a department check, and an `AuditEvent` in the same transaction.
- Do not run migrations or the RBAC seed against the operational database without following [docs/DEPLOYMENT_WINDOWS.md](docs/DEPLOYMENT_WINDOWS.md).
