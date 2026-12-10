import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildTemplate } from "@/lib/inventory/import";
import { loadStoreItems, resolveStore } from "@/lib/inventory/import-context";
import { requireInventory } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Downloads the store's stock as a workbook that can be edited and imported again. */
export async function GET(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const locationId = new URL(request.url).searchParams.get("locationId");
    const store = await resolveStore(locationId, gate.access, "read");
    if ("error" in store) return store.error;
    const { items, balances } = await loadStoreItems(prisma, store.location);
    const workbook = await buildTemplate(store.location.name, items, balances);
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `Stock ${store.location.code} ${stamp}.xlsx`;
    return new NextResponse(new Uint8Array(workbook), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Stock sheet download failed.", error);
    return NextResponse.json({ error: "The stock sheet could not be prepared." }, { status: 500 });
  }
}
