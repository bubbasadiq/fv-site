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
  | "ref"
  | "user"
  | "timestamp";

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
  /** ref: key of the register whose entries this field points to. user: a person in the record's department. */
  ref?: string;
  wide?: boolean;
  help?: string;
  /**
   * Set by the system (a time stamped on a status change, a Finance reference).
   * Never shown in forms or accepted from input, and kept when the record is edited.
   */
  system?: boolean;
};

/**
 * Who may perform a transition.
 * owner: the creator (with create permission) or anyone with manage permission.
 * manage: manage permission.
 * approve: approve permission, and never the entry's creator.
 * assignee: the person named in the register's assignee field, or anyone with manage permission.
 */
export type TransitionLevel = "owner" | "manage" | "approve" | "assignee";

export type TransitionDef = {
  to: string;
  level: TransitionLevel;
  label: string;
  requireNote?: boolean;
  /** Saves the required note into this data field, for example an outcome. */
  noteField?: string;
  /** A system timestamp field set to the moment of this change. */
  stamp?: string;
};

/** A transition as offered to one user: allowed, or blocked with a reason. */
export type OfferedTransition = TransitionDef & { allowed: boolean; reason: string | null };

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
  /** Field key of a user field whose person may make assignee-level changes. */
  assigneeField?: string;
  /** Holders of the manage permission may also create entries (for example the COO assigning actions). */
  managersCanCreate?: boolean;
  /**
   * Entries everyone with read access may see, whatever their department,
   * for example active company forms. Editing stays with the owning department.
   */
  sharedWhen?: { statuses: string[]; field?: { key: string; equals: string } };
  /** Date fields that count as "expiring" on the dashboard within 30 days, for records in these statuses. */
  expiry?: { fields: string[]; statuses: string[] };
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
