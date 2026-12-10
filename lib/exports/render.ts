import "server-only";

import ExcelJS from "exceljs";
import {
  AlignmentType, BorderStyle, Document, Footer, Header, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} from "docx";
import { NextResponse } from "next/server";

export type Cell = string | number | null;
export type Column = { header: string; width?: number; kind?: "number" | "money" | "date" | "text" };
export type SheetSpec = { name: string; columns: Column[]; rows: Cell[][] };

const NAVY = "001F9E";
const COMPANY = "Frontera Verde Nigeria";

export const safeName = (value: string) => value.replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "export";
const stamp = () => new Date().toISOString().slice(0, 10);
const lagos = (value: Date) =>
  value.toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Workbook with one sheet per spec: navy header row, frozen, filterable. */
export async function toXlsx(sheets: SheetSpec[], downloadedBy: string): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = COMPANY;
  workbook.created = new Date();
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(safeName(spec.name).slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = spec.columns.map((column) => ({
      header: column.header,
      width: column.width ?? Math.min(Math.max(column.header.length + 4, column.kind === "text" ? 22 : 14), 48),
      style: column.kind === "money" ? { numFmt: "#,##0.00" } : column.kind === "number" ? { numFmt: "#,##0" } : column.kind === "date" ? { numFmt: "dd mmm yyyy" } : {},
    }));
    for (const row of spec.rows) {
      sheet.addRow(row.map((value, index) => {
        const kind = spec.columns[index]?.kind;
        if (value === null || value === "") return null;
        if ((kind === "money" || kind === "number") && typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);
        if (kind === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return new Date(`${value.slice(0, 10)}T00:00:00Z`);
        return value;
      }));
    }
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${NAVY}` } };
    header.alignment = { vertical: "middle", wrapText: true };
    header.height = 24;
    if (spec.columns.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: spec.columns.length } };
    sheet.eachRow((row, index) => { if (index > 1) row.alignment = { vertical: "top", wrapText: true }; });
  }
  const about = workbook.addWorksheet("About");
  about.getColumn(1).width = 90;
  about.addRow([COMPANY]).font = { bold: true, size: 13 };
  about.addRow([`Downloaded by ${downloadedBy} on ${lagos(new Date())} (Lagos time).`]);
  about.addRow(["This is a copy. The live record is in the Frontera Verde operations workspace."]);
  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

export type DocSection =
  | { heading: string; fields: [string, string][] }
  | { heading: string; table: { headers: string[]; rows: string[][]; widths?: number[]; totals?: string[] } }
  | { heading: string; text: string };

const border = { style: BorderStyle.SINGLE, size: 4, color: "DFE5EE" };
const borders = { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border };

function cell(text: string, options: { bold?: boolean; fill?: string; color?: string; width?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}) {
  return new TableCell({
    width: options.width ? { size: options.width, type: WidthType.PERCENTAGE } : undefined,
    shading: options.fill ? { type: ShadingType.CLEAR, color: "auto", fill: options.fill } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: text.split("\n").map((line) => new Paragraph({
      alignment: options.align,
      children: [new TextRun({ text: line, bold: options.bold, color: options.color, size: 19 })],
    })),
  });
}

/** A Word document for one record: header, details, sections and footer. */
export async function toDocx(input: {
  title: string;
  reference: string;
  status: string;
  fields: [string, string][];
  sections?: DocSection[];
  signatures?: string[];
  downloadedBy: string;
}): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: input.title, bold: true, size: 34, color: "172033" })] }),
    new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: `${input.reference}, ${input.status}`, size: 20, color: "667085" })] }),
  ];
  const fieldTable = (rows: [string, string][]) => new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders,
    rows: rows.map(([label, value]) => new TableRow({ children: [cell(label, { bold: true, fill: "F4F6FA", width: 32 }), cell(value || "Not set", { width: 68 })] })),
  });
  if (input.fields.length) children.push(fieldTable(input.fields));

  for (const section of input.sections ?? []) {
    children.push(new Paragraph({ spacing: { before: 320, after: 120 }, children: [new TextRun({ text: section.heading, bold: true, size: 24, color: NAVY })] }));
    if ("fields" in section) children.push(fieldTable(section.fields));
    else if ("text" in section) {
      for (const line of section.text.split("\n")) children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: line, size: 20 })] }));
    } else {
      const { headers, rows, widths, totals } = section.table;
      const width = (index: number) => widths?.[index];
      const numeric = (index: number) => rows.length > 0 && rows.every((row) => /^[A-Z]{0,3}\s?[\d,.-]+$/.test(row[index] ?? "") || !row[index]);
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders,
        rows: [
          new TableRow({ tableHeader: true, children: headers.map((header, index) => cell(header, { bold: true, fill: NAVY, color: "FFFFFF", width: width(index) })) }),
          ...rows.map((row) => new TableRow({ children: row.map((value, index) => cell(value, { width: width(index), align: numeric(index) ? AlignmentType.RIGHT : undefined })) })),
          ...(totals ? [new TableRow({ children: totals.map((value, index) => cell(value, { bold: true, fill: "F4F6FA", width: width(index), align: numeric(index) ? AlignmentType.RIGHT : undefined })) })] : []),
        ],
      }));
    }
  }

  if (input.signatures?.length) {
    children.push(new Paragraph({ spacing: { before: 480, after: 120 }, children: [] }));
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } },
      rows: [new TableRow({
        children: input.signatures.map((role) => new TableCell({
          width: { size: Math.floor(100 / input.signatures!.length), type: WidthType.PERCENTAGE },
          margins: { left: 100, right: 300 },
          children: [
            new Paragraph({ spacing: { before: 400 }, border: { top: { style: BorderStyle.SINGLE, size: 6, color: "172033", space: 4 } }, children: [new TextRun({ text: role, bold: true, size: 18 })] }),
            new Paragraph({ children: [new TextRun({ text: "Name, signature and date", size: 16, color: "667085" })] }),
          ],
        })),
      })],
    }));
  }

  const document = new Document({
    creator: COMPANY,
    title: `${input.reference} ${input.title}`,
    styles: { default: { document: { run: { font: "Arial", size: 20 } } } },
    sections: [{
      properties: { page: { margin: { top: 1100, bottom: 1100, left: 1100, right: 1100 } } },
      headers: {
        default: new Header({ children: [new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: NAVY, space: 6 } },
          children: [new TextRun({ text: "FRONTERA VERDE", bold: true, size: 22, color: NAVY }), new TextRun({ text: "   Nigeria", size: 18, color: "667085" })],
        })] }),
      },
      footers: {
        default: new Footer({ children: [new Paragraph({
          alignment: AlignmentType.LEFT,
          children: [new TextRun({ text: `Downloaded by ${input.downloadedBy} on ${lagos(new Date())}. The live record is in the operations workspace.`, size: 16, color: "667085" })],
        })] }),
      },
      children,
    }],
  });
  return Packer.toBuffer(document);
}

export function fileResponse(bytes: ArrayBuffer | Buffer, name: string, kind: "xlsx" | "docx") {
  const fileName = `${safeName(name)} ${stamp()}.${kind}`;
  return new NextResponse(new Uint8Array(bytes as ArrayBuffer), {
    headers: {
      "Content-Type": kind === "xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const fmtDate = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 10) : null);
export const fmtWhen = (value: unknown) => (typeof value === "string" && value ? lagos(new Date(value)) : "");
export const human = (value: unknown) => {
  if (typeof value !== "string" || !value) return "";
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const money = (value: unknown, currency?: string | null) =>
  value === null || value === undefined || value === "" ? "" : `${currency ? `${currency} ` : ""}${Number(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
