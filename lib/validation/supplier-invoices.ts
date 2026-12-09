import { isLeadId } from "@/lib/validation/business-leads";
import { moneyCents, orderTotalCents } from "@/lib/validation/purchase-orders";
import { parseCalendarDate } from "@/lib/validation/supplier-deliveries";

type InvoiceLine = { orderLineId: string; quantity: number; unitPrice: string };
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseSupplierInvoice(value: unknown) {
  if (!object(value) || Object.keys(value).some((key) => !["requestKey", "invoiceNumber", "invoiceDate", "currency", "amount", "lines"].includes(key)) ||
    typeof value.requestKey !== "string" || !isLeadId(value.requestKey) ||
    typeof value.invoiceNumber !== "string" || !value.invoiceNumber.trim() || value.invoiceNumber.trim().length > 100 ||
    typeof value.currency !== "string" || !/^[a-z]{3}$/i.test(value.currency) ||
    typeof value.amount !== "string" || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value.amount) ||
    !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 100) return null;
  const invoiceDate = parseCalendarDate(value.invoiceDate);
  if (!invoiceDate) return null;
  const invoiceNumber = value.invoiceNumber.trim().toUpperCase();
  if (invoiceNumber.length > 100) return null;
  const lines: InvoiceLine[] = [];
  const seen = new Set<string>();
  for (const line of value.lines) {
    if (!object(line) || Object.keys(line).some((key) => !["orderLineId", "quantity", "unitPrice"].includes(key)) ||
      typeof line.orderLineId !== "string" || !isLeadId(line.orderLineId) || seen.has(line.orderLineId) ||
      typeof line.quantity !== "number" || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000000 ||
      typeof line.unitPrice !== "string" || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(line.unitPrice) || moneyCents(line.unitPrice) === BigInt(0)) return null;
    seen.add(line.orderLineId);
    lines.push({ orderLineId: line.orderLineId, quantity: line.quantity, unitPrice: line.unitPrice });
  }
  const total = orderTotalCents(lines);
  if (total === BigInt(0) || total > BigInt("99999999999999") || total !== moneyCents(value.amount)) return null;
  return { requestKey: value.requestKey, invoiceNumber, invoiceDate, currency: value.currency.toUpperCase(), amount: value.amount, lines };
}
