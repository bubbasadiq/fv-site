import { isLeadId } from "@/lib/validation/business-leads";
import { parseCalendarDate } from "@/lib/validation/supplier-deliveries";

type ReceiptLine = { orderLineId: string; accepted: number; rejected: number; discrepancy: string | null };
export type ReceiptInput = { requestKey: string; reference: string; deliveryId: string; receivedDate: Date; lines: ReceiptLine[] };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseReceipt(value: unknown): ReceiptInput | null {
  if (!object(value) || Object.keys(value).some((key) => !["requestKey", "reference", "deliveryId", "receivedDate", "lines"].includes(key)) ||
    typeof value.requestKey !== "string" || !isLeadId(value.requestKey) || typeof value.deliveryId !== "string" || !isLeadId(value.deliveryId) ||
    typeof value.reference !== "string" || !value.reference.trim() || value.reference.trim().length > 100 ||
    !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 100) return null;
  const receivedDate = parseCalendarDate(value.receivedDate);
  if (!receivedDate) return null;
  const lines: ReceiptLine[] = [];
  const ids = new Set<string>();
  for (const line of value.lines) {
    if (!object(line) || Object.keys(line).some((key) => !["orderLineId", "accepted", "rejected", "discrepancy"].includes(key)) ||
      typeof line.orderLineId !== "string" || !isLeadId(line.orderLineId) || ids.has(line.orderLineId) ||
      typeof line.accepted !== "number" || !Number.isInteger(line.accepted) || line.accepted < 0 || line.accepted > 1000000 ||
      typeof line.rejected !== "number" || !Number.isInteger(line.rejected) || line.rejected < 0 || line.rejected > 1000000 ||
      line.accepted + line.rejected === 0 ||
      (line.discrepancy !== undefined && line.discrepancy !== null && (typeof line.discrepancy !== "string" || line.discrepancy.trim().length > 1000))) return null;
    const discrepancy = typeof line.discrepancy === "string" ? line.discrepancy.trim() || null : null;
    if (line.rejected > 0 && !discrepancy) return null;
    ids.add(line.orderLineId);
    lines.push({ orderLineId: line.orderLineId, accepted: line.accepted, rejected: line.rejected, discrepancy });
  }
  return { requestKey: value.requestKey, reference: value.reference.trim().toUpperCase(), deliveryId: value.deliveryId, receivedDate, lines };
}
