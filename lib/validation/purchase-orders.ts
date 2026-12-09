import { isLeadId } from "@/lib/validation/business-leads";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
type Line = { description: string; unit: string; quantity: number; unitPrice: string; position: number };
export type OrderInput = { requestKey: string; requisitionId: string; supplierId: string; departmentId: string; currency: string; terms: string; varianceReason: string | null; lines: Line[] };
export function moneyCents(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}
export function orderTotalCents(lines: readonly { quantity: number; unitPrice: string }[]): bigint {
  return lines.reduce((total, line) => total + moneyCents(line.unitPrice) * BigInt(line.quantity), BigInt(0));
}
export function formatCents(amount: bigint): string {
  const cents = amount.toString().padStart(3, "0");
  return `${cents.slice(0, -2)}.${cents.slice(-2)}`;
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseOrder(value: unknown): Result<OrderInput> {
  if (!object(value) || Object.keys(value).some((key) => !["requestKey", "requisitionId", "supplierId", "departmentId", "currency", "terms", "varianceReason", "lines"].includes(key))) return { ok: false, error: "Invalid purchase order fields." };
  const { requestKey, requisitionId, supplierId, departmentId, currency, terms } = value;
  if ([requestKey, requisitionId, supplierId, departmentId].some((id) => typeof id !== "string" || !isLeadId(id))) return { ok: false, error: "Valid request, requisition, supplier and department IDs are required." };
  if (typeof requestKey !== "string" || typeof requisitionId !== "string" || typeof supplierId !== "string" || typeof departmentId !== "string") return { ok: false, error: "Invalid IDs." };
  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency)) return { ok: false, error: "A three-letter currency is required." };
  if (typeof terms !== "string" || !terms.trim() || terms.trim().length > 5000) return { ok: false, error: "Terms are required and must be at most 5000 characters." };
  if (value.varianceReason !== undefined && value.varianceReason !== null && (typeof value.varianceReason !== "string" || value.varianceReason.trim().length > 1000)) return { ok: false, error: "Variance justification must be text of at most 1000 characters." };
  const varianceReason = typeof value.varianceReason === "string" ? value.varianceReason.trim() || null : null;
  if (!Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 100) return { ok: false, error: "Provide between 1 and 100 order lines." };
  const lines: Line[] = [];
  let total = BigInt(0);
  for (const [index, raw] of value.lines.entries()) {
    if (!object(raw) || Object.keys(raw).some((key) => !["description", "unit", "quantity", "unitPrice"].includes(key)) ||
      typeof raw.description !== "string" || !raw.description.trim() || raw.description.trim().length > 200 ||
      typeof raw.unit !== "string" || !raw.unit.trim() || raw.unit.trim().length > 40 ||
      typeof raw.quantity !== "number" || !Number.isInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 1000000 ||
      typeof raw.unitPrice !== "string" || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw.unitPrice)) return { ok: false, error: `Order line ${index + 1} is invalid.` };
    const cents = moneyCents(raw.unitPrice);
    if (cents === BigInt(0)) return { ok: false, error: `Order line ${index + 1} must have a positive price.` };
    total += cents * BigInt(raw.quantity);
    if (total > BigInt("99999999999999")) return { ok: false, error: "Order total exceeds the supported amount." };
    lines.push({ description: raw.description.trim(), unit: raw.unit.trim(), quantity: raw.quantity, unitPrice: raw.unitPrice, position: index + 1 });
  }
  return { ok: true, value: { requestKey, requisitionId, supplierId, departmentId, currency: currency.toUpperCase(), terms: terms.trim(), varianceReason, lines } };
}
export const ORDER_TRANSITIONS = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: [], REJECTED: [], CANCELLED: [],
} as const;
export type OrderStatus = keyof typeof ORDER_TRANSITIONS;
export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && Object.hasOwn(ORDER_TRANSITIONS, value);
}
export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return (ORDER_TRANSITIONS[from] as readonly string[]).includes(to);
}
