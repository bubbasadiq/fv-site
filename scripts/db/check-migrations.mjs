// Release check: proves prisma/migrations produces exactly the database that
// prisma/schema.prisma describes, using Prisma's own engine (no downloads).
//
//   CHECK_DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/postgres pnpm db:check
//
// CHECK_DATABASE_URL must point at a scratch PostgreSQL server where the user
// can create databases. Two temporary databases are created and dropped.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { bindMigrationAwareSqlAdapterFactory } from "@prisma/driver-adapter-utils";
import { SchemaEngine } from "@prisma/schema-engine-wasm";

const root = process.cwd();
const base = path.join(root, "prisma", "migrations");
const schemaPath = path.join(root, "prisma", "schema.prisma");
const schema = readFileSync(schemaPath, "utf8");
const serverUrl = process.env.CHECK_DATABASE_URL;
if (!serverUrl) {
  console.error("Set CHECK_DATABASE_URL to a scratch PostgreSQL server.");
  process.exit(2);
}
const suffix = Date.now().toString(36);
const names = { migrated: `fv_check_migrated_${suffix}`, expected: `fv_check_expected_${suffix}` };
const urlFor = (name) => { const url = new URL(serverUrl); url.pathname = `/${name}`; return url.toString(); };
const filters = { externalTables: [], externalEnums: [] };

async function engineFor(url) {
  const adapter = bindMigrationAwareSqlAdapterFactory(new PrismaPg({ connectionString: url }));
  return SchemaEngine.new({ datamodels: [[schemaPath, schema]] }, () => {}, adapter);
}

const STRUCTURE = `
SELECT 'COL ' || table_name || '.' || column_name || ' ' || data_type || coalesce('(' || character_maximum_length || ')', '') || coalesce('(' || numeric_precision || ',' || numeric_scale || ')', '') || ' ' || is_nullable || ' ' || coalesce(column_default, '-') AS line
FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
UNION ALL SELECT 'IDX ' || indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
UNION ALL SELECT 'FK ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace
UNION ALL SELECT 'ENUM ' || t.typname || ' ' || string_agg(e.enumlabel, ',' ORDER BY e.enumlabel) FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY t.typname
ORDER BY 1`;

async function structure(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(STRUCTURE)).rows.map((row) => row.line.trimEnd());
  } finally {
    await client.end();
  }
}

const admin = new pg.Client({ connectionString: serverUrl });
await admin.connect();
let exitCode = 0;
try {
  for (const name of Object.values(names)) await admin.query(`CREATE DATABASE "${name}"`);

  const migrationDirectories = readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    .map((name) => ({ path: name, migrationFile: { path: "migration.sql", content: { tag: "ok", value: readFileSync(path.join(base, name, "migration.sql"), "utf8") } } }));
  const migrationsList = { baseDir: base, lockfile: { path: "migration_lock.toml", content: readFileSync(path.join(base, "migration_lock.toml"), "utf8") }, shadowDbInitScript: "", migrationDirectories };

  const migrated = await engineFor(urlFor(names.migrated));
  const applied = await migrated.applyMigrations({ migrationsList, filters });
  console.log(`Applied ${applied.appliedMigrationNames.length} migrations with Prisma's migration engine.`);
  const rerun = await migrated.applyMigrations({ migrationsList, filters });
  if (rerun.appliedMigrationNames.length) throw new Error("Migrations were applied twice.");

  const expected = await engineFor(urlFor(names.expected));
  const script = await expected.diff({ from: { tag: "empty" }, to: { tag: "schemaDatamodel", files: [{ path: schemaPath, content: schema }] }, script: true, exitCode: null, filters });
  const client = new pg.Client({ connectionString: urlFor(names.expected) });
  await client.connect();
  await client.query(script.stdout);
  await client.end();

  const [left, right] = await Promise.all([structure(urlFor(names.migrated)), structure(urlFor(names.expected))]);
  const onlyMigrated = left.filter((line) => !right.includes(line));
  const onlySchema = right.filter((line) => !left.includes(line));
  if (onlyMigrated.length || onlySchema.length) {
    exitCode = 1;
    console.error("Drift between migrations and schema.prisma:");
    for (const line of onlyMigrated) console.error(`  migrations only: ${line}`);
    for (const line of onlySchema) console.error(`  schema only:     ${line}`);
  } else {
    console.log(`No drift: ${left.length} columns, indexes, foreign keys and enums match schema.prisma.`);
  }
} catch (error) {
  exitCode = 1;
  console.error("Migration check failed:", error.message);
} finally {
  for (const name of Object.values(names)) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => {});
  await admin.end();
}
process.exit(exitCode);
