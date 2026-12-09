import { isLeadId } from "@/lib/validation/business-leads";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
type Fields = { name: string; contactName: string | null; contactEmail: string | null; contactPhone: string | null; notes: string | null };
const FIELDS = ["name", "contactName", "contactEmail", "contactPhone", "notes"] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseFields(value: Record<string, unknown>): Result<Fields> {
  const parsed: Record<string, string | null> = {};
  for (const [field, max] of [["name", 160], ["contactName", 160], ["contactEmail", 254], ["contactPhone", 40], ["notes", 10000]] as const) {
    const raw = value[field];
    if (raw !== null && raw !== undefined && typeof raw !== "string") {
      return { ok: false, error: `${field} must be text.` };
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text.length > max || (field === "name" && !text)) {
      return { ok: false, error: `${field} is invalid or too long.` };
    }
    parsed[field] = text || null;
  }
  if (parsed.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parsed.contactEmail)) return { ok: false, error: "Enter a valid contact email." };
  if (parsed.contactPhone && !/^[+0-9() .-]+$/.test(parsed.contactPhone)) return { ok: false, error: "Enter a valid contact phone." };
  if (!parsed.contactEmail && !parsed.contactPhone) return { ok: false, error: "Provide an email or phone number." };
  if (!parsed.name) return { ok: false, error: "Supplier name is required." };
  return { ok: true, value: { name: parsed.name, contactName: parsed.contactName, contactEmail: parsed.contactEmail, contactPhone: parsed.contactPhone, notes: parsed.notes } };
}
export function parseSupplierCreate(value: unknown): Result<Fields & { departmentId: string }> {
  if (!isObject(value) || Object.keys(value).some((key) => ![...FIELDS, "departmentId"].includes(key))) return { ok: false, error: "Supplier contains unsupported fields." };
  if (typeof value.departmentId !== "string" || !isLeadId(value.departmentId)) return { ok: false, error: "A valid department is required." };
  const fields = parseFields(value);
  return fields.ok ? { ok: true, value: { ...fields.value, departmentId: value.departmentId } } : fields;
}
export function parseSupplierUpdate(value: unknown): Result<Fields & { active: boolean; version: number }> {
  if (!isObject(value) || Object.keys(value).some((key) => ![...FIELDS, "active", "version"].includes(key)) || FIELDS.some((key) => !Object.hasOwn(value, key))) return { ok: false, error: "Provide all supplier fields without unsupported fields." };
  if (typeof value.active !== "boolean" || typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1 || value.version >= 2147483647) return { ok: false, error: "A valid active flag and version are required." };
  const fields = parseFields(value);
  return fields.ok ? { ok: true, value: { ...fields.value, active: value.active, version: value.version } } : fields;
}
