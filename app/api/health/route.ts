import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness and readiness for monitoring and the reverse proxy. Reports only
 * pass or fail per dependency, never configuration values.
 */
export async function GET() {
  const checks: Record<string, "ok" | "error"> = { database: "error", storage: "error", migrations: "error" };
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
    // The newest table must exist, which proves migrations reached this release.
    await prisma.$queryRaw`SELECT 1 FROM "StockMovement" LIMIT 1`;
    checks.migrations = "ok";
  } catch {
    // Left as error.
  }
  try {
    const storage = process.env.FV_DOCUMENT_STORAGE_PATH;
    if (storage) {
      await access(storage, constants.R_OK | constants.W_OK);
      checks.storage = "ok";
    }
  } catch {
    // Left as error.
  }
  const healthy = Object.values(checks).every((value) => value === "ok");
  return NextResponse.json(
    { status: healthy ? "ok" : "error", checks },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
