export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ["CONTACTED", "DISQUALIFIED"],
  CONTACTED: ["QUALIFIED", "DISQUALIFIED"],
  QUALIFIED: ["CONTACTED", "DISQUALIFIED"],
  DISQUALIFIED: ["CONTACTED"],
};

export type LeadFields = {
  organisation: string;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  followUpDate: Date | null;
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIELDS = ["organisation", "contactName", "contactEmail", "contactPhone", "notes", "followUpDate"] as const;

export function isLeadStatus(value: unknown): value is LeadStatus {
  return typeof value === "string" && LEAD_STATUSES.some((status) => status === value);
}

export function isLeadId(value: string): boolean {
  return UUID.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, label: string, max: number, required = false): Result<string | null> {
  if (value === null || value === undefined || value === "") {
    return required ? { ok: false, error: `${label} is required.` } : { ok: true, value: null };
  }
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) {
    return { ok: false, error: `${label} must be ${required ? "non-empty text" : "text"} no longer than ${max} characters.` };
  }
  return { ok: true, value: value.trim() || null };
}

function fields(value: Record<string, unknown>): Result<LeadFields> {
  const organisation = text(value.organisation, "Organisation", 160, true);
  if (!organisation.ok) return organisation;
  const contactName = text(value.contactName, "Contact name", 160, true);
  if (!contactName.ok) return contactName;
  const contactEmail = text(value.contactEmail, "Email", 254);
  if (!contactEmail.ok) return contactEmail;
  if (contactEmail.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.value)) {
    return { ok: false, error: "Enter a valid contact email address." };
  }
  const contactPhone = text(value.contactPhone, "Phone", 40);
  if (!contactPhone.ok) return contactPhone;
  if (contactPhone.value && !/^[+0-9() .-]+$/.test(contactPhone.value)) {
    return { ok: false, error: "Enter a valid contact phone number." };
  }
  if (!contactEmail.value && !contactPhone.value) {
    return { ok: false, error: "Provide a contact email or phone number." };
  }
  const notes = text(value.notes, "Notes", 10000);
  if (!notes.ok) return notes;
  let followUpDate: Date | null = null;
  if (value.followUpDate !== undefined && value.followUpDate !== null && value.followUpDate !== "") {
    if (typeof value.followUpDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.followUpDate)) {
      return { ok: false, error: "Follow-up date must use YYYY-MM-DD format." };
    }
    followUpDate = new Date(`${value.followUpDate}T00:00:00.000Z`);
    if (Number.isNaN(followUpDate.getTime()) || followUpDate.toISOString().slice(0, 10) !== value.followUpDate) {
      return { ok: false, error: "Follow-up date is invalid." };
    }
  }
  if (!organisation.value || !contactName.value) {
    return { ok: false, error: "Organisation and contact name are required." };
  }
  return { ok: true, value: {
    organisation: organisation.value,
    contactName: contactName.value,
    contactEmail: contactEmail.value,
    contactPhone: contactPhone.value,
    notes: notes.value,
    followUpDate,
  } };
}

export function parseLeadCreate(value: unknown): Result<LeadFields & { departmentId: string }> {
  if (!isObject(value) || Object.keys(value).some((key) => ![...FIELDS, "departmentId"].includes(key))) {
    return { ok: false, error: "Lead contains unsupported fields." };
  }
  if (typeof value.departmentId !== "string" || !isLeadId(value.departmentId)) {
    return { ok: false, error: "A valid department is required." };
  }
  const parsed = fields(value);
  return parsed.ok ? { ok: true, value: { ...parsed.value, departmentId: value.departmentId } } : parsed;
}

export function parseLeadUpdate(value: unknown): Result<LeadFields & { status: LeadStatus; version: number }> {
  if (!isObject(value) || Object.keys(value).some((key) => ![...FIELDS, "status", "version"].includes(key))) {
    return { ok: false, error: "Lead update contains unsupported fields." };
  }
  if (FIELDS.some((field) => !Object.hasOwn(value, field))) {
    return { ok: false, error: "Provide every lead field when updating." };
  }
  if (!isLeadStatus(value.status)) return { ok: false, error: "Select a valid lead status." };
  if (typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1 || value.version >= 2147483647) {
    return { ok: false, error: "A valid lead version is required." };
  }
  const parsed = fields(value);
  return parsed.ok ? { ok: true, value: { ...parsed.value, status: value.status, version: value.version } } : parsed;
}
