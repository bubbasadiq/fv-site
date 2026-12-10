"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import HistoryList from "@/components/history-list";
import { formatNumber, plural } from "@/lib/ui/format";
import VehicleDocuments from "@/components/vehicle-documents";
import SubcontractorSummary from "@/components/subcontractor-summary";
import DownloadLink from "@/components/download-link";
import { ArrowLeft, ArrowUpRight, Check, Download, Pencil, Plus, Upload, X } from "lucide-react";
import { getRegister } from "@/lib/registers/definitions";
import { humanize, optionLabel, statusLabel, statusTone, type FieldDef, type OfferedTransition, type RegisterDef } from "@/lib/registers/types";
import { usePageIntent } from "@/lib/ui/intents";

type Department = { id: string; name: string };
type Entry = {
  id: string;
  reference: string;
  title: string;
  status: string;
  data: Record<string, string | number>;
  version: number;
  departmentId: string;
  department: { name: string };
  createdBy: { name: string } | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  editReason?: string | null;
  canAttach?: boolean;
  transitions: OfferedTransition[];
};
type Person = { id: string; name: string; departmentIds: string[] };
type AuditEvent = { id: string; action: string; actorLabel: string | null; summary: string | null; changes: Record<string, unknown> | null; createdAt: string };
type Attachment = { id: string; originalFilename: string; contentType: string; sizeBytes: number; createdAt: string; uploadedBy: { name: string } | null };
type RefOption = { id: string; label: string; departmentId: string };

const MONEY = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatDate(value: string | null | undefined): string {
  if (!value) return "Not set";
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

function formatValue(field: FieldDef, entry: Pick<Entry, "data">, refLabels: Record<string, string>): string {
  const value = entry.data[field.key];
  if (value === undefined || value === null || value === "") return "Not set";
  switch (field.type) {
    case "money": {
      const currency = typeof entry.data.currency === "string" ? entry.data.currency : "";
      return `${currency} ${MONEY.format(Number(value))}`.trim();
    }
    case "date":
      return formatDate(String(value));
    case "select":
    case "yesno":
      return optionLabel(field, String(value));
    case "ref":
      return refLabels[String(value)] ?? "Record unavailable";
    case "user":
      return refLabels[String(value)] ?? "Former member";
    case "timestamp":
      return new Date(String(value)).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    case "integer":
    case "decimal":
      return formatNumber(Number(value));
    default:
      return String(value);
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || "The request failed.");
  return body as T;
}

export default function RegisterWorkspace({ registerKey }: { registerKey: string }) {
  const def = getRegister(registerKey) as RegisterDef;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [refLabels, setRefLabels] = useState<Record<string, string>>({});
  const [departments, setDepartments] = useState<Department[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [createReason, setCreateReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [mode, setMode] = useState<"list" | "create" | "detail" | "edit">("list");
  const [selected, setSelected] = useState<Entry | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await readJson<{ entries: Entry[]; refLabels: Record<string, string>; departments: Department[]; canCreate: boolean; createReason: string | null }>(
        await fetch(`/api/registers/${def.key}`, { cache: "no-store" }),
      );
      setEntries(result.entries);
      setRefLabels(result.refLabels);
      setDepartments(result.departments);
      setCanCreate(result.canCreate);
      setCreateReason(result.createReason);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [def.key]);

  useEffect(() => {
    setMode("list");
    setSelected(null);
    setMessage("");
    setQuery("");
    setStatusFilter("ALL");
    void load();
  }, [load]);

  const openDetail = useCallback(async (id: string) => {
    try {
      const result = await readJson<{ entry: Entry; auditEvents: AuditEvent[]; attachments: Attachment[]; refLabels: Record<string, string> }>(
        await fetch(`/api/registers/${def.key}/${id}`, { cache: "no-store" }),
      );
      setSelected(result.entry);
      setAuditEvents(result.auditEvents);
      setAttachments(result.attachments);
      setRefLabels((current) => ({ ...current, ...result.refLabels }));
      setMode("detail");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The record could not be loaded.");
    }
  }, [def.key]);

  usePageIntent(def.page, !loading, {
    create: () => {
      if (canCreate) {
        setMode("create");
        setMessage("");
      } else if (createReason) {
        setMessage(createReason);
      }
    },
    open: (id) => void openDetail(id),
  });

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== "ALL" && entry.status !== statusFilter) return false;
      if (!needle) return true;
      const haystack = [entry.reference, entry.title, entry.department.name, ...def.fields.map((field) => formatValue(field, entry, refLabels))]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [entries, statusFilter, query, def.fields, refLabels]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const entry of entries) result[entry.status] = (result[entry.status] ?? 0) + 1;
    return result;
  }, [entries]);

  return (
    <div className="module-page">
      {mode !== "list" && (
        <button className="back-link" onClick={() => { setMode("list"); setSelected(null); setMessage(""); }}>
          <ArrowLeft /> Back to {def.page}
        </button>
      )}
      {mode !== "detail" && <section className="module-hero">
        <div>
          <h1>{def.page}</h1>
        </div>
        {mode === "list" && (
          <div className="hero-action">
            <button className="primary-button" disabled={!canCreate || loading} onClick={() => { setMode("create"); setMessage(""); }}>
              <Plus /> New {def.noun}
            </button>
            {!loading && !canCreate && createReason && <small className="action-reason">{createReason}</small>}
          </div>
        )}
      </section>}

      {message && <p className="upload-message" role="status">{message}</p>}

      {mode === "create" && (
        <EntryForm
          def={def}
          departments={departments}
          onCancel={() => setMode("list")}
          onSaved={async (entry) => {
            setMessage(`${humanize(def.noun)} ${entry.reference} saved.`);
            await load();
            await openDetail(entry.id);
          }}
        />
      )}

      {mode === "edit" && selected && (
        <EntryForm
          def={def}
          departments={departments}
          entry={selected}
          onCancel={() => setMode("detail")}
          onSaved={async (entry) => {
            setMessage(`${entry.reference} updated.`);
            await load();
            await openDetail(entry.id);
          }}
        />
      )}

      {mode === "detail" && selected && (
        <EntryDetail
          def={def}
          entry={selected}
          refLabels={refLabels}
          auditEvents={auditEvents}
          attachments={attachments}
          onEdit={() => setMode("edit")}
          onChanged={async (text) => {
            setMessage(text);
            await load();
            await openDetail(selected.id);
          }}
          onError={setMessage}
        />
      )}

      {mode === "list" && (
        <>
          <div className="module-toolbar">
            <div>
              <h2>{entries.length} {entries.length === 1 ? def.noun : plural(def.noun)}</h2>
            </div>
            <div className="filter-row">
              <DownloadLink format="xlsx" params={{ source: "register", key: def.key }} />
              <label className="filter-select">
                Search
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${def.page.toLowerCase()}`} />
              </label>
              <label className="filter-select">
                Status
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="ALL">All statuses</option>
                  {def.statuses.map((status) => (
                    <option key={status} value={status}>{statusLabel(def, status)}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          {loading ? (
            <p className="upload-message" role="status">Loading {def.page.toLowerCase()}...</p>
          ) : (
            <div className="record-grid">
              {shown.map((entry) => (
                <button className="record-card" key={entry.id} onClick={() => void openDetail(entry.id)}>
                  <span className="record-id">{entry.reference}, {entry.department.name}</span>
                  <span className={`badge ${statusTone(entry.status)}`}>{statusLabel(def, entry.status)}</span>
                  <h3>{entry.title}</h3>
                  <p>
                    {def.summary
                      .map((key) => def.fields.find((field) => field.key === key))
                      .filter((field): field is FieldDef => Boolean(field) && entry.data[field!.key] !== undefined)
                      .slice(0, 2)
                      .map((field) => formatValue(field, entry, refLabels))
                      .join(", ") || "No details recorded"}
                  </p>
                  <small>
                    {def.summary
                      .slice(2)
                      .map((key) => def.fields.find((field) => field.key === key))
                      .filter((field): field is FieldDef => Boolean(field) && entry.data[field!.key] !== undefined)
                      .map((field) => `${field.label}: ${formatValue(field, entry, refLabels)}`)
                      .join(", ") || `Updated ${formatDate(entry.updatedAt)}`}
                  </small>
                  <ArrowUpRight />
                </button>
              ))}
              {shown.length === 0 && (
                <div className="empty-state">
                  <h3>No {def.page.toLowerCase()} found</h3>
                  <p>{entries.length === 0 ? `No ${plural(def.noun)} have been recorded in your departments yet.` : "Try another search or status."}</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function usePeople(def: RegisterDef) {
  const [people, setPeople] = useState<Person[] | "unavailable" | undefined>(undefined);
  useEffect(() => {
    if (!def.fields.some((field) => field.type === "user")) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await readJson<{ people: Person[] }>(await fetch(`/api/registers/${def.key}/people`, { cache: "no-store" }));
        if (!cancelled) setPeople(result.people);
      } catch {
        if (!cancelled) setPeople("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [def]);
  return people;
}

function useRefOptions(def: RegisterDef) {
  const [options, setOptions] = useState<Record<string, RefOption[] | "unavailable">>({});
  useEffect(() => {
    let cancelled = false;
    const keys = [...new Set(def.fields.filter((field) => field.type === "ref").map((field) => field.ref!))];
    void Promise.all(
      keys.map(async (key) => {
        try {
          const result = await readJson<{ entries: Entry[] }>(await fetch(`/api/registers/${key}`, { cache: "no-store" }));
          const target = getRegister(key);
          // Shared records (for example approved subcontractors) can be chosen from any department.
          const shared = (entry: Entry) => Boolean(target?.sharedWhen && target.sharedWhen.statuses.includes(entry.status)
            && (!target.sharedWhen.field || entry.data[target.sharedWhen.field.key] === target.sharedWhen.field.equals));
          return [key, result.entries.map((entry) => ({ id: entry.id, label: `${entry.reference}, ${entry.title}`, departmentId: shared(entry) ? "*" : entry.departmentId }))] as const;
        } catch {
          return [key, "unavailable"] as const;
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setOptions(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [def]);
  return options;
}

function EntryForm({
  def,
  departments,
  entry,
  onCancel,
  onSaved,
}: {
  def: RegisterDef;
  departments: Department[];
  entry?: Entry;
  onCancel: () => void;
  onSaved: (entry: Entry) => Promise<void>;
}) {
  const [departmentId, setDepartmentId] = useState(entry?.departmentId ?? departments[0]?.id ?? "");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const field of def.fields) {
      const value = entry?.data[field.key];
      initial[field.key] = value === undefined ? (field.type === "currency" ? "NGN" : "") : String(value);
    }
    return initial;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const refOptions = useRefOptions(def);
  const people = usePeople(def);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const data: Record<string, string | number> = {};
    for (const field of def.fields) {
      if (field.system) continue;
      const raw = values[field.key]?.trim() ?? "";
      if (!raw) continue;
      data[field.key] = field.type === "integer" || field.type === "decimal" ? Number(raw) : raw;
    }
    try {
      const response = entry
        ? await fetch(`/api/registers/${def.key}/${entry.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "update", version: entry.version, title, data }),
          })
        : await fetch(`/api/registers/${def.key}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ departmentId, title, data }),
          });
      const result = await readJson<{ entry: Entry }>(response);
      await onSaved(result.entry);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The record could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
      <div className="workflow-head">
        <h2>{entry ? `Edit ${entry.reference}` : `New ${def.noun}`}</h2>
        <button className="icon-button" type="button" onClick={onCancel} aria-label="Close form"><X /></button>
      </div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      <div className="form-grid">
        {!entry && (
          <label>
            Department
            <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} required>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>{department.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className={entry ? "wide" : undefined}>
          {def.titleLabel}
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required />
        </label>
        {def.fields.filter((field) => !field.system).map((field) => (
          <label className={field.wide || field.type === "textarea" ? "wide" : undefined} key={field.key}>
            {field.label}{field.required ? "" : " (optional)"}
            <FieldInput
              field={field}
              value={values[field.key] ?? ""}
              onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
              refOptions={field.type === "ref" ? refOptions[field.ref!] : undefined}
              people={field.type === "user" ? people : undefined}
              departmentId={entry?.departmentId ?? departmentId}
            />
            {field.help && <small>{field.help}</small>}
          </label>
        ))}
      </div>
      <div className="form-actions">
        <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>
        <button className="primary-button" type="submit" disabled={saving || (!entry && !departmentId)}>
          <Check /> {saving ? "Saving..." : entry ? "Save changes" : `Save ${def.noun}`}
        </button>
      </div>
    </form>
  );
}

function FieldInput({
  field,
  value,
  onChange,
  refOptions,
  people,
  departmentId,
}: {
  field: FieldDef;
  value: string;
  onChange: (value: string) => void;
  refOptions?: RefOption[] | "unavailable";
  people?: Person[] | "unavailable";
  departmentId: string;
}) {
  switch (field.type) {
    case "user": {
      if (people === "unavailable") return <select disabled><option>People could not be loaded</option></select>;
      const options = (people ?? []).filter((person) => person.departmentIds.includes(departmentId));
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} required={field.required}>
          <option value="">{people ? (options.length ? "Select a person..." : "No one else in this department") : "Loading..."}</option>
          {options.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      );
    }
    case "textarea":
      return <textarea value={value} onChange={(event) => onChange(event.target.value)} maxLength={field.maxLength ?? 5000} required={field.required} />;
    case "select":
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} required={field.required}>
          <option value="">Select...</option>
          {field.options?.map((option) => <option key={option} value={option}>{optionLabel(field, option)}</option>)}
        </select>
      );
    case "yesno":
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} required={field.required}>
          <option value="">Select...</option>
          <option value="YES">Yes</option>
          <option value="NO">No</option>
        </select>
      );
    case "currency":
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} required={field.required}>
          {["NGN", "USD", "EUR", "GBP"].map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      );
    case "ref": {
      if (refOptions === "unavailable") {
        return <select disabled><option>You cannot view these records</option></select>;
      }
      const options = (refOptions ?? []).filter((option) => option.departmentId === departmentId || option.departmentId === "*");
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} required={field.required}>
          <option value="">{refOptions ? (options.length ? "Select..." : "No records in this department") : "Loading..."}</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      );
    }
    case "integer":
      return <input type="number" step="1" min={field.min} max={field.max} value={value} onChange={(event) => onChange(event.target.value)} required={field.required} />;
    case "decimal":
    case "money":
      return <input type="number" step="0.01" min={field.min ?? 0} max={field.max} value={value} onChange={(event) => onChange(event.target.value)} required={field.required} />;
    case "date":
      return <input type="date" value={value} onChange={(event) => onChange(event.target.value)} required={field.required} />;
    case "email":
      return <input type="email" value={value} onChange={(event) => onChange(event.target.value)} maxLength={254} required={field.required} />;
    case "phone":
      return <input type="tel" value={value} onChange={(event) => onChange(event.target.value)} maxLength={20} required={field.required} />;
    default:
      return <input value={value} onChange={(event) => onChange(event.target.value)} maxLength={field.maxLength ?? 160} required={field.required} />;
  }
}

function EntryDetail({
  def,
  entry,
  refLabels,
  auditEvents,
  attachments,
  onEdit,
  onChanged,
  onError,
}: {
  def: RegisterDef;
  entry: Entry;
  refLabels: Record<string, string>;
  auditEvents: AuditEvent[];
  attachments: Attachment[];
  onEdit: () => void;
  onChanged: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed = entry.transitions.filter((transition) => transition.allowed);
  const blocked = entry.transitions.filter((transition) => !transition.allowed);
  const needsNote = allowed.some((transition) => transition.requireNote);
  const noteLabel = allowed.some((transition) => transition.noteField)
    ? "Note or outcome (required for some actions)"
    : "Note (required for some actions)";
  const reasons = [...new Set(blocked.map((transition) => transition.reason).filter((reason): reason is string => Boolean(reason)))];

  async function transition(target: OfferedTransition) {
    if (target.requireNote && !note.trim()) {
      onError(`Add a note before you ${target.label.toLowerCase()}.`);
      return;
    }
    setBusy(true);
    try {
      await readJson(await fetch(`/api/registers/${def.key}/${entry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "transition", version: entry.version, status: target.to, note: note.trim() || null }),
      }));
      setNote("");
      await onChanged(`${entry.reference}: ${target.label.toLowerCase()} done.`);
    } catch (error) {
      onError(error instanceof Error ? error.message : "The status could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    setBusy(true);
    const form = new FormData();
    form.append("file", file);
    try {
      await readJson(await fetch(`/api/registers/${def.key}/${entry.id}/attachments`, { method: "POST", body: form }));
      await onChanged(`${file.name} attached.`);
    } catch (error) {
      onError(error instanceof Error ? error.message : "The file could not be uploaded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="detail-view">
      <div className="detail-head">
        <div>
          <h1>{entry.title}</h1>
        </div>
        <div className="detail-head-actions">
          <DownloadLink format="docx" params={{ source: "register", key: def.key, id: entry.id }} />
          <span className={`badge ${statusTone(entry.status)}`}>{statusLabel(def, entry.status)}</span>
        </div>
      </div>
      <div className="detail-columns">
        <div><span>Reference</span><strong>{entry.reference}</strong></div>
        <div><span>Department</span><strong>{entry.department.name}</strong></div>
        <div><span>Created by</span><strong>{entry.createdBy?.name || "Former user"}</strong></div>
        <div><span>Created</span><strong>{formatDate(entry.createdAt)}</strong></div>
        {def.fields.filter((field) => !field.system || entry.data[field.key] !== undefined).map((field) => (
          <div key={field.key} className={field.type === "textarea" ? "wide" : undefined}>
            <span>{field.label}</span>
            <strong>{formatValue(field, entry, refLabels)}</strong>
          </div>
        ))}
      </div>

      {(entry.canEdit || entry.editReason || entry.transitions.length > 0) && (
        <div className="action-panel">
          {needsNote && (
            <label className="action-note">
              {noteLabel}
              <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} disabled={busy} />
            </label>
          )}
          <div className="form-actions">
            {(entry.canEdit || (entry.editReason && def.editable.includes(entry.status))) && (
              <button className="secondary-button" type="button" onClick={onEdit} disabled={busy || !entry.canEdit} title={entry.editReason ?? undefined}>
                <Pencil /> Edit
              </button>
            )}
            {entry.transitions.map((target) => (
              <button
                key={target.to}
                type="button"
                className={target.level === "approve" || /(Approve|Accept|Mark completed|Mark done|Mark won|Mark awarded)/.test(target.label) ? "primary-button" : "secondary-button"}
                disabled={busy || !target.allowed}
                title={target.reason ?? undefined}
                onClick={() => void transition(target)}
              >
                {target.label}
              </button>
            ))}
          </div>
          {(reasons.length > 0 || (!entry.canEdit && entry.editReason && def.editable.includes(entry.status))) && (
            <ul className="action-reasons">
              {reasons.map((reason) => <li key={reason}>{reason}</li>)}
              {!entry.canEdit && entry.editReason && def.editable.includes(entry.status) && !reasons.includes(entry.editReason) && <li>{entry.editReason}</li>}
            </ul>
          )}
        </div>
      )}

      {def.attachments && (
        <div className="workflow-panel">
          <h3>Files</h3>
          {attachments.length === 0 ? (
            <p>No files attached.</p>
          ) : (
            <ul className="document-list">
              {attachments.map((attachment) => (
                <li className="document-row" key={attachment.id}>
                  <div className="document-copy">
                    <strong>{attachment.originalFilename}</strong>
                    <small>{Math.ceil(attachment.sizeBytes / 1024)} KB, {attachment.uploadedBy?.name || "former user"}, {formatDate(attachment.createdAt)}</small>
                  </div>
                  <a className="secondary-button" href={`/api/registers/${def.key}/${entry.id}/attachments/${attachment.id}`}>
                    <Download /> Download
                  </a>
                </li>
              ))}
            </ul>
          )}
          {entry.canAttach && (
            <label className="upload-button">
              <Upload /> {busy ? "Working..." : "Attach file"}
              <input
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,.webp"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void upload(file);
                }}
              />
            </label>
          )}
        </div>
      )}

      {def.key === "logistics.vehicles" && <VehicleDocuments vehicleRef={entry.reference} departmentId={entry.departmentId} />}
      {def.key === "subcontract.register" && <SubcontractorSummary subcontractorId={entry.id} />}
      <HistoryList events={auditEvents} />
    </section>
  );
}
