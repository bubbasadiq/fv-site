import type { FieldDef, RegisterDef } from "./types";

export type EntryInput = {
  title: string;
  data: Record<string, string | number>;
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONEY_PATTERN = /^\d{1,12}(?:\.\d{1,2})?$/;
const DECIMAL_PATTERN = /^\d{1,9}(?:\.\d{1,2})?$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{6,19}$/;
export const CURRENCIES = ["NGN", "USD", "EUR", "GBP"] as const;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function parseField(field: FieldDef, raw: unknown): Result<string | number | null> {
  if (isBlank(raw)) {
    return field.required ? { ok: false, error: `${field.label} is required.` } : { ok: true, value: null };
  }
  const fail = (message: string): Result<never> => ({ ok: false, error: `${field.label} ${message}` });

  switch (field.type) {
    case "text":
    case "textarea": {
      if (typeof raw !== "string") return fail("must be text.");
      const value = raw.trim();
      const max = field.maxLength ?? (field.type === "text" ? 160 : 5000);
      if (value.length > max) return fail(`must be ${max} characters or fewer.`);
      return { ok: true, value };
    }
    case "email": {
      if (typeof raw !== "string" || raw.trim().length > 254 || !EMAIL_PATTERN.test(raw.trim())) return fail("must be a valid email address.");
      return { ok: true, value: raw.trim().toLowerCase() };
    }
    case "phone": {
      if (typeof raw !== "string" || !PHONE_PATTERN.test(raw.trim())) return fail("must be a valid phone number.");
      return { ok: true, value: raw.trim() };
    }
    case "integer": {
      const value = typeof raw === "string" ? Number(raw) : raw;
      if (typeof value !== "number" || !Number.isSafeInteger(value)) return fail("must be a whole number.");
      if (field.min !== undefined && value < field.min) return fail(`must be at least ${field.min}.`);
      if (field.max !== undefined && value > field.max) return fail(`must be at most ${field.max}.`);
      return { ok: true, value };
    }
    case "decimal":
    case "money": {
      const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim().replaceAll(",", "") : "";
      const pattern = field.type === "money" ? MONEY_PATTERN : DECIMAL_PATTERN;
      if (!pattern.test(text)) return fail("must be a non-negative amount with at most two decimal places.");
      const value = Number(text);
      if (field.min !== undefined && value < field.min) return fail(`must be at least ${field.min}.`);
      if (field.max !== undefined && value > field.max) return fail(`must be at most ${field.max}.`);
      // Money is stored as a normalised decimal string to avoid float drift.
      return { ok: true, value: field.type === "money" ? normaliseMoney(text) : value };
    }
    case "currency": {
      if (typeof raw !== "string" || !CURRENCIES.includes(raw.toUpperCase() as (typeof CURRENCIES)[number])) {
        return fail(`must be one of ${CURRENCIES.join(", ")}.`);
      }
      return { ok: true, value: raw.toUpperCase() };
    }
    case "date": {
      if (typeof raw !== "string" || !DATE_PATTERN.test(raw)) return fail("must use YYYY-MM-DD format.");
      const date = new Date(`${raw}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return fail("is not a valid date.");
      return { ok: true, value: raw };
    }
    case "select": {
      if (typeof raw !== "string" || !field.options?.includes(raw)) return fail("has an invalid selection.");
      return { ok: true, value: raw };
    }
    case "yesno": {
      if (raw !== "YES" && raw !== "NO") return fail("must be Yes or No.");
      return { ok: true, value: raw };
    }
    case "user": {
      if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(raw)) return fail("must be a valid person.");
      return { ok: true, value: raw };
    }
    case "timestamp":
      return fail("is set by the system.");
    case "ref": {
      if (typeof raw !== "string" || !UUID_PATTERN.test(raw)) return fail("must reference a valid record.");
      return { ok: true, value: raw.toLowerCase() };
    }
  }
}

export function normaliseMoney(text: string): string {
  const [whole, fraction = ""] = text.split(".");
  return `${BigInt(whole).toString()}.${fraction.padEnd(2, "0")}`;
}

/** Validates title and data against the register definition. Unknown fields are rejected. */
export function parseEntryInput(def: RegisterDef, title: unknown, data: unknown): Result<EntryInput> {
  if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
    return { ok: false, error: `${def.titleLabel} must be between 1 and 200 characters.` };
  }
  if (!isObject(data)) return { ok: false, error: "Record details are required." };
  const allowed = new Set(def.fields.filter((field) => !field.system).map((field) => field.key));
  const unknown = Object.keys(data).find((key) => !allowed.has(key));
  if (unknown) return { ok: false, error: `Unsupported field: ${unknown}.` };

  const parsed: Record<string, string | number> = {};
  for (const field of def.fields) {
    if (field.system) continue;
    const result = parseField(field, data[field.key]);
    if (!result.ok) return result;
    if (result.value !== null) parsed[field.key] = result.value;
  }
  const crossField = def.validate?.(parsed);
  if (crossField) return { ok: false, error: crossField };
  return { ok: true, value: { title: title.trim(), data: parsed } };
}

export function refFields(def: RegisterDef): FieldDef[] {
  return def.fields.filter((field) => field.type === "ref");
}

export function generateReference(prefix: string, randomPart: string): string {
  const stamp = new Date().toISOString().slice(2, 7).replace("-", "");
  return `${prefix}-${stamp}-${randomPart.slice(0, 8).toUpperCase()}`;
}

/** System-set values on an existing record, carried over when the record is edited. */
export function systemValues(def: RegisterDef, data: unknown): Record<string, string | number> {
  const kept: Record<string, string | number> = {};
  if (!isObject(data)) return kept;
  for (const field of def.fields) {
    const value = data[field.key];
    if (field.system && (typeof value === "string" || typeof value === "number")) kept[field.key] = value;
  }
  return kept;
}
