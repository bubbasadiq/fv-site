export const HSE_CATEGORIES = ["SAFETY", "HEALTH", "ENVIRONMENT", "SECURITY", "NEAR_MISS"];

export const WORKFLOW_MODULES = {
  PROCUREMENT: {
    type: "PROCUREMENT_REQUEST",
    label: "Procurement",
    readPermission: "procurement.read",
    createPermission: "procurement.manage",
    managePermission: "procurement.manage",
    approvePermission: "procurement.approve",
    globalReadPermission: null,
    prefix: "PR",
    initialStatus: "DRAFT",
  },
  FINANCE: {
    type: "FINANCE_PAYMENT",
    label: "Finance & Approvals",
    readPermission: "finance.records.read",
    createPermission: "finance.records.create",
    managePermission: "finance.records.update",
    approvePermission: "finance.payment.approve",
    globalReadPermission: "finance.records.read.all",
    prefix: "PAY",
    initialStatus: "DRAFT",
  },
  FLEET: {
    type: "FLEET_MAINTENANCE",
    label: "Fleet Maintenance",
    readPermission: "logistics.records.read",
    createPermission: "logistics.records.manage",
    managePermission: "logistics.records.manage",
    approvePermission: null,
    globalReadPermission: null,
    prefix: "FLT",
    initialStatus: "OPEN",
  },
  HR: {
    type: "HR_LEAVE",
    label: "HR Leave Requests",
    readPermission: "hr.records.read",
    createPermission: "hr.records.manage",
    managePermission: "hr.records.manage",
    approvePermission: "hr.records.manage",
    globalReadPermission: null,
    prefix: "HR",
    initialStatus: "SUBMITTED",
  },
  HSE: {
    type: "HSE_INCIDENT",
    label: "HSE Incidents & Corrective Actions",
    readPermission: "hse.records.manage",
    createPermission: "hse.records.manage",
    managePermission: "hse.records.manage",
    approvePermission: null,
    globalReadPermission: "hse.records.read.all",
    prefix: "HSE",
    initialStatus: "OPEN",
  },
} as const;

export type WorkflowModule = keyof typeof WORKFLOW_MODULES;
export type WorkflowType =
  (typeof WORKFLOW_MODULES)[WorkflowModule]["type"];
export type WorkflowStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "ORDERED"
  | "RECEIVED"
  | "PAID"
  | "RECONCILED"
  | "OPEN"
  | "UNDER_REVIEW"
  | "CONTAINED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CLOSED"
  | "CANCELLED";

export type WorkflowInput = {
  departmentId: string;
  title: string;
  description: string | null;
  counterparty: string | null;
  amount: number | null;
  currency: string | null;
  dueDate: Date | null;
  details: Record<string, string | number>;
};

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MODULE_NAMES = Object.keys(WORKFLOW_MODULES) as WorkflowModule[];
const WORKFLOW_STATUSES: readonly WorkflowStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "ORDERED",
  "RECEIVED",
  "PAID",
  "RECONCILED",
  "OPEN",
  "UNDER_REVIEW",
  "CONTAINED",
  "IN_PROGRESS",
  "COMPLETED",
  "CLOSED",
  "CANCELLED",
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyFields(
  value: Record<string, unknown>,
  fields: readonly string[],
): boolean {
  return Object.keys(value).every((field) => fields.includes(field));
}

function parseDate(
  value: unknown,
  label: string,
): ValidationResult<string> {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    return { ok: false, error: `${label} must use YYYY-MM-DD format.` };
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return { ok: false, error: `${label} is invalid.` };
  }
  return { ok: true, value };
}

function parseOptionalText(
  value: unknown,
  label: string,
  maxLength: number,
): ValidationResult<string | null> {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string" || value.trim().length > maxLength) {
    return {
      ok: false,
      error: `${label} must be text no longer than ${maxLength} characters.`,
    };
  }
  return { ok: true, value: value.trim() || null };
}

function isWorkflowModule(value: unknown): value is WorkflowModule {
  return (
    typeof value === "string" &&
    MODULE_NAMES.some((module) => module === value)
  );
}

export function getWorkflowModule(
  value: unknown,
): WorkflowModule | null {
  return isWorkflowModule(value) ? value : null;
}

export function parseWorkflowInput(
  module: WorkflowModule,
  value: unknown,
): ValidationResult<WorkflowInput> {
  if (!isObject(value)) {
    return { ok: false, error: "A workflow record is required." };
  }
  if (
    !hasOnlyFields(value, [
      "departmentId",
      "title",
      "description",
      "counterparty",
      "amount",
      "currency",
      "dueDate",
      "details",
    ])
  ) {
    return { ok: false, error: "The workflow record contains unsupported fields." };
  }
  if (
    typeof value.departmentId !== "string" ||
    !UUID_PATTERN.test(value.departmentId)
  ) {
    return { ok: false, error: "A valid department is required." };
  }
  if (
    typeof value.title !== "string" ||
    !value.title.trim() ||
    value.title.trim().length > 160
  ) {
    return { ok: false, error: "Title must be between 1 and 160 characters." };
  }

  const description = parseOptionalText(value.description, "Description", 10000);
  if (!description.ok) return description;
  const counterparty = parseOptionalText(value.counterparty, "Payee or asset", 160);
  if (!counterparty.ok) return counterparty;
  const dueDate =
    value.dueDate === undefined || value.dueDate === null || value.dueDate === ""
      ? { ok: true as const, value: null }
      : parseDate(value.dueDate, "Due date");
  if (!dueDate.ok) return dueDate;

  const requiresAmount = module === "PROCUREMENT" || module === "FINANCE";
  let amount: number | null = null;
  if (value.amount !== undefined && value.amount !== null && value.amount !== "") {
    if (
      typeof value.amount !== "number" ||
      !Number.isFinite(value.amount) ||
      value.amount < 0 ||
      value.amount > 999999999999.99 ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(value.amount))
    ) {
      return {
        ok: false,
        error: "Amount must be a non-negative number with at most two decimal places.",
      };
    }
    amount = value.amount;
  }
  if (requiresAmount && (!amount || amount <= 0)) {
    return { ok: false, error: "A positive estimated amount is required." };
  }
  if (
    module === "FINANCE" &&
    (!counterparty.value || counterparty.value.length < 2)
  ) {
    return { ok: false, error: "A payee is required for payment requests." };
  }
  if (
    module === "FLEET" &&
    (!counterparty.value || !/^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/.test(counterparty.value))
  ) {
    return {
      ok: false,
      error: "A valid vehicle reference is required for maintenance requests.",
    };
  }

  const currencyValue = value.currency;
  let currency: string | null = null;
  if (currencyValue !== undefined && currencyValue !== null && currencyValue !== "") {
    if (typeof currencyValue !== "string" || !/^[A-Za-z]{3}$/.test(currencyValue)) {
      return { ok: false, error: "Currency must be a three-letter code." };
    }
    currency = currencyValue.toUpperCase();
  }
  if ((requiresAmount || amount !== null) && !currency) {
    return { ok: false, error: "A currency is required when an amount is provided." };
  }

  if (!isObject(value.details)) {
    return { ok: false, error: "Workflow-specific details are required." };
  }

  const details: Record<string, string | number> = {};
  if (module === "PROCUREMENT") {
    const allowed = ["urgency", "quantity", "unit"];
    if (!hasOnlyFields(value.details, allowed)) {
      return { ok: false, error: "Procurement details contain unsupported fields." };
    }
    const urgency = value.details.urgency;
    if (urgency !== "LOW" && urgency !== "NORMAL" && urgency !== "URGENT") {
      return { ok: false, error: "Select a valid procurement urgency." };
    }
    const quantity = value.details.quantity;
    if (
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 1000000
    ) {
      return { ok: false, error: "Quantity must be a positive whole number." };
    }
    const unit = parseOptionalText(value.details.unit, "Unit", 40);
    if (!unit.ok) return unit;
    if (!unit.value) return { ok: false, error: "A unit of measure is required." };
    Object.assign(details, { urgency, quantity, unit: unit.value });
  } else if (module === "FINANCE") {
    if (!hasOnlyFields(value.details, ["invoiceReference", "costCentre"])) {
      return { ok: false, error: "Finance details contain unsupported fields." };
    }
    const invoiceReference = parseOptionalText(
      value.details.invoiceReference,
      "Invoice reference",
      80,
    );
    if (!invoiceReference.ok) return invoiceReference;
    if (!invoiceReference.value) {
      return { ok: false, error: "An invoice reference is required." };
    }
    const costCentre = parseOptionalText(value.details.costCentre, "Cost centre", 80);
    if (!costCentre.ok) return costCentre;
    Object.assign(details, { invoiceReference: invoiceReference.value });
    if (costCentre.value) details.costCentre = costCentre.value;
  } else if (module === "FLEET") {
    if (!hasOnlyFields(value.details, ["maintenanceType", "odometerKm"])) {
      return { ok: false, error: "Fleet details contain unsupported fields." };
    }
    const maintenanceType = value.details.maintenanceType;
    if (
      typeof maintenanceType !== "string" ||
      !["SERVICE", "REPAIR", "INSPECTION", "TYRE", "OTHER"].includes(maintenanceType)
    ) {
      return { ok: false, error: "Select a valid maintenance type." };
    }
    const odometerKm = value.details.odometerKm;
    if (
      typeof odometerKm !== "number" ||
      !Number.isInteger(odometerKm) ||
      odometerKm < 0 ||
      odometerKm > 10000000
    ) {
      return { ok: false, error: "Odometer must be a non-negative whole number." };
    }
    Object.assign(details, { maintenanceType, odometerKm });
  } else if (module === "HR") {
    if (!hasOnlyFields(value.details, ["leaveType", "startDate", "endDate"])) {
      return { ok: false, error: "Leave request details contain unsupported fields." };
    }
    const leaveType = value.details.leaveType;
    if (
      typeof leaveType !== "string" ||
      !["ANNUAL", "SICK", "COMPASSIONATE", "UNPAID", "OTHER"].includes(leaveType)
    ) {
      return { ok: false, error: "Select a valid leave type." };
    }
    const startDate = parseDate(value.details.startDate, "Leave start date");
    if (!startDate.ok) return startDate;
    const endDate = parseDate(value.details.endDate, "Leave end date");
    if (!endDate.ok) return endDate;
    if (endDate.value < startDate.value) {
      return { ok: false, error: "Leave end date must be on or after the start date." };
    }
    Object.assign(details, {
      leaveType,
      startDate: startDate.value,
      endDate: endDate.value,
    });
  } else {
    if (
      !hasOnlyFields(value.details, [
        "incidentDate",
        "severity",
        "location",
        "correctiveAction",
        "category",
        "policeReport",
        "itemsAffected",
        "estimatedLoss",
      ])
    ) {
      return { ok: false, error: "HSE details contain unsupported fields." };
    }
    const incidentDate = parseDate(value.details.incidentDate, "Incident date");
    if (!incidentDate.ok) return incidentDate;
    const severity = value.details.severity;
    if (
      typeof severity !== "string" ||
      !["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(severity)
    ) {
      return { ok: false, error: "Select a valid incident severity." };
    }
    const location = parseOptionalText(value.details.location, "Location", 160);
    if (!location.ok) return location;
    const correctiveAction = parseOptionalText(
      value.details.correctiveAction,
      "Corrective action",
      5000,
    );
    if (!correctiveAction.ok) return correctiveAction;
    if (!location.value || !correctiveAction.value) {
      return {
        ok: false,
        error: "Incident location and immediate corrective action are required.",
      };
    }
    const category = value.details.category ?? "SAFETY";
    if (typeof category !== "string" || !HSE_CATEGORIES.includes(category)) {
      return { ok: false, error: "Select a valid incident category." };
    }
    const policeReport = parseOptionalText(value.details.policeReport, "Police report number", 80);
    if (!policeReport.ok) return policeReport;
    const itemsAffected = parseOptionalText(value.details.itemsAffected, "Items lost or damaged", 2000);
    if (!itemsAffected.ok) return itemsAffected;
    const loss = value.details.estimatedLoss;
    if (loss !== undefined && loss !== null && loss !== "" && (typeof loss !== "number" || !Number.isFinite(loss) || loss < 0 || loss > 999_999_999_999)) {
      return { ok: false, error: "Estimated loss must be zero or more." };
    }
    Object.assign(details, {
      incidentDate: incidentDate.value,
      severity,
      location: location.value,
      correctiveAction: correctiveAction.value,
      category,
    });
    if (policeReport.value) details.policeReport = policeReport.value;
    if (itemsAffected.value) details.itemsAffected = itemsAffected.value;
    if (typeof loss === "number") details.estimatedLoss = Math.round(loss * 100) / 100;
  }

  return {
    ok: true,
    value: {
      departmentId: value.departmentId,
      title: value.title.trim(),
      description: description.value,
      counterparty: counterparty.value,
      amount,
      currency,
      dueDate: dueDate.value ? new Date(`${dueDate.value}T00:00:00.000Z`) : null,
      details,
    },
  };
}

export function parseWorkflowStatus(
  value: unknown,
): WorkflowStatus | null {
  if (typeof value !== "string") return null;
  return WORKFLOW_STATUSES.find((status) => status === value) ?? null;
}

const TRANSITIONS: Record<
  WorkflowType,
  Partial<Record<WorkflowStatus, readonly WorkflowStatus[]>>
> = {
  PROCUREMENT_REQUEST: {
    DRAFT: ["SUBMITTED", "CANCELLED"],
    SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
    APPROVED: ["ORDERED"],
    ORDERED: ["RECEIVED"],
  },
  FINANCE_PAYMENT: {
    DRAFT: ["SUBMITTED", "CANCELLED"],
    SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
    APPROVED: ["PAID"],
    PAID: ["RECONCILED"],
  },
  FLEET_MAINTENANCE: {
    OPEN: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  },
  HR_LEAVE: {
    SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
  },
  HSE_INCIDENT: {
    OPEN: ["UNDER_REVIEW", "CANCELLED"],
    UNDER_REVIEW: ["CONTAINED", "CLOSED"],
    CONTAINED: ["CLOSED"],
  },
};

export function canTransitionWorkflow(
  type: WorkflowType,
  current: WorkflowStatus,
  next: WorkflowStatus,
): boolean {
  return TRANSITIONS[type][current]?.includes(next) ?? false;
}
