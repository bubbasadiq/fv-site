import "server-only";

import { CATEGORIES, optionalText, text } from "./server";

const CODE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;
const MONEY = /^\d{1,12}(?:\.\d{1,2})?$/;

export type ItemInput = {
  code: string;
  name: string;
  category: string;
  unit: string;
  reorderLevel: number;
  unitCost: string | null;
  currency: string;
};

export function parseItem(body: Record<string, unknown>): ItemInput | string {
  const code = text(body.code, 40);
  if (!code || !CODE.test(code)) return "Item code must be 1 to 40 letters, digits, dots, dashes or slashes.";
  const name = text(body.name, 160);
  if (!name) return "Item name must be between 1 and 160 characters.";
  if (typeof body.category !== "string" || !(CATEGORIES as readonly string[]).includes(body.category)) return "Select a valid category.";
  const unit = text(body.unit, 20);
  if (!unit) return "Unit of measure is required (for example bag, tonne, piece).";
  const reorderLevel = body.reorderLevel === undefined || body.reorderLevel === "" ? 0 : body.reorderLevel;
  if (typeof reorderLevel !== "number" || !Number.isSafeInteger(reorderLevel) || reorderLevel < 0 || reorderLevel > 10_000_000) {
    return "Reorder level must be a whole number of zero or more.";
  }
  let unitCost: string | null = null;
  if (body.unitCost !== undefined && body.unitCost !== null && body.unitCost !== "") {
    const raw = String(body.unitCost).trim();
    if (!MONEY.test(raw)) return "Unit cost must be a non-negative amount with at most two decimal places.";
    unitCost = raw;
  }
  const currency = body.currency === undefined || body.currency === "" ? "NGN" : body.currency;
  if (typeof currency !== "string" || !["NGN", "USD", "EUR", "GBP"].includes(currency)) return "Currency must be NGN, USD, EUR or GBP.";
  return { code: code.toUpperCase(), name, category: body.category, unit: unit.toLowerCase(), reorderLevel, unitCost, currency };
}

export type LocationInput = { code: string; name: string; site: string | null };

export function parseLocation(body: Record<string, unknown>): LocationInput | string {
  const code = text(body.code, 30);
  if (!code || !CODE.test(code)) return "Store code must be 1 to 30 letters, digits, dots or dashes.";
  const name = text(body.name, 120);
  if (!name) return "Store name must be between 1 and 120 characters.";
  const site = optionalText(body.site, 160);
  if (!site.ok) return "Site must be 160 characters or fewer.";
  return { code: code.toUpperCase(), name, site: site.value };
}
