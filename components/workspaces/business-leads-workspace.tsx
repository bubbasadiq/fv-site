"use client";

import RecordSide from "@/components/record-side";
import DataView from "@/components/data-view";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import HistoryList from "@/components/history-list";
import DownloadLink from "@/components/download-link";
import { usePageIntent } from "@/lib/ui/intents";
import { ArrowLeft, ArrowUpRight, Plus, X } from "lucide-react";
import { isLeadStatus, LEAD_STATUSES, LEAD_TRANSITIONS, type LeadStatus } from "@/lib/validation/business-leads";

type Department = { id: string; name: string };
type Lead = {
  id: string;
  organisation: string;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  followUpDate: string | null;
  status: LeadStatus;
  version: number;
  departmentId: string;
  department: { name: string };
};
type Audit = { id: string; action: string; actorLabel: string | null; createdAt: string; changes: unknown };
type FormValues = {
  organisation: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  notes: string;
  followUpDate: string;
  status: LeadStatus;
};

const LABELS: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  DISQUALIFIED: "Disqualified",
};
const EMPTY: FormValues = {
  organisation: "", contactName: "", contactEmail: "", contactPhone: "",
  notes: "", followUpDate: "", status: "NEW",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isLead(value: unknown): value is Lead {
  return isObject(value) &&
    typeof value.id === "string" && typeof value.organisation === "string" &&
    typeof value.contactName === "string" &&
    (value.contactEmail === null || typeof value.contactEmail === "string") &&
    (value.contactPhone === null || typeof value.contactPhone === "string") &&
    (value.notes === null || typeof value.notes === "string") &&
    (value.followUpDate === null || typeof value.followUpDate === "string") &&
    isLeadStatus(value.status) && typeof value.version === "number" &&
    typeof value.departmentId === "string" && isObject(value.department) &&
    typeof value.department.name === "string";
}
async function responseJson(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new Error(isObject(body) && typeof body.error === "string" ? body.error : "The request failed.");
  }
  return body;
}

export default function BusinessLeadsWorkspace() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [departmentId, setDepartmentId] = useState("");
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const loadList = useCallback(async () => {
    const body = await responseJson(await fetch("/api/business-leads", { cache: "no-store" }));
    if (!isObject(body) || !Array.isArray(body.leads) || !body.leads.every(isLead) || typeof body.canManage !== "boolean") {
      throw new Error("The business lead response was invalid.");
    }
    setLeads(body.leads);
    setCanManage(body.canManage);
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const body = await responseJson(await fetch(`/api/business-leads/${encodeURIComponent(id)}`, { cache: "no-store" }));
    if (!isObject(body) || !isLead(body.lead) || !Array.isArray(body.auditEvents) ||
      typeof body.canManage !== "boolean" ||
      !body.auditEvents.every((item: unknown) =>
        isObject(item) && typeof item.id === "string" && typeof item.action === "string" &&
        (item.actorLabel === null || typeof item.actorLabel === "string") && typeof item.createdAt === "string"
      )) {
      throw new Error("The business lead detail response was invalid.");
    }
    setSelected(body.lead);
    setAudit(body.auditEvents);
    setCanManage(body.canManage);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await loadList();
        const body = await responseJson(await fetch("/api/departments", { cache: "no-store" }));
        if (!isObject(body) || !Array.isArray(body.departments) ||
          !body.departments.every((item: unknown) => isObject(item) && typeof item.id === "string" && typeof item.name === "string")) {
          throw new Error("The department response was invalid.");
        }
        if (!cancelled) {
          setDepartments(body.departments);
          setDepartmentId(body.departments[0]?.id ?? "");
        }
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "Business leads could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [loadList]);

  function edit(lead: Lead) {
    setValues({
      organisation: lead.organisation,
      contactName: lead.contactName,
      contactEmail: lead.contactEmail ?? "",
      contactPhone: lead.contactPhone ?? "",
      notes: lead.notes ?? "",
      followUpDate: lead.followUpDate?.slice(0, 10) ?? "",
      status: lead.status,
    });
    setEditing(true);
    setMessage("");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    const { status, ...fields } = values;
    const body = editing && selected
      ? { ...fields, status, version: selected.version }
      : { ...fields, departmentId };
    let savedId: string | null = null;
    try {
      const result = await responseJson(await fetch(
        editing && selected ? `/api/business-leads/${encodeURIComponent(selected.id)}` : "/api/business-leads",
        { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      ));
      if (!isObject(result) || !isLead(result.lead)) throw new Error("The saved business lead response was invalid.");
      savedId = result.lead.id;
      setEditing(false);
      setCreating(false);
      await Promise.all([loadList(), loadDetail(savedId)]);
      setMessage("Business lead saved.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The request failed.";
      setMessage(savedId ? `Lead saved, but refresh failed: ${reason}` : reason);
    } finally {
      setSaving(false);
    }
  }

  usePageIntent("Leads and Contacts", canManage && departments.length > 0, { create: () => { setSelected(null); setValues(EMPTY); setCreating(true); setMessage(""); } });
  usePageIntent("Leads and Contacts", !loading, { open: (id) => void loadDetail(id).catch(() => undefined) });

  return (
    <div className="module-page">
      {selected && !editing && (
        <button type="button" className="back-link" onClick={() => { setSelected(null); setMessage(""); }}>
          <ArrowLeft /> Back to leads and contacts
        </button>
      )}
      <section className="module-hero">
        <div>
          <h1>{selected && !creating ? selected.organisation : "Leads and contacts"}</h1>
        </div>
        {!selected && !creating && <DownloadLink format="xlsx" params={{ source: "leads" }} />}
        {!selected && !creating && canManage && departments.length > 0 && (
          <button type="button" className="primary-button" onClick={() => { setValues(EMPTY); setCreating(true); setMessage(""); }}>
            <Plus /> New lead
          </button>
        )}
        {selected && !editing && canManage && (
          <button type="button" className="primary-button" onClick={() => edit(selected)}>Edit lead</button>
        )}
      </section>
      {message && <p className="upload-message" role="status">{message}</p>}
      {(creating || editing) && (
        <form className="workflow-panel" onSubmit={(event) => void save(event)}>
          <div className="workflow-head">
            <h2>{editing ? "Edit lead" : "Create lead"}</h2>
            <button type="button" className="icon-button" aria-label="Close form" onClick={() => { setCreating(false); setEditing(false); }}><X /></button>
          </div>
          <div className="form-grid">
            {creating && <label>Department<select required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
              {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </select></label>}
            <label>Organisation<input required maxLength={160} value={values.organisation} onChange={(event) => setValues({ ...values, organisation: event.target.value })} /></label>
            <label>Contact name<input required maxLength={160} value={values.contactName} onChange={(event) => setValues({ ...values, contactName: event.target.value })} /></label>
            <label>Email<input type="email" maxLength={254} value={values.contactEmail} onChange={(event) => setValues({ ...values, contactEmail: event.target.value })} /></label>
            <label>Phone<input type="tel" maxLength={40} value={values.contactPhone} onChange={(event) => setValues({ ...values, contactPhone: event.target.value })} /></label>
            <label>Follow-up date<input type="date" value={values.followUpDate} onChange={(event) => setValues({ ...values, followUpDate: event.target.value })} /></label>
            {editing && selected && <label>Status<select value={values.status} onChange={(event) => {
              if (isLeadStatus(event.target.value)) setValues({ ...values, status: event.target.value });
            }}>
              {[selected.status, ...LEAD_TRANSITIONS[selected.status]].map((status) => <option key={status} value={status}>{LABELS[status]}</option>)}
            </select></label>}
            <label className="wide">Notes<textarea maxLength={10000} value={values.notes} onChange={(event) => setValues({ ...values, notes: event.target.value })} /></label>
          </div>
          <p>Provide at least an email address or phone number.</p>
          <div className="form-actions"><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : "Save lead"}</button></div>
        </form>
      )}
      {loading ? <p role="status">Loading business leads...</p> : selected && !editing ? (
        <section className="detail-view with-side">
          <div className="detail-columns">
            <div><span>Status</span><strong>{LABELS[selected.status]}</strong></div>
            <div><span>Contact</span><strong>{selected.contactName}</strong></div>
            <div><span>Department</span><strong>{selected.department.name}</strong></div>
            <div><span>Email</span><strong>{selected.contactEmail || "Not provided"}</strong></div>
            <div><span>Phone</span><strong>{selected.contactPhone || "Not provided"}</strong></div>
            <div><span>Follow-up</span><strong>{selected.followUpDate ? new Date(selected.followUpDate).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "Not scheduled"}</strong></div>
            <div className="wide"><span>Notes</span><strong>{selected.notes || "None"}</strong></div>
          </div>
          <RecordSide history={<HistoryList events={audit} />} discussion={null} />
        </section>
      ) : !creating && !editing ? (
        <DataView<Lead>
          id="business-leads"
          rows={leads}
          rowKey={(lead) => lead.id}
          title={(lead) => lead.organisation}
          subtitle={(lead) => lead.contactName}
          status={(lead) => lead.status}
          statusLabel={(status) => LABELS[status as LeadStatus] ?? status}
          statusOrder={LEAD_STATUSES}
          columns={[
            { key: "contact", label: "Email or phone", render: (lead) => lead.contactEmail || lead.contactPhone || <span className="muted">None</span> },
            { key: "department", label: "Department", render: (lead) => lead.department.name },
            { key: "follow", label: "Follow up", render: (lead) => (lead.followUpDate ? new Date(lead.followUpDate).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : <span className="muted">None</span>) },
          ]}
          onOpen={(lead) => { setMessage(""); void loadDetail(lead.id).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Lead could not be loaded.")); }}
          searchText={(lead) => `${lead.organisation} ${lead.contactName} ${lead.contactEmail ?? ""} ${lead.department.name}`}
          noun="leads"
          itemLabel="Organisation"
          cardMeta={(lead) => [lead.department.name]}
          emptyText="Leads and contacts you add appear here."
        />
      ) : null}
    </div>
  );
}
