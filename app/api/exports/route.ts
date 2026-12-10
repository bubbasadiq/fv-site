import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fileResponse, toDocx, toXlsx } from "@/lib/exports/render";
import { ExportError, listExport, recordExport } from "@/lib/exports/sources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Downloads a list as Excel (format=xlsx) or one record as Word (format=docx).
 * The data comes from the same API the page uses, as the signed-in user.
 */
export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const params = new URL(request.url).searchParams;
    const source = params.get("source") ?? "";
    const format = params.get("format");

    if (format === "xlsx") {
      const result = await listExport(source, params, request);
      return fileResponse(await toXlsx(result.sheets, session.user.name), result.name, "xlsx");
    }
    if (format === "docx") {
      const result = await recordExport(source, params, request);
      const bytes = await toDocx({ ...result, downloadedBy: session.user.name });
      await prisma.auditEvent.create({
        data: {
          entityType: result.entity.type,
          entityId: result.entity.id,
          action: "DOWNLOAD_DOCUMENT",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Downloaded ${result.reference} as a Word document`,
          changes: { format: "docx" },
        },
      });
      return fileResponse(bytes, result.name, "docx");
    }
    return NextResponse.json({ error: "Choose Excel (xlsx) or Word (docx)." }, { status: 400 });
  } catch (error) {
    if (error instanceof ExportError) return error.response;
    console.error("Download failed.", error);
    return NextResponse.json({ error: "The download could not be prepared." }, { status: 500 });
  }
}
