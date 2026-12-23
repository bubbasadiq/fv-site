// Shared display formatting so every screen shows values the same way.

const KEEP_UPPER = new Set(["NGN", "USD", "EUR", "GBP", "PPE", "HSE", "COO", "CFO", "HR", "ID", "PDF", "HVAC", "LPO", "GRN"]);

/** "IN_PROGRESS" or "APPROVED" becomes "In progress" or "Approved". */
export function humanCode(value: string): string {
  if (KEEP_UPPER.has(value)) return value;
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Field keys such as costCentre or invoice_reference become "Cost centre", "Invoice reference". */
export function fieldLabel(key: string): string {
  const text = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase().trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

export function formatDay(value: string | null | undefined): string {
  if (!value) return "Not set";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatMoney(value: string | number | null | undefined, currency?: string | null): string {
  if (value === null || value === undefined || value === "") return "Not set";
  const amount = Number(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency} ${amount}` : amount;
}

/** Numbers below 10,000 (years, small counts) are shown without separators. */
export function formatNumber(value: number): string {
  return Math.abs(value) < 10000 ? String(value) : value.toLocaleString("en-NG");
}

/** Any stored value, shown the way a person would write it. */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "string") {
    if (ISO_DATE.test(value)) return formatDay(value);
    if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(value) && value.length > 2 && !/\d/.test(value)) return humanCode(value);
    return value;
  }
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  return "Not set";
}

/** Cleans system wording in history lines: status codes, ISO dates, lowercase starts. */
export function humanSentence(text: string): string {
  const cleaned = text
    .replace(/(?<![\w-])([A-Z]{3,}(?:_[A-Z]+)*)(?![\w-])/g, (match) => (KEEP_UPPER.has(match) ? match : humanCode(match)))
    .replace(/\b(\d{4}-\d{2}-\d{2})(?:T[\d:.]+Z)?\b/g, (match) => formatDay(match));
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** "gate entry" becomes "gate entries", "guard" becomes "guards". */
export function plural(noun: string): string {
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/i.test(noun)) return `${noun}es`;
  return `${noun}s`;
}
