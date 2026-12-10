"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import DownloadLink from "@/components/download-link";
import { usePageIntent } from "@/lib/ui/intents";
import { ArrowLeft, ArrowUpRight, Check, Plus, X } from "lucide-react";
import {
  canTransitionWorkflow,
  parseWorkflowStatus,
  WORKFLOW_MODULES,
  type WorkflowModule,
  type WorkflowStatus,
  type WorkflowType,
} from "@/lib/validation/workflows";

type Department = { id: string; name: string };
type Workflow = {
  id: string;
  workflowType: WorkflowType;
  reference: string;
  title: string;
  description: string | null;
  status: WorkflowStatus;
  counterparty: string | null;
  amount: string | null;
  currency: string | null;
  dueDate: string | null;
  details: Record<string, string | number>;
  departmentId: string;
  department: { name: string };
  createdBy: { name: string } | null;
  createdAt: string;
  updatedAt: string;
};
type AuditEvent = {
  id: string;
  action: string;
  actorLabel: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
  createdAt: string;
};
type Field = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "textarea";
  required?: boolean;
  options?: readonly { value: string; label: string }[];
  wide?: boolean;
};

const FORMS: Record<WorkflowModule, { titleLabel: string; fields: Field[] }> = {
  PROCUREMENT: {
    titleLabel: "Item or service requested",
    fields: [
      { key: "quantity", label: "Quantity", type: "number", required: true },
      { key: "unit", label: "Unit of measure", type: "text", required: true },
      {
        key: "urgency",
        label: "Urgency",
        type: "select",
        required: true,
        options: [
          { value: "LOW", label: "Low" },
          { value: "NORMAL", label: "Normal" },
          { value: "URGENT", label: "Urgent" },
        ],
      },
    ],
  },
  FINANCE: {
    titleLabel: "Payment purpose",
    fields: [
      { key: "payee", label: "Payee", type: "text", required: true },
      { key: "invoiceReference", label: "Invoice reference", type: "text", required: true },
      { key: "costCentre", label: "Cost centre", type: "text" },
    ],
  },
  FLEET: {
    titleLabel: "Maintenance work required",
    fields: [
      { key: "vehicleRef", label: "Vehicle reference", type: "text", required: true },
      {
        key: "maintenanceType",
        label: "Maintenance type",
        type: "select",
        required: true,
        options: [
          { value: "SERVICE", label: "Service" },
          { value: "REPAIR", label: "Repair" },
          { value: "INSPECTION", label: "Inspection" },
          { value: "TYRE", label: "Tyre" },
          { value: "OTHER", label: "Other" },
        ],
      },
      { key: "odometerKm", label: "Odometer (km)", type: "number", required: true },
      { key: "amount", label: "Estimated cost", type: "number" },
      { key: "currency", label: "Currency", type: "text" },
    ],
  },
  HR: {
    titleLabel: "Leave request",
    fields: [
      {
        key: "leaveType",
        label: "Leave type",
        type: "select",
        required: true,
        options: [
          { value: "ANNUAL", label: "Annual" },
          { value: "SICK", label: "Sick" },
          { value: "COMPASSIONATE", label: "Compassionate" },
          { value: "UNPAID", label: "Unpaid" },
          { value: "OTHER", label: "Other" },
        ],
      },
      { key: "startDate", label: "Start date", type: "date", required: true },
      { key: "endDate", label: "End date", type: "date", required: true },
    ],
  },
  HSE: {
    titleLabel: "Incident or hazard",
    fields: [
      { key: "incidentDate", label: "Incident date", type: "date", required: true },
      {
        key: "severity",
        label: "Severity",
        type: "select",
        required: true,
        options: [
          { value: "LOW", label: "Low" },
          { value: "MEDIUM", label: "Medium" },
          { value: "HIGH", label: "High" },
          { value: "CRITICAL", label: "Critical" },
        ],
      },
      { key: "location", label: "Location", type: "text", required: true },
      {
        key: "correctiveAction",
        label: "Immediate corrective action",
        type: "textarea",
        required: true,
        wide: true,
      },
    ],
  },
};

const STATUS_LABELS: Record<WorkflowStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  ORDERED: "Ordered",
  RECEIVED: "Received",
  PAID: "Paid",
  RECONCILED: "Reconciled",
  OPEN: "Open",
  UNDER_REVIEW: "Under review",
  CONTAINED: "Contained",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string): string {
  return isObject(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}

function isWorkflow(value: unknown): value is Workflow {
  const workflowTypes = Object.values(WORKFLOW_MODULES).map(({ type }) => type);
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.reference === "string" &&
    typeof value.title === "string" &&
    typeof value.workflowType === "string" &&
    workflowTypes.some((type) => type === value.workflowType) &&
    parseWorkflowStatus(value.status) !== null &&
    (typeof value.description === "string" || value.description === null) &&
    (typeof value.counterparty === "string" || value.counterparty === null) &&
    (typeof value.amount === "string" || value.amount === null) &&
    (typeof value.currency === "string" || value.currency === null) &&
    (typeof value.dueDate === "string" || value.dueDate === null) &&
    typeof value.departmentId === "string" &&
    isObject(value.department) &&
    typeof value.department.name === "string" &&
    (isObject(value.createdBy) && typeof value.createdBy.name === "string" ||
      value.createdBy === null) &&
    isObject(value.details) &&
    Object.values(value.details).every(
      (detail) => typeof detail === "string" || typeof detail === "number",
    ) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function formatDate(value: string | null): string {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Invalid date"
    : date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}

function statusTone(status: WorkflowStatus): string {
  if (["APPROVED", "RECEIVED", "PAID", "RECONCILED", "COMPLETED", "CLOSED"].includes(status)) {
    return "green";
  }
  if (["REJECTED", "CANCELLED", "CRITICAL", "HIGH"].includes(status)) {
    return "orange";
  }
  return "blue";
}

function nextActions(module: WorkflowModule, status: WorkflowStatus): WorkflowStatus[] {
  const candidates: WorkflowStatus[] = [
    "SUBMITTED",
    "APPROVED",
    "REJECTED",
    "ORDERED",
    "RECEIVED",
    "PAID",
    "RECONCILED",
    "UNDER_REVIEW",
    "CONTAINED",
    "IN_PROGRESS",
    "COMPLETED",
    "CLOSED",
    "CANCELLED",
  ];
  return candidates.filter((next) =>
    canTransitionWorkflow(WORKFLOW_MODULES[module].type, status, next),
  );
}

export default function WorkflowWorkspace({
  module,
  page,
}: {
  module: WorkflowModule;
  page: string;
}) {
  const settings = WORKFLOW_MODULES[module];
  const formDefinition = FORMS[module];
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selected, setSelected] = useState<Workflow | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [permissions, setPermissions] = useState({
    canCreate: false,
    canManage: false,
    canApprove: false,
    canReconcile: false,
  });
  const [departmentId, setDepartmentId] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [formOpen, setFormOpen] = useState(false);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("NGN");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [decisionNote, setDecisionNote] = useState("");

  const loadWorkflows = useCallback(async () => {
    const response = await fetch(
      `/api/workflows?module=${encodeURIComponent(module)}`,
      { cache: "no-store" },
    );
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(errorFrom(result, "Workflow records could not be loaded."));
    if (
      !isObject(result) ||
      !Array.isArray(result.workflows) ||
      !result.workflows.every(isWorkflow) ||
      typeof result.canCreate !== "boolean" ||
      typeof result.canManage !== "boolean" ||
      typeof result.canApprove !== "boolean" ||
      typeof result.canReconcile !== "boolean"
    ) {
      throw new Error("The workflow response was invalid.");
    }
    setWorkflows(result.workflows);
    setPermissions({
      canCreate: result.canCreate,
      canManage: result.canManage,
      canApprove: result.canApprove,
      canReconcile: result.canReconcile,
    });
  }, [module]);

  const loadDepartments = useCallback(async () => {
    const response = await fetch("/api/departments", { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(errorFrom(result, "Department access could not be loaded."));
    if (!isObject(result) || !Array.isArray(result.departments)) {
      throw new Error("The department response was invalid.");
    }
    const loaded: Department[] = [];
    for (const department of result.departments) {
      if (
        !isObject(department) ||
        typeof department.id !== "string" ||
        typeof department.name !== "string"
      ) {
        throw new Error("The department response was invalid.");
      }
      loaded.push({ id: department.id, name: department.name });
    }
    setDepartments(loaded);
    setDepartmentId((current) => current || loaded[0]?.id || "");
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const response = await fetch(
      `/api/workflows/${encodeURIComponent(id)}?module=${encodeURIComponent(module)}`,
      { cache: "no-store" },
    );
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(errorFrom(result, "Workflow details could not be loaded."));
    if (
      !isObject(result) ||
      !isWorkflow(result.workflow) ||
      !Array.isArray(result.auditEvents) ||
      typeof result.canManage !== "boolean" ||
      typeof result.canApprove !== "boolean" ||
      typeof result.canReconcile !== "boolean"
    ) {
      throw new Error("The workflow detail response was invalid.");
    }
    const canManage = result.canManage;
    const canApprove = result.canApprove;
    const canReconcile = result.canReconcile;
    setSelected(result.workflow);
    setAuditEvents(
      result.auditEvents.filter(
        (event): event is AuditEvent =>
          isObject(event) &&
          typeof event.id === "string" &&
          typeof event.action === "string" &&
          typeof event.createdAt === "string" &&
          (typeof event.actorLabel === "string" || event.actorLabel === null) &&
          (typeof event.summary === "string" || event.summary === null) &&
          (isObject(event.changes) || event.changes === null),
      ),
    );
    setPermissions((current) => ({
      ...current,
      canManage,
      canApprove,
      canReconcile,
    }));
  }, [module]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setMessage("");
      try {
        await Promise.all([loadWorkflows(), loadDepartments()]);
      } catch (error) {
        if (!cancelled) {
          setMessage(error instanceof Error ? error.message : "Workflow data could not be loaded.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [loadDepartments, loadWorkflows]);

  const statuses = useMemo(
    () => [...new Set(workflows.map((workflow) => workflow.status))],
    [workflows],
  );
  const shown = useMemo(
    () =>
      workflows.filter(
        (workflow) => statusFilter === "ALL" || workflow.status === statusFilter,
      ),
    [statusFilter, workflows],
  );

  function resetForm() {
    setTitle("");
    setDescription("");
    setDueDate("");
    setAmount("");
    setCurrency("NGN");
    setFormValues({});
    setFormOpen(false);
  }

  async function createWorkflow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    const details: Record<string, string | number> = {};
    for (const field of formDefinition.fields) {
      if (
        (module === "FINANCE" &&
          ["payee", "amount", "currency"].includes(field.key)) ||
        (module === "FLEET" &&
          ["vehicleRef", "amount", "currency"].includes(field.key))
      ) {
        continue;
      }
      const value = formValues[field.key] ?? "";
      if (!value) continue;
      details[field.key] =
        field.type === "number" ? Number(value) : value;
    }
    const counterpartyField =
      module === "FINANCE" ? "payee" : module === "FLEET" ? "vehicleRef" : null;
    const body = {
      departmentId,
      title,
      description,
      counterparty: counterpartyField
        ? formValues[counterpartyField] ?? ""
        : null,
      amount: amount ? Number(amount) : null,
      currency: currency || null,
      dueDate: dueDate || null,
      details,
    };
    try {
      const response = await fetch(
        `/api/workflows?module=${encodeURIComponent(module)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The workflow record could not be saved."));
      if (!isObject(result) || !isWorkflow(result.workflow)) {
        throw new Error("The saved workflow response was invalid.");
      }
      await loadWorkflows();
      await loadDetail(result.workflow.id);
      resetForm();
      setMessage(`${result.workflow.reference} was created.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The workflow record could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function transition(status: WorkflowStatus) {
    if (!selected) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/workflows/${encodeURIComponent(selected.id)}?module=${encodeURIComponent(module)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status,
            ...((status === "APPROVED" || status === "REJECTED") && decisionNote.trim()
              ? { decisionNote }
              : {}),
          }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The workflow transition failed."));
      await Promise.all([loadWorkflows(), loadDetail(selected.id)]);
      setDecisionNote("");
      setMessage(`${selected.reference} moved to ${STATUS_LABELS[status]}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The workflow transition failed.");
    } finally {
      setSaving(false);
    }
  }

  function canTransitionTo(status: WorkflowStatus): boolean {
    if (status === "APPROVED" || status === "REJECTED") {
      return permissions.canApprove;
    }
    if (status === "RECONCILED") return permissions.canReconcile;
    if (status === "PAID") return permissions.canApprove;
    if (
      module === "HR" &&
      status === "CANCELLED" &&
      selected?.createdBy?.name
    ) {
      return permissions.canManage;
    }
    return permissions.canManage;
  }

  usePageIntent(page, permissions.canCreate && departments.length > 0, { create: () => { setFormOpen(true); } });

  return (
    <div className="module-page">
      {selected && (
        <button className="back-link" onClick={() => { setSelected(null); setDecisionNote(""); }}>
          <ArrowLeft /> Workflow register
        </button>
      )}
      <section className="module-hero">
        <div>
          <h1>{selected ? selected.title : settings.label}</h1>
        </div>
        {!selected && permissions.canCreate && departments.length > 0 && (
          <button
            className="primary-button"
            type="button"
            onClick={() => setFormOpen(true)}
            disabled={loading}
          >
            <Plus /> New request
          </button>
        )}
      </section>

      {module === "FINANCE" && departments.length === 0 && (
        <div className="document-notice">
          <span>
            Finance read-only oversight uses the explicit finance-wide permission.
            Creating or changing records still requires finance department membership.
          </span>
        </div>
      )}
      {module === "PROCUREMENT" && (
        <div className="document-notice">
          <span>
            This page tracks requisition statuses only. Ordered and Received do not create
            purchase orders or goods receipt notes, and do not track delivered quantities.
          </span>
        </div>
      )}
      {message && <p className="upload-message" role="status">{message}</p>}

      {formOpen && (
        <form className="workflow-panel" onSubmit={(event) => void createWorkflow(event)}>
          <div className="workflow-head">
            <div>
              <h2>Create {settings.label} record</h2>
            </div>
            <button
              className="icon-button"
              type="button"
              onClick={resetForm}
              aria-label="Close form"
            >
              <X />
            </button>
          </div>
          <div className="form-grid">
            <label>
              Department
              <select
                value={departmentId}
                onChange={(event) => setDepartmentId(event.target.value)}
                required
              >
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>{department.name}</option>
                ))}
              </select>
            </label>
            <label>
              {formDefinition.titleLabel}
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                required
                autoFocus
              />
            </label>
            {module !== "HR" && (
              <label className="wide">
                Description / context
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={10000}
                />
              </label>
            )}
            {formDefinition.fields.map((field) => (
              <label className={field.wide ? "wide" : undefined} key={field.key}>
                {field.label}
                {field.type === "select" ? (
                  <select
                    value={formValues[field.key] ?? ""}
                    onChange={(event) =>
                      setFormValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    required={field.required}
                  >
                    <option value="">Select...</option>
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    value={formValues[field.key] ?? ""}
                    onChange={(event) =>
                      setFormValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    required={field.required}
                    maxLength={5000}
                  />
                ) : (
                  <input
                    type={field.type}
                    value={formValues[field.key] ?? ""}
                    onChange={(event) =>
                      setFormValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    required={field.required}
                    min={field.type === "number" ? 0 : undefined}
                    step={field.key === "amount" ? "0.01" : "1"}
                  />
                )}
              </label>
            ))}
            {(module === "PROCUREMENT" || module === "FINANCE" || module === "FLEET") && (
              <>
                {module !== "FLEET" && (
                  <label>
                    {module === "FINANCE" ? "Payment amount" : "Estimated amount"}
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      required
                    />
                  </label>
                )}
                <label>
                  Currency
                  <input
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                    maxLength={3}
                    required={module !== "FLEET" || Boolean(amount)}
                  />
                </label>
              </>
            )}
            {(module === "PROCUREMENT" || module === "FINANCE" || module === "FLEET") && (
              <label>
                {module === "PROCUREMENT" ? "Required by" : module === "FINANCE" ? "Payment due" : "Scheduled by"}
                <input
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </label>
            )}
            {module === "FLEET" && (
              <label>
                Estimated cost (optional)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </label>
            )}
          </div>
          <div className="form-actions">
            <button className="secondary-button" type="button" onClick={resetForm}>Cancel</button>
            <button className="primary-button" type="submit" disabled={saving || !departmentId}>
              <Check /> {saving ? "Saving..." : "Save request"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="upload-message" role="status">Loading workflow records...</p>
      ) : selected ? (
        <section className="detail-view">
          <div className="detail-head">
            <div>
                            <h2>{selected.title}</h2>
              <p>{selected.description || selected.counterparty || "No additional description."}</p>
            </div>
            <div className="detail-head-actions">
              <DownloadLink format="docx" params={{ source: "workflow", module, id: selected.id }} />
              <span className={`badge ${statusTone(selected.status)}`}>
                {STATUS_LABELS[selected.status]}
              </span>
            </div>
          </div>
          <div className="detail-columns">
            <div><span>Reference</span><strong>{selected.reference}</strong></div>
            <div><span>Department</span><strong>{selected.department.name}</strong></div>
            <div><span>Requested by</span><strong>{selected.createdBy?.name || "Former user"}</strong></div>
            <div><span>Amount / payee or asset</span><strong>{selected.amount ? `${selected.currency} ${selected.amount}` : selected.counterparty || "Not recorded"}</strong></div>
            <div><span>Due / scheduled</span><strong>{formatDate(selected.dueDate)}</strong></div>
            {Object.entries(selected.details).map(([key, value]) => (
              <div key={key}><span>{key.replaceAll(/([A-Z])/g, " $1")}</span><strong>{String(value)}</strong></div>
            ))}
          </div>
          {nextActions(module, selected.status).some(
            (status) => (status === "APPROVED" || status === "REJECTED") && canTransitionTo(status),
          ) && (
            <label>
              Decision note (optional)
              <textarea
                value={decisionNote}
                onChange={(event) => setDecisionNote(event.target.value)}
                maxLength={1000}
                disabled={saving}
              />
            </label>
          )}
          <div className="form-actions">
            {nextActions(module, selected.status)
              .filter(canTransitionTo)
              .map((status) => (
                <button
                  key={status}
                  className={["APPROVED", "RECEIVED", "PAID", "RECONCILED", "COMPLETED", "CLOSED"].includes(status)
                    ? "primary-button"
                    : "secondary-button"}
                  type="button"
                  disabled={saving}
                  onClick={() => void transition(status)}
                >
                  {STATUS_LABELS[status]}
                </button>
              ))}
          </div>
          <div className="workflow-panel">
            <h3>Audit history</h3>
            {auditEvents.length === 0 ? (
              <p>No audit events are available.</p>
            ) : (
              <ol>
                {auditEvents.map((event) => (
                  <li key={event.id}>
                    <strong>{event.action}</strong>, {event.actorLabel || "Former user"}
                    <p>{event.summary || "Workflow updated"}, {formatDate(event.createdAt)}</p>
                    {typeof event.changes?.decisionNote === "string" && (
                      <p>Decision note: {event.changes.decisionNote}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>
      ) : (
        <>
          {departments.length === 0 && (
            <div className="empty-state">
              <h3>{module === "FINANCE" ? "Read-only finance oversight" : "No department access"}</h3>
              <p>
                {module === "FINANCE"
                  ? "Records are visible only through the explicit finance-wide read permission. Department membership is required to create or update payments."
                  : "This workflow requires membership in the relevant department."}
              </p>
            </div>
          )}
          <div className="module-toolbar">
            <div>
              <h2>{page === "Dashboard" ? settings.label : page}</h2>
            </div>
            <DownloadLink format="xlsx" params={{ source: "workflow", module, page: page === "Dashboard" ? undefined : page }} />
            <label className="filter-select">
              Status
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="ALL">All statuses</option>
                {statuses.map((status) => (
                  <option key={status} value={status}>{STATUS_LABELS[status]}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="record-grid">
            {shown.map((workflow) => (
              <button
                className="record-card"
                key={workflow.id}
                onClick={() => void loadDetail(workflow.id).catch((error: unknown) =>
                  setMessage(error instanceof Error ? error.message : "Workflow details could not be loaded."),
                )}
              >
                <span className="record-id">{workflow.reference}, {workflow.department.name}</span>
                <span className={`badge ${statusTone(workflow.status)}`}>
                  {STATUS_LABELS[workflow.status]}
                </span>
                <h3>{workflow.title}</h3>
                <p>{workflow.counterparty || workflow.createdBy?.name || "Department workflow"}</p>
                <small>
                  {workflow.amount ? `${workflow.currency} ${workflow.amount}, ` : ""}
                  {formatDate(workflow.dueDate)}
                </small>
                <ArrowUpRight />
              </button>
            ))}
            {shown.length === 0 && (
              <div className="empty-state">
                <h3>No workflow records found</h3>
                <p>No records are available in the departments you can access.</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
