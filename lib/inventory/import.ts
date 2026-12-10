import "server-only";

import ExcelJS from "exceljs";
import { CATEGORIES, MAX_QUANTITY } from "./server";

/**
 * Stock import: reads a spreadsheet of what is physically in one store,
 * cleans it, matches rows to existing items and works out the ledger
 * adjustment needed to bring the system to the sheet.
 */

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export const FIELDS = ["code", "name", "unit", "category", "quantity", "reorderLevel", "unitCost"] as const;
export type Field = (typeof FIELDS)[number];
export type RawRow = { row: number } & Partial<Record<Field, string>>;

export const CATEGORY_LABELS: Record<string, string> = {
  CEMENT_AGGREGATES: "Cement and aggregates",
  STEEL: "Steel",
  BLOCKS_BRICKS: "Blocks and bricks",
  TIMBER: "Timber",
  PLUMBING: "Plumbing",
  ELECTRICAL: "Electrical",
  FINISHES: "Finishes",
  PPE: "PPE",
  TOOLS: "Tools",
  FUEL_LUBRICANTS: "Fuel and lubricants",
  CONSUMABLES: "Consumables",
  OTHER: "Other",
};

export const TEMPLATE_HEADERS: Record<Field, string> = {
  code: "Item code",
  name: "Item name",
  unit: "Unit",
  category: "Category",
  quantity: "Quantity in store",
  reorderLevel: "Reorder level",
  unitCost: "Unit cost (NGN)",
};

const HEADER_SYNONYMS: Record<Field, string[]> = {
  code: ["item code", "code", "sku", "part no", "part number", "item no", "item number", "material code", "stock code", "item id"],
  name: ["item name", "item", "name", "description", "item description", "material", "material name", "materials", "product", "particulars", "items"],
  unit: ["unit", "units", "uom", "unit of measure", "unit of measurement", "measure"],
  category: ["category", "type", "group", "class", "item type", "material type"],
  quantity: ["quantity in store", "quantity", "qty", "stock", "balance", "on hand", "qty on hand", "quantity on hand", "closing stock", "closing balance", "stock balance", "available", "qty in store", "physical count", "count", "current stock", "stock level", "in stock"],
  reorderLevel: ["reorder level", "reorder", "re-order level", "minimum", "min", "min stock", "minimum stock", "reorder point"],
  unitCost: ["unit cost (ngn)", "unit cost", "cost", "unit price", "price", "rate", "cost price"],
};

const normaliseHeader = (value: string) => value.toLowerCase().replace(/[_.:#*]+/g, " ").replace(/\s+/g, " ").trim();

const UNIT_SYNONYMS: Record<string, string> = {
  pc: "pcs", pcs: "pcs", piece: "pcs", pieces: "pcs", nos: "pcs", no: "pcs", number: "pcs", numbers: "pcs", ea: "pcs", each: "pcs", unit: "pcs", units: "pcs", qty: "pcs",
  bag: "bag", bags: "bag",
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  t: "tonne", ton: "tonne", tons: "tonne", tonne: "tonne", tonnes: "tonne",
  l: "litre", lt: "litre", ltr: "litre", ltrs: "litre", litre: "litre", litres: "litre", liter: "litre", liters: "litre",
  m: "m", mtr: "m", mtrs: "m", metre: "m", metres: "m", meter: "m", meters: "m",
  length: "length", lengths: "length", roll: "roll", rolls: "roll", box: "box", boxes: "box", carton: "carton", cartons: "carton",
  drum: "drum", drums: "drum", pair: "pair", pairs: "pair", set: "set", sets: "set", sheet: "sheet", sheets: "sheet",
  bundle: "bundle", bundles: "bundle", trip: "trip", trips: "trip", gallon: "gallon", gallons: "gallon", pack: "pack", packs: "pack",
  bucket: "bucket", buckets: "bucket", tin: "tin", tins: "tin", coil: "coil", coils: "coil", sqm: "sqm", m2: "sqm",
};

const CATEGORY_KEYWORDS: [string, RegExp][] = [
  ["CEMENT_AGGREGATES", /\b(cement|sand|granite|gravel|aggregate|stone dust|laterite|chipping)/],
  ["STEEL", /\b(rod|rebar|iron|steel|binding wire|brc|mesh|angle iron|channel|i-beam|beam|pipe steel)/],
  ["BLOCKS_BRICKS", /\b(block|brick|interlock|kerb)/],
  ["TIMBER", /\b(wood|plank|timber|plywood|board|batten|marine board|hardwood|softwood)/],
  ["PLUMBING", /\b(pvc|pipe|tap|valve|elbow|tee|fitting|sink|wc|cistern|plumb|gate valve|union)/],
  ["ELECTRICAL", /\b(cable|socket|switch|bulb|breaker|conduit|lamp|led|fuse|distribution board|wire)/],
  ["FINISHES", /\b(paint|tile|pop|putty|emulsion|gloss|screed|grout|primer|plaster)/],
  ["PPE", /\b(helmet|boot|glove|vest|goggle|harness|ear plug|nose mask|face mask|coverall|reflective)/],
  ["TOOLS", /\b(hammer|shovel|wheelbarrow|drill|spanner|tool|trowel|spirit level|pliers|cutter|saw|grinder)/],
  ["FUEL_LUBRICANTS", /\b(diesel|petrol|fuel|engine oil|grease|lubricant|hydraulic oil|ago|pms)/],
  ["CONSUMABLES", /\b(nail|screw|bolt|nut|washer|tape|blade|disc|electrode|sealant|silicone|glue|consumable)/],
];

const CODE = /^[A-Z0-9][A-Z0-9._/-]{0,39}$/;
const MONEY = /^\d{1,12}(?:\.\d{1,2})?$/;

export const nameKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map((part) => part.text).join("");
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("error" in value) return "";
  }
  return "";
}

/** Matches spreadsheet headings to import fields. */
export function mapHeaders(headings: string[]): Map<number, Field> {
  const mapping = new Map<number, Field>();
  const used = new Set<Field>();
  // Exact synonyms first, then headings that contain a synonym.
  for (const exact of [true, false]) {
    headings.forEach((heading, index) => {
      if (mapping.has(index)) return;
      const normal = normaliseHeader(heading);
      if (!normal) return;
      for (const field of FIELDS) {
        if (used.has(field)) continue;
        const hit = HEADER_SYNONYMS[field].some((synonym) => (exact ? normal === synonym : normal.includes(synonym) && synonym.length > 2));
        if (hit) {
          mapping.set(index, field);
          used.add(field);
          return;
        }
      }
    });
  }
  return mapping;
}

export type ParsedSheet = { rows: RawRow[]; columns: { heading: string; field: Field | null }[]; sheetName: string } | { error: string };

/** Reads the first worksheet with a recognisable heading row. */
export async function readSheet(buffer: ArrayBuffer, fileName: string): Promise<ParsedSheet> {
  const workbook = new ExcelJS.Workbook();
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".csv")) {
      const { Readable } = await import("node:stream");
      await workbook.csv.read(Readable.from(Buffer.from(buffer)));
    } else if (lower.endsWith(".xlsx")) {
      await workbook.xlsx.load(buffer);
    } else {
      return { error: "Upload an Excel workbook (.xlsx) or a CSV file. Older .xls files must be saved as .xlsx first." };
    }
  } catch {
    return { error: "The file could not be read. Check that it is a valid .xlsx or .csv file." };
  }

  for (const sheet of workbook.worksheets) {
    if (sheet.state === "hidden" || sheet.state === "veryHidden") continue;
    let headerRow = 0;
    let mapping = new Map<number, Field>();
    let headings: string[] = [];
    const lastScan = Math.min(sheet.rowCount, 15);
    for (let r = 1; r <= lastScan; r++) {
      const row = sheet.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= Math.max(row.cellCount, 1); c++) cells.push(cellText(row.getCell(c).value).trim());
      const candidate = mapHeaders(cells);
      const fields = new Set(candidate.values());
      if ((fields.has("name") || fields.has("code")) && fields.has("quantity") && candidate.size > mapping.size) {
        headerRow = r;
        mapping = candidate;
        headings = cells;
      }
    }
    if (!headerRow) continue;

    const rows: RawRow[] = [];
    for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const raw: RawRow = { row: r };
      let filled = false;
      for (const [index, field] of mapping) {
        const value = cellText(row.getCell(index + 1).value).replace(/\s+/g, " ").trim();
        if (value) {
          raw[field] = value.slice(0, 300);
          filled = true;
        }
      }
      if (!filled) continue;
      // Total lines at the foot of a sheet are not items.
      if (!raw.code && /^(total|grand total|sub ?total)\b/i.test(raw.name ?? "")) continue;
      rows.push(raw);
      if (rows.length > MAX_IMPORT_ROWS) return { error: `The sheet has more than ${MAX_IMPORT_ROWS} rows. Split it into smaller files.` };
    }
    return {
      rows,
      sheetName: sheet.name,
      columns: headings.map((heading, index) => ({ heading, field: mapping.get(index) ?? null })).filter((column) => column.heading),
    };
  }
  return { error: "No heading row was found. The sheet needs a column for the item name or code, and a column for the quantity." };
}

export type ExistingItem = {
  id: string; code: string; name: string; unit: string; category: string; reorderLevel: number; unitCost: string | null; active: boolean;
};

export type PreviewRow = {
  row: number;
  input: Partial<Record<Field, string>>;
  code: string;
  name: string;
  unit: string;
  category: string;
  quantity: number | null;
  reorderLevel: number | null;
  unitCost: string | null;
  itemId: string | null;
  onHand: number;
  change: number;
  updates: string[];
  status: "ready" | "warning" | "error" | "skip";
  issues: string[];
};

function cleanUnit(value: string | undefined): string | null {
  if (!value) return null;
  const key = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return UNIT_SYNONYMS[key] ?? value.toLowerCase().slice(0, 20);
}

function cleanCategory(value: string | undefined, name: string): { category: string; inferred: boolean; unknown: boolean } {
  if (value) {
    const normal = value.toUpperCase().replace(/[^A-Z]+/g, "_").replace(/^_|_$/g, "");
    if ((CATEGORIES as readonly string[]).includes(normal)) return { category: normal, inferred: false, unknown: false };
    const byLabel = Object.entries(CATEGORY_LABELS).find(([, label]) => nameKey(label) === nameKey(value));
    if (byLabel) return { category: byLabel[0], inferred: false, unknown: false };
    const byKeyword = CATEGORY_KEYWORDS.find(([, pattern]) => pattern.test(value.toLowerCase()));
    if (byKeyword) return { category: byKeyword[0], inferred: false, unknown: false };
  }
  const fromName = CATEGORY_KEYWORDS.find(([, pattern]) => pattern.test(name.toLowerCase()));
  return { category: fromName?.[0] ?? "OTHER", inferred: true, unknown: Boolean(value) };
}

function cleanWhole(value: string | undefined, label: string, issues: string[], warnings: string[]): number | null {
  if (value === undefined || value === "") return null;
  const match = value.replace(/,/g, "").match(/^\s*(-?\d+(?:\.\d+)?)\s*(.*)$/);
  if (!match) {
    issues.push(`${label} "${value}" is not a number.`);
    return null;
  }
  const number = Number(match[1]);
  if (match[2]) warnings.push(`${label} "${value}" read as ${number}.`);
  if (number < 0) {
    issues.push(`${label} cannot be negative.`);
    return null;
  }
  if (!Number.isInteger(number)) {
    issues.push(`${label} ${number} must be a whole number. Round it, or count in a smaller unit.`);
    return null;
  }
  if (number > MAX_QUANTITY) {
    issues.push(`${label} is larger than ${MAX_QUANTITY.toLocaleString("en-GB")}.`);
    return null;
  }
  return number;
}

/**
 * Cleans and validates every row, matches it to existing items and works out
 * the change against the store's current balance.
 */
export function analyseRows(rows: RawRow[], items: ExistingItem[], balances: Map<string, number>): PreviewRow[] {
  const byCode = new Map(items.map((item) => [item.code, item]));
  const byName = new Map<string, ExistingItem>();
  for (const item of items) if (!byName.has(nameKey(item.name))) byName.set(nameKey(item.name), item);

  const usedCodes = new Set(items.map((item) => item.code));
  const seen = new Map<string, number>();
  let generated = 0;
  const nextCode = () => {
    let code: string;
    do {
      generated += 1;
      code = `ITM-${String(items.length + generated).padStart(4, "0")}`;
    } while (usedCodes.has(code));
    usedCodes.add(code);
    return code;
  };

  return rows.map((raw) => {
    const issues: string[] = [];
    const warnings: string[] = [];
    const input: Partial<Record<Field, string>> = {};
    for (const field of FIELDS) if (raw[field] !== undefined) input[field] = raw[field];

    const name = (raw.name ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    let code = (raw.code ?? "").toUpperCase().replace(/\s+/g, "-").replace(/[^A-Z0-9._/-]/g, "").slice(0, 40);
    if (raw.code && !code) warnings.push(`Item code "${raw.code}" had no usable characters and was ignored.`);

    const quantityText = raw.quantity ?? "";
    if (!quantityText && !name && !code) {
      return { row: raw.row, input, code, name, unit: "", category: "OTHER", quantity: null, reorderLevel: null, unitCost: null, itemId: null, onHand: 0, change: 0, updates: [], status: "skip", issues: ["Empty row."] };
    }

    let item = code ? byCode.get(code) : undefined;
    if (!item && name) item = byName.get(nameKey(name));
    if (item && code && item.code !== code && byCode.get(code) === undefined && raw.code) {
      warnings.push(`Matched to ${item.code} by name. The sheet code ${code} is not used.`);
    }
    if (item) code = item.code;
    else if (!code) {
      if (!name) issues.push("Item name is missing.");
      else code = nextCode();
    } else if (!CODE.test(code)) issues.push(`Item code ${code} must start with a letter or digit.`);
    if (!item && !name) issues.push("Item name is missing.");

    const quantity = cleanWhole(raw.quantity, "Quantity", issues, warnings);
    if (raw.quantity === undefined || raw.quantity === "") {
      return {
        row: raw.row, input, code, name: item?.name ?? name, unit: item?.unit ?? "", category: item?.category ?? "OTHER",
        quantity: null, reorderLevel: null, unitCost: null, itemId: item?.id ?? null, onHand: item ? (balances.get(item.id) ?? 0) : 0,
        change: 0, updates: [], status: "skip", issues: ["No quantity, so this row is skipped."],
      };
    }
    const reorderLevel = cleanWhole(raw.reorderLevel, "Reorder level", issues, warnings);

    let unitCost: string | null = null;
    if (raw.unitCost) {
      const money = raw.unitCost.replace(/[₦,\s]|NGN|N(?=\d)/gi, "");
      if (MONEY.test(money)) unitCost = money;
      else warnings.push(`Unit cost "${raw.unitCost}" was not understood and is ignored.`);
    }

    let unit = cleanUnit(raw.unit);
    if (item) {
      if (unit && unit !== item.unit && unit !== cleanUnit(item.unit)) warnings.push(`Sheet unit is ${unit}, the system unit is ${item.unit}. The quantity is taken as ${item.unit}.`);
      unit = item.unit;
    } else if (!unit) {
      unit = "pcs";
      warnings.push("No unit given, so pcs is used.");
    }

    let category: string;
    if (item) category = item.category;
    else {
      const cleaned = cleanCategory(raw.category, name);
      category = cleaned.category;
      if (cleaned.unknown) warnings.push(`Category "${raw.category}" was not recognised, so ${CATEGORY_LABELS[category]} is used.`);
    }

    const key = item?.id ?? `new:${nameKey(name)}`;
    const firstRow = seen.get(key) ?? (code ? seen.get(`code:${code}`) : undefined);
    if (firstRow !== undefined) issues.push(`Same item as row ${firstRow}. Combine the two rows or remove one.`);
    else {
      seen.set(key, raw.row);
      if (code) seen.set(`code:${code}`, raw.row);
    }

    const onHand = item ? (balances.get(item.id) ?? 0) : 0;
    const change = quantity === null ? 0 : quantity - onHand;
    const updates: string[] = [];
    if (item) {
      if (!item.active) warnings.push(`${item.code} is archived. Importing will make it active again.`);
      if (reorderLevel !== null && reorderLevel !== item.reorderLevel) updates.push(`Reorder level ${item.reorderLevel} to ${reorderLevel}`);
      if (unitCost !== null && unitCost !== item.unitCost && Number(unitCost) !== Number(item.unitCost ?? NaN)) updates.push(`Unit cost ${item.unitCost ?? "none"} to ${unitCost}`);
    }

    const status: PreviewRow["status"] = issues.length ? "error" : warnings.length ? "warning" : "ready";
    return {
      row: raw.row, input, code, name: item?.name ?? name, unit, category, quantity, reorderLevel, unitCost,
      itemId: item?.id ?? null, onHand, change, updates, status, issues: [...issues, ...warnings],
    };
  });
}

/** Turns client-submitted rows back into raw rows, ignoring anything unexpected. */
export function parseSubmittedRows(value: unknown): RawRow[] | string {
  if (!Array.isArray(value) || value.length === 0) return "There are no rows to import.";
  if (value.length > MAX_IMPORT_ROWS) return `Import at most ${MAX_IMPORT_ROWS} rows at a time.`;
  const rows: RawRow[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return "Each row must be an object.";
    const record = entry as Record<string, unknown>;
    if (typeof record.row !== "number" || !Number.isSafeInteger(record.row) || record.row < 1) return "Each row needs its sheet row number.";
    const raw: RawRow = { row: record.row };
    for (const field of FIELDS) {
      const cell = record[field];
      if (cell === undefined || cell === null || cell === "") continue;
      if (typeof cell !== "string" && typeof cell !== "number") return `Row ${record.row}: ${field} must be text.`;
      raw[field] = String(cell).replace(/\s+/g, " ").trim().slice(0, 300);
    }
    rows.push(raw);
  }
  return rows;
}

/** A workbook listing every item in the department with its balance at one store. */
export async function buildTemplate(
  storeName: string,
  items: ExistingItem[],
  balances: Map<string, number>,
): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Frontera Verde Operations";
  const sheet = workbook.addWorksheet("Stock", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = FIELDS.map((field) => ({
    header: TEMPLATE_HEADERS[field],
    key: field,
    width: field === "name" ? 40 : field === "category" ? 24 : 16,
  }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF001F9E" } };
  header.height = 22;

  for (const item of [...items].filter((entry) => entry.active).sort((a, b) => a.name.localeCompare(b.name))) {
    sheet.addRow({
      code: item.code,
      name: item.name,
      unit: item.unit,
      category: CATEGORY_LABELS[item.category] ?? item.category,
      quantity: balances.get(item.id) ?? 0,
      reorderLevel: item.reorderLevel,
      unitCost: item.unitCost === null ? null : Number(item.unitCost),
    });
  }
  const lastRow = Math.max(sheet.rowCount, 2) + 500;
  const categoryList = `"${Object.values(CATEGORY_LABELS).join(",")}"`;
  for (let r = 2; r <= lastRow; r++) {
    sheet.getCell(`D${r}`).dataValidation = { type: "list", allowBlank: true, formulae: [categoryList] };
    sheet.getCell(`E${r}`).dataValidation = { type: "whole", operator: "greaterThanOrEqual", allowBlank: true, formulae: [0], showErrorMessage: true, error: "Enter a whole number of zero or more." };
  }

  const notes = workbook.addWorksheet("How to use");
  notes.getColumn(1).width = 110;
  [
    `Stock sheet for ${storeName}.`,
    "Enter what is physically in this store now in Quantity in store. The system posts only the difference.",
    "Add new items on new rows. Leave Item code blank and a code is created for you.",
    "Rows with no quantity are skipped. Use whole numbers only.",
    "Upload the file on Inventory and Stores, Stock Overview, Import from Excel. You can review every change before it is applied.",
  ].forEach((line) => notes.addRow([line]));

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

