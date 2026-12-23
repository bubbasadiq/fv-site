"use client";

import RecordSide from "@/components/record-side";
import DataView from "@/components/data-view";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import HistoryList from "@/components/history-list";
import DownloadLink from "@/components/download-link";
import { usePageIntent } from "@/lib/ui/intents";
import { ArrowLeft, ArrowUpRight, Plus } from "lucide-react";

type Supplier = {
  id: string; name: string; contactName: string | null; contactEmail: string | null;
  contactPhone: string | null; notes: string | null; active: boolean; version: number;
  departmentId: string; department: { name: string };
};
type Department = { id: string; name: string };
type Audit = { id: string; action: string; actorLabel: string | null; changes: unknown; createdAt: string };
type Values = { name: string; contactName: string; contactEmail: string; contactPhone: string; notes: string; active: boolean };
const empty: Values = { name: "", contactName: "", contactEmail: "", contactPhone: "", notes: "", active: true };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function supplier(value: unknown): value is Supplier {
  return object(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.contactName === null || typeof value.contactName === "string") &&
    (value.contactEmail === null || typeof value.contactEmail === "string") &&
    (value.contactPhone === null || typeof value.contactPhone === "string") &&
    (value.notes === null || typeof value.notes === "string") &&
    typeof value.active === "boolean" && typeof value.version === "number" &&
    typeof value.departmentId === "string" && object(value.department) && typeof value.department.name === "string";
}
async function json(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(object(body) && typeof body.error === "string" ? body.error : "Request failed.");
  return body;
}

export default function SuppliersWorkspace() {
  const [list, setList] = useState<Supplier[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selected, setSelected] = useState<Supplier | null>(null);
  const [history, setHistory] = useState<Audit[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [departmentId, setDepartmentId] = useState("");
  const [values, setValues] = useState<Values>(empty);
  const [mode, setMode] = useState<"create" | "edit" | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const loadList = useCallback(async () => {
    const body = await json(await fetch("/api/suppliers", { cache: "no-store" }));
    if (!object(body) || !Array.isArray(body.suppliers) || !body.suppliers.every(supplier) || typeof body.canManage !== "boolean") throw new Error("Invalid supplier response.");
    setList(body.suppliers); setCanManage(body.canManage);
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    const body = await json(await fetch(`/api/suppliers/${encodeURIComponent(id)}`, { cache: "no-store" }));
    if (!object(body) || !supplier(body.supplier) || typeof body.canManage !== "boolean" || !Array.isArray(body.auditEvents) ||
      !body.auditEvents.every((item: unknown) => object(item) && typeof item.id === "string" && typeof item.action === "string" && (item.actorLabel === null || typeof item.actorLabel === "string") && typeof item.createdAt === "string")) {
      throw new Error("Invalid supplier detail response.");
    }
    setSelected(body.supplier); setHistory(body.auditEvents); setCanManage(body.canManage);
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await loadList();
        const body = await json(await fetch("/api/departments", { cache: "no-store" }));
        if (!object(body) || !Array.isArray(body.departments) || !body.departments.every((item: unknown) => object(item) && typeof item.id === "string" && typeof item.name === "string")) throw new Error("Invalid department response.");
        if (!cancelled) { setDepartments(body.departments); setDepartmentId(body.departments[0]?.id ?? ""); }
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "Suppliers could not be loaded.");
      } finally { if (!cancelled) setLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [loadList]);
  function edit(item: Supplier) {
    setValues({ name: item.name, contactName: item.contactName ?? "", contactEmail: item.contactEmail ?? "", contactPhone: item.contactPhone ?? "", notes: item.notes ?? "", active: item.active });
    setMode("edit"); setMessage("");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setMessage("");
    let savedId: string | null = null;
    try {
      const { active, ...fields } = values;
      const editing = mode === "edit" && selected;
      const body = await json(await fetch(editing ? `/api/suppliers/${encodeURIComponent(selected.id)}` : "/api/suppliers", {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { ...fields, active, version: selected.version } : { ...fields, departmentId }),
      }));
      if (!object(body) || !supplier(body.supplier)) throw new Error("Invalid saved supplier response.");
      savedId = body.supplier.id; setMode(null);
      await Promise.all([loadList(), loadDetail(savedId)]);
      setMessage("Supplier saved.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Supplier could not be saved.";
      setMessage(savedId ? `Supplier saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  usePageIntent("Vendor Register", canManage && departments.length > 0, { create: () => { setSelected(null); setValues(empty); setMode("create"); setMessage(""); } });
  usePageIntent("Vendor Register", !loading, { open: (id) => void loadDetail(id).catch(() => undefined) });
  return <div className="module-page">
    {selected && !mode && <button className="back-link" type="button" onClick={() => { setSelected(null); setMessage(""); }}><ArrowLeft /> Back to vendor register</button>}
    <section className="module-hero"><div><h1>{selected && !mode ? selected.name : "Supplier register"}</h1></div>
      {!selected && !mode && <DownloadLink format="xlsx" params={{ source: "suppliers" }} />}
      {!selected && !mode && canManage && departments.length > 0 && <button className="primary-button" type="button" onClick={() => { setValues(empty); setMode("create"); setMessage(""); }}><Plus /> New supplier</button>}
      {selected && !mode && canManage && <button className="primary-button" type="button" onClick={() => edit(selected)}>Edit supplier</button>}
    </section>
    {message && <p className="upload-message" role="status">{message}</p>}
    {mode && <form className="workflow-panel" onSubmit={(event) => void save(event)}>
      <h2>{mode === "create" ? "New supplier" : "Edit supplier"}</h2>
      <div className="form-grid">
        {mode === "create" && <label>Department<select required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <label>Supplier name<input required maxLength={160} value={values.name} onChange={(event) => setValues({ ...values, name: event.target.value })} /></label>
        <label>Contact name<input maxLength={160} value={values.contactName} onChange={(event) => setValues({ ...values, contactName: event.target.value })} /></label>
        <label>Email<input type="email" maxLength={254} value={values.contactEmail} onChange={(event) => setValues({ ...values, contactEmail: event.target.value })} /></label>
        <label>Phone<input maxLength={40} value={values.contactPhone} onChange={(event) => setValues({ ...values, contactPhone: event.target.value })} /></label>
        <label>Notes<textarea maxLength={10000} value={values.notes} onChange={(event) => setValues({ ...values, notes: event.target.value })} /></label>
        {mode === "edit" && <label>Active<input type="checkbox" checked={values.active} onChange={(event) => setValues({ ...values, active: event.target.checked })} /></label>}
      </div>
      <p>Provide at least an email address or phone number.</p>
      <div className="form-actions"><button type="button" className="secondary-button" disabled={saving} onClick={() => setMode(null)}>Cancel</button><button type="submit" className="primary-button" disabled={saving || !departmentId}>{saving ? "Saving..." : "Save supplier"}</button></div>
    </form>}
    {loading ? <p role="status">Loading suppliers...</p> : selected && !mode ? <section className="detail-view with-side">
      <div className="detail-columns"><div><span>Department</span><strong>{selected.department.name}</strong></div><div><span>Status</span><strong>{selected.active ? "Active" : "Inactive"}</strong></div><div><span>Contact</span><strong>{selected.contactName || "Not recorded"}</strong></div><div><span>Email</span><strong>{selected.contactEmail || "Not recorded"}</strong></div><div><span>Phone</span><strong>{selected.contactPhone || "Not recorded"}</strong></div><div><span>Notes</span><strong>{selected.notes || "Not recorded"}</strong></div></div>
      <RecordSide history={<HistoryList events={history} />} discussion={null} />
    </section> : !mode && <DataView<Supplier>
      id="suppliers"
      rows={list}
      rowKey={(item) => item.id}
      title={(item) => item.name}
      subtitle={(item) => item.contactName || "No contact recorded"}
      status={(item) => (item.active ? "ACTIVE" : "INACTIVE")}
      statusLabel={(status) => (status === "ACTIVE" ? "Active" : "Inactive")}
      statusOrder={["ACTIVE", "INACTIVE"]}
      columns={[
        { key: "email", label: "Email", render: (item) => item.contactEmail || <span className="muted">None</span> },
        { key: "phone", label: "Phone", render: (item) => item.contactPhone || <span className="muted">None</span> },
        { key: "department", label: "Department", render: (item) => item.department.name },
      ]}
      onOpen={(item) => void loadDetail(item.id).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Supplier could not be loaded."))}
      searchText={(item) => `${item.name} ${item.contactName ?? ""} ${item.contactEmail ?? ""} ${item.contactPhone ?? ""}`}
      noun="suppliers"
      itemLabel="Supplier"
      cardMeta={(item) => [item.contactPhone, item.department.name]}
      emptyText="Suppliers added to the vendor register appear here."
    />}
  </div>;
}
