import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { analyseRows, MAX_IMPORT_BYTES, parseSubmittedRows, readSheet, type RawRow } from "@/lib/inventory/import";
import { loadStoreItems, resolveStore } from "@/lib/inventory/import-context";
import { NO_STORE, requireInventory } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function summarise(rows: ReturnType<typeof analyseRows>) {
  const active = rows.filter((row) => row.status !== "skip");
  return {
    rows: rows.length,
    newItems: active.filter((row) => !row.itemId && row.status !== "error").length,
    changes: active.filter((row) => row.status !== "error" && row.change !== 0).length,
    unchanged: active.filter((row) => row.status !== "error" && row.change === 0 && row.itemId).length,
    warnings: active.filter((row) => row.status === "warning").length,
    errors: active.filter((row) => row.status === "error").length,
    skipped: rows.length - active.length,
  };
}

/**
 * Reads an uploaded sheet (multipart) or re-checks edited rows (JSON) and
 * returns the cleaned rows with the change each would make. Nothing is saved.
 */
export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;

    let locationId: unknown;
    let raw: RawRow[];
    let fileName = "sheet";
    let columns: { heading: string; field: string | null }[] | undefined;
    let sheetName: string | undefined;

    const type = request.headers.get("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const length = Number(request.headers.get("content-length") ?? 0);
      if (length > MAX_IMPORT_BYTES + 64 * 1024) return NextResponse.json({ error: "The file is larger than 5 MB." }, { status: 413 });
      const form = await request.formData();
      locationId = form.get("locationId");
      const store = await resolveStore(locationId, gate.access, "manage");
      if ("error" in store) return store.error;
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
      if (file.size > MAX_IMPORT_BYTES) return NextResponse.json({ error: "The file is larger than 5 MB." }, { status: 413 });
      fileName = file.name.slice(0, 120);
      const sheet = await readSheet(await file.arrayBuffer(), fileName);
      if ("error" in sheet) return NextResponse.json({ error: sheet.error }, { status: 400 });
      if (sheet.rows.length === 0) return NextResponse.json({ error: "The sheet has headings but no rows." }, { status: 400 });
      raw = sheet.rows;
      columns = sheet.columns;
      sheetName = sheet.sheetName;
      const { items, balances } = await loadStoreItems(prisma, store.location);
      const rows = analyseRows(raw, items, balances);
      return NextResponse.json({ fileName, sheetName, columns, store: store.location, rows, summary: summarise(rows) }, { headers: NO_STORE });
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "A valid request body is required." }, { status: 400 });
    }
    const store = await resolveStore(body.locationId, gate.access, "manage");
    if ("error" in store) return store.error;
    const parsed = parseSubmittedRows(body.rows);
    if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
    const { items, balances } = await loadStoreItems(prisma, store.location);
    const rows = analyseRows(parsed, items, balances);
    return NextResponse.json({ store: store.location, rows, summary: summarise(rows) }, { headers: NO_STORE });
  } catch (error) {
    console.error("Stock import preview failed.", error);
    return NextResponse.json({ error: "The sheet could not be checked." }, { status: 500 });
  }
}
