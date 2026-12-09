// Shared types for config-driven registers. Safe to import on client and server.

export type FieldType =
  | "text"
  | "textarea"
  | "integer"
  | "decimal"
  | "money"
  | "currency"
  | "date"
  | "select"
  | "yesno"
  | "email"
  | "phone"
  | "ref";

export type FieldDef = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** select: allowed values. Labels are derived unless given in optionLabels. */
  options?: readonly string[];
  optionLabels?: Readonly<Record<string, string>>;
  min?: number;
  max?: number;
  /** text and textarea maximum length. */
  maxLength?: number;
  /** No two records in this register may share this value (case-insensitive). */
  unique?: boolean;
  /** ref: key of the register whose entries this field points to. */
  ref?: string;
  wide?: boolean;
  help?: string;
};

/**
 * Who may perform a transition.
 * owner: the creator (with create permission) or anyone with manage permission.
 * manage: manage permission.
 * approve: approve permission, and never the entry's creator.
 */
export type TransitionLevel = "owner" | "manage" | "approve";

export type TransitionDef = {
  to: string;
  level: TransitionLevel;
  label: string;
  requireNote?: boolean;
};

export type RegisterDef = {
  key: string;
  /** Navigation module label and page label this register renders on. */
  module: string;
  page: string;
  /** Singular noun used in buttons, e.g. "opportunity". */
  noun: string;
  description: string;
  prefix: string;
  titleLabel: string;
  fields: readonly FieldDef[];
  permissions: {
    read: string;
    create: string;
    manage: string;
    approve?: string;
    /** Grants read across all departments, never write. */
    readAll?: string;
  };
  statuses: readonly string[];
  statusLabels?: Readonly<Record<string, string>>;
  initialStatus: string;
  /** Statuses in which fields may still be edited. */
  editable: readonly string[];
  transitions: Readonly<Record<string, readonly TransitionDef[]>>;
  /** Field keys shown on list cards, in order. */
  summary: readonly string[];
  attachments?: boolean;
  /** Cross-field rules. Return an error message or null. */
  validate?: (data: Record<string, unknown>) => string | null;
  /** Rules checked before entering a status. Return an error message or null. */
  guards?: Readonly<Record<string, (data: Record<string, unknown>) => string | null>>;
};

export function humanize(value: string): string {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function statusLabel(def: RegisterDef, status: string): string {
  return def.statusLabels?.[status] ?? humanize(status);
}

export function optionLabel(field: FieldDef, value: string): string {
  if (field.type === "yesno") return value === "YES" ? "Yes" : value === "NO" ? "No" : value;
  return field.optionLabels?.[value] ?? humanize(value);
}

export function statusTone(status: string): string {
  if (/(APPROVED|COMPLETED|ACTIVE|CURRENT|WON|AWARDED|ACCEPTED|DELIVERED|CLOSED|FULFILLED|SHORTLISTED|REVIEWED)/.test(status)) return "green";
  if (/(REJECTED|CANCELLED|LOST|NOT_AWARDED|DECLINED|WITHDRAWN|EXITED|DISPOSED|RETIRED|ARCHIVED|SUPERSEDED|INACTIVE|EXPIRED|SUSPENDED|OUT_OF_SERVICE)/.test(status)) return "orange";
  if (/(SUBMITTED|IN_REVIEW|UNDER_EVALUATION|IN_PROGRESS|PURSUING|SENT|SCHEDULED|FOLLOW_UP|ON_LEAVE)/.test(status)) return "blue";
  return "purple";
}
