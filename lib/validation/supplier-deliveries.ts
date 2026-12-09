import { isLeadId } from "@/lib/validation/business-leads";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCalendarDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

export function parseDeliveryCreate(value: unknown) {
  if (!object(value) || Object.keys(value).some((key) => !["requestKey", "reference", "expectedDate"].includes(key)) ||
    typeof value.requestKey !== "string" || !isLeadId(value.requestKey) ||
    typeof value.reference !== "string" || !value.reference.trim() || value.reference.trim().length > 100) return null;
  const expectedDate = parseCalendarDate(value.expectedDate);
  return expectedDate ? { requestKey: value.requestKey, reference: value.reference.trim().toUpperCase(), expectedDate } : null;
}

export function parseDeliveryUpdate(value: unknown): { version: number; status: "EXPECTED" | "ARRIVED" | "CANCELLED"; expectedDate?: Date; actualDate?: Date } | null {
  if (!object(value) || Object.keys(value).some((key) => !["version", "status", "expectedDate", "actualDate"].includes(key)) ||
    typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1 ||
    (value.status !== "EXPECTED" && value.status !== "ARRIVED" && value.status !== "CANCELLED")) return null;
  const expectedDate = value.expectedDate === undefined ? undefined : parseCalendarDate(value.expectedDate);
  const actualDate = value.actualDate === undefined ? undefined : parseCalendarDate(value.actualDate);
  if (expectedDate === null || actualDate === null || (value.status === "ARRIVED" && !actualDate) ||
    (value.status !== "ARRIVED" && actualDate) || (value.status === "CANCELLED" && expectedDate)) return null;
  if (value.status === "EXPECTED" && !expectedDate) return null;
  return { version: value.version, status: value.status, expectedDate, actualDate };
}
