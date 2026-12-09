export const PROJECT_STATUSES = [
  "PLANNING",
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "CANCELLED",
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export type ProjectCreateInput = {
  departmentId: string;
  code: string;
  name: string;
  description: string | null;
  clientName: string | null;
  siteLocation: string | null;
  plannedStart: Date | null;
  plannedEnd: Date | null;
};

export type ProjectUpdateInput = {
  name?: string;
  description?: string | null;
  clientName?: string | null;
  siteLocation?: string | null;
  plannedStart?: Date | null;
  plannedEnd?: Date | null;
  status?: ProjectStatus;
};

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyFields(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    typeof value === "string" &&
    PROJECT_STATUSES.some((status) => status === value)
  );
}

function parseDate(value: unknown, label: string): ValidationResult<Date | null> {
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    return { ok: false, error: `${label} must use YYYY-MM-DD format.` };
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    return { ok: false, error: `${label} is invalid.` };
  }

  return { ok: true, value: parsed };
}

function parseNullableText(
  value: unknown,
  label: string,
  maxLength: number,
): ValidationResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: `${label} must be text or null.` };
  }

  const text = value.trim();
  if (text.length > maxLength) {
    return { ok: false, error: `${label} cannot exceed ${maxLength} characters.` };
  }

  return { ok: true, value: text || null };
}

export function parseProjectCreateInput(
  value: unknown,
): ValidationResult<ProjectCreateInput> {
  if (!isObject(value)) {
    return { ok: false, error: "A project object is required." };
  }

  if (
    !hasOnlyFields(value, [
      "departmentId",
      "code",
      "name",
      "description",
      "clientName",
      "siteLocation",
      "plannedStart",
      "plannedEnd",
    ])
  ) {
    return { ok: false, error: "The project contains unsupported fields." };
  }

  if (typeof value.departmentId !== "string" || !UUID_PATTERN.test(value.departmentId)) {
    return { ok: false, error: "A valid department is required." };
  }

  if (
    typeof value.code !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/.test(value.code.trim())
  ) {
    return { ok: false, error: "Project code must be 2 to 40 letters, numbers, dashes, or underscores." };
  }

  if (
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.trim().length > 160
  ) {
    return { ok: false, error: "Project name must be between 1 and 160 characters." };
  }

  const description = parseNullableText(value.description, "Description", 10000);
  if (!description.ok) return description;
  const clientName = parseNullableText(value.clientName, "Client name", 160);
  if (!clientName.ok) return clientName;
  const siteLocation = parseNullableText(value.siteLocation, "Site location", 200);
  if (!siteLocation.ok) return siteLocation;
  const plannedStart = parseDate(value.plannedStart, "Planned start date");
  if (!plannedStart.ok) return plannedStart;
  const plannedEnd = parseDate(value.plannedEnd, "Planned end date");
  if (!plannedEnd.ok) return plannedEnd;

  if (
    plannedStart.value &&
    plannedEnd.value &&
    plannedEnd.value < plannedStart.value
  ) {
    return {
      ok: false,
      error: "Planned end date must be on or after the planned start date.",
    };
  }

  return {
    ok: true,
    value: {
      departmentId: value.departmentId,
      code: value.code.trim().toUpperCase(),
      name: value.name.trim(),
      description: description.value,
      clientName: clientName.value,
      siteLocation: siteLocation.value,
      plannedStart: plannedStart.value,
      plannedEnd: plannedEnd.value,
    },
  };
}

export function parseProjectUpdateInput(
  value: unknown,
): ValidationResult<ProjectUpdateInput> {
  if (!isObject(value)) {
    return { ok: false, error: "A project update object is required." };
  }

  const allowedFields = [
    "name",
    "description",
    "clientName",
    "siteLocation",
    "plannedStart",
    "plannedEnd",
    "status",
  ] as const;
  if (!hasOnlyFields(value, allowedFields)) {
    return { ok: false, error: "The project update contains unsupported fields." };
  }

  const suppliedFields = allowedFields.filter((field) =>
    Object.hasOwn(value, field),
  );
  if (suppliedFields.length === 0) {
    return { ok: false, error: "Provide at least one supported project field." };
  }

  const update: ProjectUpdateInput = {};
  if (Object.hasOwn(value, "name")) {
    if (
      typeof value.name !== "string" ||
      !value.name.trim() ||
      value.name.trim().length > 160
    ) {
      return { ok: false, error: "Project name must be between 1 and 160 characters." };
    }
    update.name = value.name.trim();
  }

  for (const [field, label, maxLength] of [
    ["description", "Description", 10000],
    ["clientName", "Client name", 160],
    ["siteLocation", "Site location", 200],
  ] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const parsed = parseNullableText(value[field], label, maxLength);
    if (!parsed.ok) return parsed;
    update[field] = parsed.value;
  }

  for (const [field, label] of [
    ["plannedStart", "Planned start date"],
    ["plannedEnd", "Planned end date"],
  ] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const parsed = parseDate(value[field], label);
    if (!parsed.ok) return parsed;
    update[field] = parsed.value;
  }

  if (Object.hasOwn(value, "status")) {
    if (!isProjectStatus(value.status)) {
      return { ok: false, error: "Project status is invalid." };
    }
    update.status = value.status;
  }

  return { ok: true, value: update };
}

const STATUS_TRANSITIONS: Record<ProjectStatus, readonly ProjectStatus[]> = {
  PLANNING: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["ACTIVE", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionProjectStatus(
  current: ProjectStatus,
  next: ProjectStatus,
): boolean {
  return current === next || STATUS_TRANSITIONS[current].includes(next);
}
