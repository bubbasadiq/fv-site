export const PROJECT_WORK_ITEM_TYPES = [
  "TASK",
  "SITE_DIARY",
  "SITE_REPORT",
  "ISSUE",
] as const;

export type ProjectWorkItemType = (typeof PROJECT_WORK_ITEM_TYPES)[number];

export const PROJECT_WORK_ITEM_STATUSES = [
  "TODO",
  "IN_PROGRESS",
  "BLOCKED",
  "COMPLETED",
  "DRAFT",
  "SUBMITTED",
  "OPEN",
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
] as const;

export type ProjectWorkItemStatus =
  (typeof PROJECT_WORK_ITEM_STATUSES)[number];

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type ProjectWorkItemCreateInput = {
  type: ProjectWorkItemType;
  status: ProjectWorkItemStatus;
  title: string;
  description: string | null;
  activityDate: Date | null;
  dueDate: Date | null;
  assigneeName: string | null;
  priority: string | null;
  progressPercent: number | null;
  weather: string | null;
  workCompleted: string | null;
  workforceCount: number | null;
  equipment: string | null;
  safetyNotes: string | null;
  risks: string | null;
  severity: string | null;
  location: string | null;
  correctiveAction: string | null;
  resolution: string | null;
};

export type ProjectWorkItemUpdateInput = Partial<
  Omit<ProjectWorkItemCreateInput, "type" | "status">
> & { status?: ProjectWorkItemStatus };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INITIAL_STATUS: Record<ProjectWorkItemType, ProjectWorkItemStatus> = {
  TASK: "TODO",
  SITE_DIARY: "DRAFT",
  SITE_REPORT: "DRAFT",
  ISSUE: "OPEN",
};

const FIELDS_BY_TYPE: Record<ProjectWorkItemType, readonly string[]> = {
  TASK: ["dueDate", "assigneeName", "priority"],
  SITE_DIARY: [
    "activityDate",
    "weather",
    "workCompleted",
    "workforceCount",
    "equipment",
    "safetyNotes",
  ],
  SITE_REPORT: ["activityDate", "progressPercent", "risks"],
  ISSUE: [
    "dueDate",
    "assigneeName",
    "severity",
    "location",
    "correctiveAction",
  ],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyFields(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function isProjectWorkItemType(
  value: unknown,
): value is ProjectWorkItemType {
  return (
    typeof value === "string" &&
    PROJECT_WORK_ITEM_TYPES.some((type) => type === value)
  );
}

export function isProjectWorkItemStatus(
  value: unknown,
): value is ProjectWorkItemStatus {
  return (
    typeof value === "string" &&
    PROJECT_WORK_ITEM_STATUSES.some((status) => status === value)
  );
}

function parseDate(
  value: unknown,
  label: string,
): ValidationResult<Date | null> {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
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
  required = false,
): ValidationResult<string | null> {
  if (value === undefined || value === null) {
    return required
      ? { ok: false, error: `${label} is required.` }
      : { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `${label} must be text.` };
  }

  const text = value.trim();
  if (text.length > maxLength) {
    return {
      ok: false,
      error: `${label} cannot exceed ${maxLength} characters.`,
    };
  }
  if (required && !text) {
    return { ok: false, error: `${label} is required.` };
  }

  return { ok: true, value: text || null };
}

function parseCount(value: unknown): ValidationResult<number | null> {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 10000
  ) {
    return {
      ok: false,
      error: "Workforce count must be a whole number from 0 to 10,000.",
    };
  }
  return { ok: true, value };
}

function parseProgress(value: unknown): ValidationResult<number | null> {
  if (value === undefined || value === null) {
    return { ok: false, error: "Progress percentage is required." };
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 100
  ) {
    return {
      ok: false,
      error: "Progress percentage must be a whole number from 0 to 100.",
    };
  }
  return { ok: true, value };
}

function parseChoice(
  value: unknown,
  label: string,
  choices: readonly string[],
  required = false,
): ValidationResult<string | null> {
  if (value === undefined || value === null || value === "") {
    return required
      ? { ok: false, error: `${label} is required.` }
      : { ok: true, value: null };
  }
  if (typeof value !== "string" || !choices.includes(value)) {
    return { ok: false, error: `${label} is invalid.` };
  }
  return { ok: true, value };
}

export function parseProjectWorkItemCreateInput(
  value: unknown,
): ValidationResult<ProjectWorkItemCreateInput> {
  if (!isObject(value) || !isProjectWorkItemType(value.type)) {
    return { ok: false, error: "A valid project work item type is required." };
  }
  const type = value.type;
  const allowedFields = ["type", "title", "description", ...FIELDS_BY_TYPE[type]];
  if (!hasOnlyFields(value, allowedFields)) {
    return {
      ok: false,
      error: `The ${type.toLowerCase().replaceAll("_", " ")} contains unsupported fields.`,
    };
  }

  const title = parseNullableText(value.title, "Title", 160, true);
  if (!title.ok) return title;
  const description = parseNullableText(
    value.description,
    "Description",
    10000,
    type === "SITE_REPORT" || type === "ISSUE",
  );
  if (!description.ok) return description;

  const activityDate = parseDate(value.activityDate, "Activity date");
  if (!activityDate.ok) return activityDate;
  if (
    (type === "SITE_DIARY" || type === "SITE_REPORT") &&
    activityDate.value === null
  ) {
    return { ok: false, error: "Activity date is required." };
  }
  const dueDate = parseDate(value.dueDate, "Due date");
  if (!dueDate.ok) return dueDate;
  const assigneeName = parseNullableText(
    value.assigneeName,
    "Assignee name",
    160,
  );
  if (!assigneeName.ok) return assigneeName;

  const priority = parseChoice(
    value.priority,
    "Priority",
    ["LOW", "NORMAL", "HIGH", "URGENT"],
  );
  if (!priority.ok) return priority;
  const progressPercent = parseProgress(value.progressPercent);
  if (type === "SITE_REPORT" && !progressPercent.ok) return progressPercent;
  const weather = parseNullableText(value.weather, "Weather", 80);
  if (!weather.ok) return weather;
  const workCompleted = parseNullableText(
    value.workCompleted,
    "Work completed",
    10000,
    type === "SITE_DIARY",
  );
  if (!workCompleted.ok) return workCompleted;
  const workforceCount = parseCount(value.workforceCount);
  if (!workforceCount.ok) return workforceCount;
  const equipment = parseNullableText(value.equipment, "Equipment", 10000);
  if (!equipment.ok) return equipment;
  const safetyNotes = parseNullableText(
    value.safetyNotes,
    "Safety notes",
    10000,
  );
  if (!safetyNotes.ok) return safetyNotes;
  const risks = parseNullableText(value.risks, "Risks", 10000);
  if (!risks.ok) return risks;
  const severity = parseChoice(
    value.severity,
    "Severity",
    ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
    type === "ISSUE",
  );
  if (!severity.ok) return severity;
  const location = parseNullableText(
    value.location,
    "Location",
    200,
    type === "ISSUE",
  );
  if (!location.ok) return location;
  const correctiveAction = parseNullableText(
    value.correctiveAction,
    "Corrective action",
    10000,
  );
  if (!correctiveAction.ok) return correctiveAction;

  if (dueDate.value && activityDate.value && dueDate.value < activityDate.value) {
    return {
      ok: false,
      error: "Due date must be on or after the activity date.",
    };
  }

  return {
    ok: true,
    value: {
      type,
      status: INITIAL_STATUS[type],
      title: title.value!,
      description: description.value,
      activityDate: activityDate.value,
      dueDate: dueDate.value,
      assigneeName: assigneeName.value,
      priority: priority.value,
      progressPercent: progressPercent.ok ? progressPercent.value : null,
      weather: weather.value,
      workCompleted: workCompleted.value,
      workforceCount: workforceCount.value,
      equipment: equipment.value,
      safetyNotes: safetyNotes.value,
      risks: risks.value,
      severity: severity.value,
      location: location.value,
      correctiveAction: correctiveAction.value,
      resolution: null,
    },
  };
}

export function parseProjectWorkItemUpdateInput(
  value: unknown,
  type: ProjectWorkItemType,
): ValidationResult<ProjectWorkItemUpdateInput> {
  if (!isObject(value)) {
    return { ok: false, error: "A project work item update is required." };
  }

  const allowedFields = ["status", ...FIELDS_BY_TYPE[type]];
  if (type === "TASK" || type === "ISSUE") allowedFields.push("description");
  if (type === "ISSUE") allowedFields.push("resolution");
  if (!hasOnlyFields(value, allowedFields)) {
    return {
      ok: false,
      error: `The ${type.toLowerCase().replaceAll("_", " ")} update contains unsupported fields.`,
    };
  }
  if (Object.keys(value).length === 0) {
    return { ok: false, error: "Provide at least one supported field." };
  }

  const update: ProjectWorkItemUpdateInput = {};
  if (Object.hasOwn(value, "status")) {
    if (!isProjectWorkItemStatus(value.status)) {
      return { ok: false, error: "Project work item status is invalid." };
    }
    update.status = value.status;
  }

  for (const [field, label, maxLength] of [
    ["description", "Description", 10000],
    ["weather", "Weather", 80],
    ["workCompleted", "Work completed", 10000],
    ["equipment", "Equipment", 10000],
    ["safetyNotes", "Safety notes", 10000],
    ["risks", "Risks", 10000],
    ["correctiveAction", "Corrective action", 10000],
    ["resolution", "Resolution", 10000],
  ] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const parsed = parseNullableText(
      value[field],
      label,
      maxLength,
      field === "resolution" && update.status === "RESOLVED",
    );
    if (!parsed.ok) return parsed;
    update[field] = parsed.value;
  }

  for (const [field, label, maxLength] of [
    ["assigneeName", "Assignee name", 160],
    ["location", "Location", 200],
  ] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const parsed = parseNullableText(value[field], label, maxLength);
    if (!parsed.ok) return parsed;
    update[field] = parsed.value;
  }

  for (const [field, label] of [
    ["activityDate", "Activity date"],
    ["dueDate", "Due date"],
  ] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const parsed = parseDate(value[field], label);
    if (!parsed.ok) return parsed;
    if (parsed.value === null) {
      return { ok: false, error: `${label} cannot be cleared.` };
    }
    update[field] = parsed.value;
  }

  if (Object.hasOwn(value, "workforceCount")) {
    const parsed = parseCount(value.workforceCount);
    if (!parsed.ok) return parsed;
    update.workforceCount = parsed.value;
  }

  if (Object.hasOwn(value, "progressPercent")) {
    const parsed = parseProgress(value.progressPercent);
    if (!parsed.ok) return parsed;
    update.progressPercent = parsed.value;
  }

  if (Object.hasOwn(value, "priority")) {
    const parsed = parseChoice(
      value.priority,
      "Priority",
      ["LOW", "NORMAL", "HIGH", "URGENT"],
    );
    if (!parsed.ok || parsed.value === null) {
      return parsed.ok
        ? { ok: false, error: "Priority cannot be cleared." }
        : parsed;
    }
    update.priority = parsed.value;
  }

  if (Object.hasOwn(value, "severity")) {
    const parsed = parseChoice(
      value.severity,
      "Severity",
      ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
    );
    if (!parsed.ok || parsed.value === null) {
      return parsed.ok
        ? { ok: false, error: "Severity cannot be cleared." }
        : parsed;
    }
    update.severity = parsed.value;
  }

  return { ok: true, value: update };
}

const STATUS_TRANSITIONS: Record<
  ProjectWorkItemType,
  Partial<Record<ProjectWorkItemStatus, readonly ProjectWorkItemStatus[]>>
> = {
  TASK: {
    TODO: ["IN_PROGRESS", "BLOCKED", "CANCELLED"],
    IN_PROGRESS: ["TODO", "BLOCKED", "COMPLETED", "CANCELLED"],
    BLOCKED: ["TODO", "IN_PROGRESS", "CANCELLED"],
  },
  SITE_DIARY: { DRAFT: ["SUBMITTED"] },
  SITE_REPORT: { DRAFT: ["SUBMITTED"] },
  ISSUE: {
    OPEN: ["IN_PROGRESS", "RESOLVED"],
    IN_PROGRESS: ["OPEN", "RESOLVED"],
    RESOLVED: ["IN_PROGRESS", "CLOSED"],
  },
};

export function canTransitionProjectWorkItemStatus(
  type: ProjectWorkItemType,
  current: ProjectWorkItemStatus,
  next: ProjectWorkItemStatus,
): boolean {
  return (
    current === next ||
    STATUS_TRANSITIONS[type][current]?.includes(next) === true
  );
}
