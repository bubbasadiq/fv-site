"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import DownloadLink from "@/components/download-link";
import { ArrowLeft, Check, FileUp, Plus, Trash2, X } from "lucide-react";
import { usePageIntent } from "@/lib/ui/intents";
import StockImport from "@/components/workspaces/stock-import";

type Department = { id: string; name: string };
type Location = { id: string; code: string; name: string; site: string | null; active: boolean; departmentId: string };
type Item = {
  id: string; code: string; name: string; category: string; unit: string; reorderLevel: number; unitCost: string | null; currency: string;
  active: boolean; version: number; departmentId: string; department: { name: string };
  stock: { locationId: string; quantity: number }[]; onHand: number; stockValue: string | null; low: boolean;
};
type Capabilities = { canManage: boolean; canRequest: boolean; canApprove: boolean };
type Overview = { departments: Department[]; locations: Location[]; items: Item[]; capabilities: Capabilities };
type Movement = {
  id: string; movementType: string; quantity: number; reference: string; groupId: string; counterparty: string | null; project: string | null; note: string | null; createdAt: string;
  item: { code: string; name: string; unit: string }; location: { code: string; name: string };
  materialRequest: { reference: string } | null; stockCount: { reference: string } | null; createdBy: { name: string } | null; department: { name: string };
};
type RequestLine = { itemId: string; quantity: number; issuedQuantity: number; item: { code: string; name: string; unit: string } };
type MaterialRequest = {
  id: string; reference: string; project: string; requiredBy: string | null; notes: string | null; status: string; version: number; departmentId: string; createdAt: string;
  department: { name: string }; createdBy: { name: string } | null; approvedBy: { name: string } | null; lines: RequestLine[];
  canEdit: boolean; canSubmit: boolean; canDecide: boolean; canCancel: boolean; canIssue: boolean; canClose: boolean;
  waitingOn: string | null;
};
type CountSummary = { id: string; reference: string; countDate: string; status: string; location: { code: string; name: string }; department: { name: string }; createdBy: { name: string } | null; lineCount: number; countedLines: number; varianceLines: number };
type CountDetail = {
  id: string; reference: string; countDate: string; status: string; version: number; departmentId: string; notes: string | null;
  location: { code: string; name: string }; createdBy: { name: string } | null; postedBy: { name: string } | null;
  lines: { itemId: string; systemQuantity: number; countedQuantity: number | null; item: { code: string; name: string; unit: string } }[];
  canCount: boolean; canSubmit: boolean; canPost: boolean; canReturn: boolean; canCancel: boolean;
  waitingOn: string | null;
};
type AuditEvent = { id: string; summary: string | null; actorLabel: string | null; createdAt: string; changes: Record<string, unknown> | null };

const CATEGORIES = ["CEMENT_AGGREGATES", "STEEL", "BLOCKS_BRICKS", "TIMBER", "PLUMBING", "ELECTRICAL", "FINISHES", "PPE", "TOOLS", "FUEL_LUBRICANTS", "CONSUMABLES", "OTHER"];
const CATEGORY_LABELS: Record<string, string> = { CEMENT_AGGREGATES: "Cement and aggregates", BLOCKS_BRICKS: "Blocks and bricks", PPE: "PPE", FUEL_LUBRICANTS: "Fuel and lubricants" };
const MONEY = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NUMBER = new Intl.NumberFormat("en-NG");

const label = (value: string) => CATEGORY_LABELS[value] ?? value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ");
const fmtDate = (value: string | null) => (value ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "Not set");
const tone = (status: string) => (/(APPROVED|ISSUED|POSTED)/.test(status) ? "green" : /(REJECTED|CANCELLED)/.test(status) ? "orange" : /(SUBMITTED|PARTIALLY)/.test(status) ? "blue" : "purple");

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || "The request failed.");
  return body as T;
}
const send = (url: string, method: string, body: unknown) => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function useOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setData(await readJson<Overview>(await fetch("/api/inventory", { cache: "no-store" })));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Inventory could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);
  return { data, error, reload: load };
}

export default function InventoryWorkspace({ page }: { page: string }) {
  const { data, error, reload } = useOverview();
  const [message, setMessage] = useState("");
  useEffect(() => setMessage(""), [page]);

  const titles: Record<string, [string, string]> = {
    "Stock Overview": ["Stock overview", "What is on hand in each store, its value and what needs reordering."],
    "Items and Materials": ["Items and materials", "The item catalogue and the stores that hold it."],
    "Material Requests": ["Material requests", "Requests from sites for stock, approved before stores issue them."],
    "Stock Issues": ["Stock issues", "Stock issued out of stores, against material requests or directly."],
    "Stock Transfers": ["Stock transfers", "Stock moved between stores."],
    "Stock Counts": ["Stock counts", "Physical counts. Variances post as adjustments once a second person approves."],
  };
  const [title] = titles[page] ?? [page, ""];

  return (
    <div className="module-page">
      <section className="module-hero">
        <div>
          <h1>{title}</h1>
        </div>
      </section>
      {(error || message) && <p className="upload-message" role="status">{error || message}</p>}
      {!data ? (
        !error && <p className="upload-message">Loading inventory...</p>
      ) : page === "Items and Materials" ? (
        <ItemsPage data={data} reload={reload} notify={setMessage} />
      ) : page === "Material Requests" ? (
        <RequestsPage data={data} reload={reload} notify={setMessage} />
      ) : page === "Stock Issues" ? (
        <MovementsPage kind="ISSUE" data={data} reload={reload} notify={setMessage} />
      ) : page === "Stock Transfers" ? (
        <MovementsPage kind="TRANSFER" data={data} reload={reload} notify={setMessage} />
      ) : page === "Stock Counts" ? (
        <CountsPage data={data} reload={reload} notify={setMessage} />
      ) : (
        <OverviewPage data={data} reload={reload} notify={setMessage} />
      )}
    </div>
  );
}

type PageProps = { data: Overview; reload: () => Promise<void>; notify: (message: string) => void };

function blockReason(data: Overview, allowed: boolean, roleReason: string): string | null {
  if (data.departments.length === 0) return "You are not in a department with stores. Ask an administrator to add you to one.";
  return allowed ? null : roleReason;
}

function importReason(data: Overview): string | null {
  const blocked = blockReason(data, data.capabilities.canManage, "Only stores staff can import stock.");
  if (blocked) return blocked;
  const memberStores = data.locations.filter((location) => location.active && data.departments.some((department) => department.id === location.departmentId));
  return memberStores.length ? null : "Add a store under Items and Materials first.";
}

/** A button that stays visible when unavailable, with the reason underneath. */
function GatedButton({ reason, className = "primary-button", onClick, children }: { reason: string | null; className?: string; onClick: () => void; children: ReactNode }) {
  return (
    <span className="hero-action">
      <button className={className} disabled={reason !== null} title={reason ?? undefined} onClick={onClick}>{children}</button>
      {reason && <small className="action-reason">{reason}</small>}
    </span>
  );
}

function NoDepartment({ data }: { data: Overview }) {
  return data.departments.length === 0 ? (
    <div className="document-notice"><span>You are not assigned to a department with stores, so you can view stock but not change it.</span></div>
  ) : null;
}

function OverviewPage({ data, reload, notify }: PageProps) {
  const [query, setQuery] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const locations = useMemo(() => new Map(data.locations.map((location) => [location.id, location])), [data.locations]);
  const active = data.items.filter((item) => item.active);
  const shown = active.filter((item) => (!lowOnly || item.low) && (!query || `${item.code} ${item.name} ${item.category}`.toLowerCase().includes(query.toLowerCase())));
  const values = new Map<string, number>();
  for (const item of active) if (item.stockValue) values.set(item.currency, (values.get(item.currency) ?? 0) + Number(item.stockValue));

  return (
    <>
      <NoDepartment data={data} />
      <section className="metric-grid">
        <div className="metric-card"><span><small>Active items</small><strong>{NUMBER.format(active.length)}</strong></span></div>
        <div className="metric-card"><span><small>At or below reorder level</small><strong>{NUMBER.format(active.filter((item) => item.low).length)}</strong></span></div>
        <div className="metric-card"><span><small>Stock value</small><strong>{[...values.entries()].map(([currency, value]) => `${currency} ${MONEY.format(value)}`).join(", ") || "Not costed"}</strong></span></div>
        <div className="metric-card"><span><small>Open stores</small><strong>{data.locations.filter((location) => location.active).length}</strong></span></div>
      </section>
      {importing ? (
        <StockImport
          stores={data.locations.filter((location) => location.active && data.capabilities.canManage && data.departments.some((department) => department.id === location.departmentId))}
          onCancel={() => setImporting(false)}
          onDone={async (message) => { setImporting(false); notify(message); await reload(); }}
        />
      ) : receiving ? (
        <MovementForm kind="RECEIPT" data={data} onCancel={() => setReceiving(false)} onSaved={async (reference) => { setReceiving(false); notify(`Stock received, ${reference}.`); await reload(); }} />
      ) : (
        <div className="module-toolbar">
          <div><h2>Stock on hand</h2></div>
          <div className="filter-row">
            <label className="filter-select">Search<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Code or name" /></label>
            <button className={lowOnly ? "filter active" : "filter"} onClick={() => setLowOnly((value) => !value)}>Reorder needed</button>
            <DownloadLink format="xlsx" params={{ source: "stock" }} />
            <GatedButton className="secondary-button" reason={importReason(data)} onClick={() => setImporting(true)}><FileUp /> Import from Excel</GatedButton>
            <GatedButton reason={blockReason(data, data.capabilities.canManage, "Only stores staff can receive stock.")} onClick={() => setReceiving(true)}><Plus /> Receive stock</GatedButton>
          </div>
        </div>
      )}
      <div className="admin-table" role="table">
        <div className="admin-row admin-head inv-row" role="row"><span>Item</span><span>Category</span><span>On hand</span><span>Reorder at</span><span>Value</span></div>
        {shown.map((item) => (
          <div key={item.id}>
            <button className={`admin-row inv-row inv-button ${item.low ? "inv-low" : ""}`} onClick={() => setOpen(open === item.id ? null : item.id)}>
              <span><strong>{item.name}</strong><small>{item.code}, {item.department.name}</small></span>
              <span>{label(item.category)}</span>
              <span><strong>{NUMBER.format(item.onHand)}</strong> {item.unit}{item.low && <small>Reorder needed</small>}</span>
              <span>{NUMBER.format(item.reorderLevel)} {item.unit}</span>
              <span>{item.stockValue ? `${item.currency} ${MONEY.format(Number(item.stockValue))}` : "Not costed"}</span>
            </button>
            {open === item.id && (
              <div className="inv-breakdown">
                {item.stock.length === 0 ? <p>No stock in any store.</p> : item.stock.map((entry) => (
                  <p key={entry.locationId}>{locations.get(entry.locationId)?.name ?? "Store"}: <strong>{NUMBER.format(entry.quantity)} {item.unit}</strong></p>
                ))}
              </div>
            )}
          </div>
        ))}
        {shown.length === 0 && <div className="empty-state"><h3>No items to show</h3><p>{active.length ? "Try another search." : "Add items under Items and Materials."}</p></div>}
      </div>
    </>
  );
}

function LinesEditor({
  items,
  lines,
  setLines,
  hint,
}: {
  items: Item[];
  lines: { itemId: string; quantity: string }[];
  setLines: (lines: { itemId: string; quantity: string }[]) => void;
  hint?: (itemId: string) => ReactNode;
}) {
  return (
    <div className="wide inv-lines">
      {lines.map((line, index) => (
        <div className="inv-line" key={index}>
          <select value={line.itemId} onChange={(event) => setLines(lines.map((entry, i) => (i === index ? { ...entry, itemId: event.target.value } : entry)))} required>
            <option value="">Select item...</option>
            {items.map((item) => <option key={item.id} value={item.id} disabled={lines.some((entry, i) => i !== index && entry.itemId === item.id)}>{item.code}, {item.name} ({item.unit})</option>)}
          </select>
          <input type="number" min={1} step={1} value={line.quantity} onChange={(event) => setLines(lines.map((entry, i) => (i === index ? { ...entry, quantity: event.target.value } : entry)))} placeholder="Qty" required />
          {hint && line.itemId && <small>{hint(line.itemId)}</small>}
          {lines.length > 1 && <button type="button" className="icon-button" onClick={() => setLines(lines.filter((_, i) => i !== index))} aria-label="Remove line"><Trash2 /></button>}
        </div>
      ))}
      <button type="button" className="secondary-button" onClick={() => setLines([...lines, { itemId: "", quantity: "" }])}><Plus /> Add line</button>
    </div>
  );
}

function MovementForm({
  kind,
  data,
  request,
  onCancel,
  onSaved,
}: {
  kind: "RECEIPT" | "ISSUE" | "TRANSFER";
  data: Overview;
  request?: MaterialRequest;
  onCancel: () => void;
  onSaved: (reference: string) => Promise<void>;
}) {
  const stores = data.locations.filter((location) => location.active && data.departments.some((department) => department.id === location.departmentId) && (!request || location.departmentId === request.departmentId));
  const [locationId, setLocationId] = useState(stores[0]?.id ?? "");
  const departmentId = stores.find((store) => store.id === locationId)?.departmentId ?? "";
  const [toLocationId, setToLocationId] = useState("");
  const [lines, setLines] = useState<{ itemId: string; quantity: string }[]>(
    request ? request.lines.filter((line) => line.quantity > line.issuedQuantity).map((line) => ({ itemId: line.itemId, quantity: String(line.quantity - line.issuedQuantity) })) : [{ itemId: "", quantity: "" }],
  );
  const [counterparty, setCounterparty] = useState(request ? request.createdBy?.name ?? "" : "");
  const [project, setProject] = useState(request?.project ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const items = data.items.filter((item) => item.active && item.departmentId === departmentId);
  const balance = (itemId: string, store: string) => data.items.find((item) => item.id === itemId)?.stock.find((entry) => entry.locationId === store)?.quantity ?? 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const result = await readJson<{ reference: string }>(await send("/api/inventory/movements", "POST", {
        kind,
        locationId,
        ...(kind === "TRANSFER" ? { toLocationId } : {}),
        lines: lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })),
        counterparty: counterparty || null,
        project: project || null,
        note: note || null,
        ...(request ? { materialRequestId: request.id } : {}),
      }));
      await onSaved(result.reference);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The movement could not be recorded.");
    } finally {
      setSaving(false);
    }
  }

  const heading = kind === "RECEIPT" ? "Receive stock" : kind === "TRANSFER" ? "Transfer stock" : request ? `Issue against ${request.reference}` : "Issue stock";
  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
      <div className="workflow-head"><h2>{heading}</h2><button className="icon-button" type="button" onClick={onCancel} aria-label="Close"><X /></button></div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      {stores.length === 0 ? <p>No open stores in your departments. Add one under Items and Materials.</p> : (
        <div className="form-grid">
          <label>{kind === "TRANSFER" ? "From store" : "Store"}
            <select value={locationId} onChange={(event) => setLocationId(event.target.value)} required>
              {stores.map((store) => <option key={store.id} value={store.id}>{store.code}, {store.name}</option>)}
            </select>
          </label>
          {kind === "TRANSFER" ? (
            <label>To store
              <select value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} required>
                <option value="">Select...</option>
                {stores.filter((store) => store.id !== locationId && store.departmentId === departmentId).map((store) => <option key={store.id} value={store.id}>{store.code}, {store.name}</option>)}
              </select>
            </label>
          ) : (
            <label>{kind === "RECEIPT" ? "Received from (supplier or PO)" : "Issued to"}
              <input value={counterparty} onChange={(event) => setCounterparty(event.target.value)} maxLength={160} required />
            </label>
          )}
          {kind === "ISSUE" && <label>Project or site<input value={project} onChange={(event) => setProject(event.target.value)} maxLength={160} /></label>}
          <LinesEditor items={items} lines={lines} setLines={setLines} hint={kind === "RECEIPT" ? undefined : (itemId) => `${NUMBER.format(balance(itemId, locationId))} available`} />
          <label className="wide">Note (optional)<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} /></label>
        </div>
      )}
      <div className="form-actions">
        <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>
        <button className="primary-button" type="submit" disabled={saving || stores.length === 0}><Check /> {saving ? "Saving..." : heading}</button>
      </div>
    </form>
  );
}

function MovementsPage({ kind, data, reload, notify }: PageProps & { kind: "ISSUE" | "TRANSFER" }) {
  const [movements, setMovements] = useState<Movement[]>([]);
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    try {
      setMovements((await readJson<{ movements: Movement[] }>(await fetch(`/api/inventory/movements?type=${kind}`, { cache: "no-store" }))).movements);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Movements could not be loaded.");
    }
  }, [kind, notify]);
  useEffect(() => void load(), [load]);
  const rows = kind === "TRANSFER" ? movements.filter((movement) => movement.movementType === "TRANSFER_OUT") : movements;
  const destinations = useMemo(() => {
    const map = new Map<string, string>();
    for (const movement of movements) if (movement.movementType === "TRANSFER_IN") map.set(`${movement.groupId}:${movement.item.code}`, movement.location.name);
    return map;
  }, [movements]);

  return (
    <>
      <NoDepartment data={data} />
      {creating ? (
        <MovementForm kind={kind} data={data} onCancel={() => setCreating(false)} onSaved={async (reference) => { setCreating(false); notify(`${kind === "ISSUE" ? "Issue" : "Transfer"} ${reference} recorded.`); await Promise.all([load(), reload()]); }} />
      ) : (
        <div className="module-toolbar">
          <div><h2>{rows.length} {kind === "ISSUE" ? "issue lines" : "transfer lines"}</h2></div>
          <DownloadLink format="xlsx" params={{ source: "movements", type: kind }} />
          <GatedButton reason={blockReason(data, data.capabilities.canManage, "Only stores staff can move stock.")} onClick={() => setCreating(true)}><Plus /> {kind === "ISSUE" ? "Issue stock" : "Transfer stock"}</GatedButton>
        </div>
      )}
      <div className="admin-table" role="table">
        <div className="admin-row admin-head inv-row" role="row"><span>Reference</span><span>Item</span><span>Quantity</span><span>{kind === "ISSUE" ? "Issued to" : "From and to"}</span><span>By</span></div>
        {rows.map((movement) => (
          <div className="admin-row inv-row" role="row" key={movement.id}>
            <span><strong>{movement.reference}</strong><small>{fmtDate(movement.createdAt)}{movement.materialRequest ? `, ${movement.materialRequest.reference}` : ""}</small></span>
            <span>{movement.item.name}<small>{movement.item.code}</small></span>
            <span>{NUMBER.format(Math.abs(movement.quantity))} {movement.item.unit}</span>
            <span>{kind === "ISSUE" ? `${movement.counterparty ?? ""}${movement.project ? `, ${movement.project}` : ""}` : `${movement.location.name} to ${destinations.get(`${movement.groupId}:${movement.item.code}`) ?? "another store"}`}<small>{kind === "ISSUE" ? movement.location.name : ""}</small></span>
            <span>{movement.createdBy?.name ?? "Former user"}</span>
          </div>
        ))}
        {rows.length === 0 && <div className="empty-state"><h3>Nothing recorded yet</h3></div>}
      </div>
    </>
  );
}

function ItemsPage({ data, reload, notify }: PageProps) {
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [addingStore, setAddingStore] = useState(false);
  const [query, setQuery] = useState("");
  const shown = data.items.filter((item) => !query || `${item.code} ${item.name}`.toLowerCase().includes(query.toLowerCase()));

  async function toggleItem(item: Item) {
    try {
      await readJson(await send(`/api/inventory/items/${item.id}`, "PATCH", { action: "setActive", active: !item.active, version: item.version }));
      notify(`${item.code} ${item.active ? "deactivated" : "reactivated"}.`);
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "The item could not be updated.");
    }
  }
  async function toggleStore(location: Location) {
    try {
      await readJson(await send(`/api/inventory/locations/${location.id}`, "PATCH", { active: !location.active }));
      notify(`${location.name} ${location.active ? "closed" : "reopened"}.`);
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "The store could not be updated.");
    }
  }

  return (
    <>
      <NoDepartment data={data} />
      {editing && <ItemForm data={data} item={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)} onSaved={async (text) => { setEditing(null); notify(text); await reload(); }} />}
      {addingStore && <StoreForm data={data} onCancel={() => setAddingStore(false)} onSaved={async (text) => { setAddingStore(false); notify(text); await reload(); }} />}
      <div className="module-toolbar">
        <div><h2>Stores</h2></div>
        {!addingStore && <GatedButton className="secondary-button" reason={blockReason(data, data.capabilities.canManage, "Only stores staff can add stores.")} onClick={() => setAddingStore(true)}><Plus /> New store</GatedButton>}
      </div>
      <div className="admin-table" role="table">
        {data.locations.map((location) => (
          <div className={`admin-row admin-row-3 ${location.active ? "" : "admin-inactive"}`} role="row" key={location.id}>
            <span><strong>{location.name}</strong><small>{location.code}{location.site ? `, ${location.site}` : ""}{location.active ? "" : ", closed"}</small></span>
            <span>{data.departments.find((department) => department.id === location.departmentId)?.name ?? ""}</span>
            <span className="admin-actions">{data.capabilities.canManage && data.departments.some((department) => department.id === location.departmentId) && <button className="secondary-button" onClick={() => void toggleStore(location)}>{location.active ? "Close store" : "Reopen"}</button>}</span>
          </div>
        ))}
        {data.locations.length === 0 && <div className="empty-state"><h3>No stores yet</h3></div>}
      </div>
      <div className="module-toolbar">
        <div><h2>{data.items.length} items</h2><p>Item codes are unique within a department.</p></div>
        <div className="filter-row">
          <label className="filter-select">Search<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Code or name" /></label>
          {!editing && <GatedButton reason={blockReason(data, data.capabilities.canManage, "Only stores staff can add items.")} onClick={() => setEditing("new")}><Plus /> New item</GatedButton>}
        </div>
      </div>
      <div className="admin-table" role="table">
        <div className="admin-row admin-head inv-row" role="row"><span>Item</span><span>Category</span><span>Unit cost</span><span>Reorder at</span><span>Actions</span></div>
        {shown.map((item) => (
          <div className={`admin-row inv-row ${item.active ? "" : "admin-inactive"}`} role="row" key={item.id}>
            <span><strong>{item.name}</strong><small>{item.code}, {item.department.name}{item.active ? "" : ", inactive"}</small></span>
            <span>{label(item.category)}</span>
            <span>{item.unitCost ? `${item.currency} ${MONEY.format(Number(item.unitCost))} per ${item.unit}` : "Not set"}</span>
            <span>{NUMBER.format(item.reorderLevel)} {item.unit}</span>
            <span className="admin-actions">
              {data.capabilities.canManage && data.departments.some((department) => department.id === item.departmentId) && (
                <>
                  <button className="secondary-button" onClick={() => setEditing(item)}>Edit</button>
                  <button className="secondary-button" onClick={() => void toggleItem(item)}>{item.active ? "Deactivate" : "Reactivate"}</button>
                </>
              )}
            </span>
          </div>
        ))}
        {shown.length === 0 && <div className="empty-state"><h3>No items</h3></div>}
      </div>
    </>
  );
}

function ItemForm({ data, item, onCancel, onSaved }: { data: Overview; item?: Item; onCancel: () => void; onSaved: (message: string) => Promise<void> }) {
  const [form, setForm] = useState({
    departmentId: item?.departmentId ?? data.departments[0]?.id ?? "",
    code: item?.code ?? "", name: item?.name ?? "", category: item?.category ?? "", unit: item?.unit ?? "",
    reorderLevel: String(item?.reorderLevel ?? 0), unitCost: item?.unitCost ?? "", currency: item?.currency ?? "NGN",
  });
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const body = { ...form, reorderLevel: Number(form.reorderLevel || 0), unitCost: form.unitCost || null };
    try {
      if (item) await readJson(await send(`/api/inventory/items/${item.id}`, "PATCH", { ...body, version: item.version }));
      else await readJson(await send("/api/inventory/items", "POST", body));
      await onSaved(`${form.code.toUpperCase()} saved.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The item could not be saved.");
    }
  }
  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
      <div className="workflow-head"><h2>{item ? `Edit ${item.code}` : "New item"}</h2><button className="icon-button" type="button" onClick={onCancel} aria-label="Close"><X /></button></div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      <div className="form-grid">
        {!item && <label>Department<select value={form.departmentId} onChange={set("departmentId")} required>{data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>}
        <label>Item code<input value={form.code} onChange={set("code")} maxLength={40} required disabled={Boolean(item)} placeholder="CEM-50KG" /></label>
        <label className={item ? "wide" : undefined}>Name<input value={form.name} onChange={set("name")} maxLength={160} required placeholder="Portland cement, 50 kg bag" /></label>
        <label>Category<select value={form.category} onChange={set("category")} required><option value="">Select...</option>{CATEGORIES.map((category) => <option key={category} value={category}>{label(category)}</option>)}</select></label>
        <label>Unit of measure<input value={form.unit} onChange={set("unit")} maxLength={20} required placeholder="bag" /></label>
        <label>Reorder level<input type="number" min={0} step={1} value={form.reorderLevel} onChange={set("reorderLevel")} /></label>
        <label>Unit cost (optional)<input type="number" min={0} step="0.01" value={form.unitCost} onChange={set("unitCost")} /></label>
        <label>Currency<select value={form.currency} onChange={set("currency")}>{["NGN", "USD", "EUR", "GBP"].map((code) => <option key={code}>{code}</option>)}</select></label>
      </div>
      <div className="form-actions"><button className="secondary-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit"><Check /> Save item</button></div>
    </form>
  );
}

function StoreForm({ data, onCancel, onSaved }: { data: Overview; onCancel: () => void; onSaved: (message: string) => Promise<void> }) {
  const [form, setForm] = useState({ departmentId: data.departments[0]?.id ?? "", code: "", name: "", site: "" });
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await readJson(await send("/api/inventory/locations", "POST", { ...form, site: form.site || null }));
      await onSaved(`${form.name} created.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The store could not be saved.");
    }
  }
  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
      <div className="workflow-head"><h2>New store</h2><button className="icon-button" type="button" onClick={onCancel} aria-label="Close"><X /></button></div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      <div className="form-grid">
        <label>Department<select value={form.departmentId} onChange={set("departmentId")} required>{data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>
        <label>Store code<input value={form.code} onChange={set("code")} maxLength={30} required placeholder="LEKKI" /></label>
        <label>Name<input value={form.name} onChange={set("name")} maxLength={120} required placeholder="Lekki site store" /></label>
        <label>Site (optional)<input value={form.site} onChange={set("site")} maxLength={160} /></label>
      </div>
      <div className="form-actions"><button className="secondary-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit"><Check /> Create store</button></div>
    </form>
  );
}

function RequestsPage({ data, reload, notify }: PageProps) {
  const [requests, setRequests] = useState<MaterialRequest[]>([]);
  const [selected, setSelected] = useState<MaterialRequest | null>(null);
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [creating, setCreating] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [note, setNote] = useState("");
  const [filter, setFilter] = useState("ALL");

  const load = useCallback(async () => {
    try {
      setRequests((await readJson<{ requests: MaterialRequest[] }>(await fetch("/api/inventory/requests", { cache: "no-store" }))).requests);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Requests could not be loaded.");
    }
  }, [notify]);
  useEffect(() => void load(), [load]);
  const open = useCallback(async (id: string) => {
    const result = await readJson<{ request: MaterialRequest; auditEvents: AuditEvent[] }>(await fetch(`/api/inventory/requests/${id}`, { cache: "no-store" }));
    setSelected(result.request);
    setHistory(result.auditEvents);
    setIssuing(false);
    setNote("");
  }, []);
  usePageIntent("Material Requests", true, {
    create: () => {
      if (data.capabilities.canRequest) {
        setSelected(null);
        setCreating(true);
      } else {
        notify(blockReason(data, false, "Your role cannot raise material requests.") ?? "");
      }
    },
    open: (id) => void open(id),
  });

  async function act(action: string) {
    if (!selected) return;
    try {
      await readJson(await send(`/api/inventory/requests/${selected.id}`, "PATCH", { action, version: selected.version, note: note || null }));
      notify(`${selected.reference} updated.`);
      await load();
      await open(selected.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The request could not be updated.");
    }
  }

  if (selected) {
    return (
      <section className="detail-view">
        <button className="back-link" onClick={() => setSelected(null)}><ArrowLeft /> All material requests</button>
        <div className="detail-head">
          <div><h2>{selected.project}</h2></div>
          <div className="detail-head-actions">
            <DownloadLink format="docx" params={{ source: "material-request", id: selected.id }} />
            <span className={`badge ${tone(selected.status)}`}>{label(selected.status)}</span>
          </div>
        </div>
        <div className="detail-columns">
          <div><span>Reference</span><strong>{selected.reference}</strong></div>
          <div><span>Department</span><strong>{selected.department.name}</strong></div>
          <div><span>Raised by</span><strong>{selected.createdBy?.name ?? "Former user"}, {fmtDate(selected.createdAt)}</strong></div>
          <div><span>Required by</span><strong>{fmtDate(selected.requiredBy)}</strong></div>
          <div><span>Approved by</span><strong>{selected.approvedBy?.name ?? "Not yet approved"}</strong></div>
          {selected.notes && <div className="wide"><span>Notes</span><strong>{selected.notes}</strong></div>}
        </div>
        <div className="admin-table" role="table">
          <div className="admin-row admin-head inv-row" role="row"><span>Item</span><span>Requested</span><span>Issued</span><span>Outstanding</span><span /></div>
          {selected.lines.map((line) => (
            <div className="admin-row inv-row" role="row" key={line.itemId}>
              <span><strong>{line.item.name}</strong><small>{line.item.code}</small></span>
              <span>{NUMBER.format(line.quantity)} {line.item.unit}</span>
              <span>{NUMBER.format(line.issuedQuantity)}</span>
              <span>{NUMBER.format(line.quantity - line.issuedQuantity)}</span>
              <span />
            </div>
          ))}
        </div>
        {issuing ? (
          <MovementForm kind="ISSUE" data={data} request={selected} onCancel={() => setIssuing(false)} onSaved={async (reference) => { notify(`Issued ${reference}.`); await Promise.all([load(), reload()]); await open(selected.id); }} />
        ) : (
          <>
            {selected.waitingOn && <p className="access-note">{selected.waitingOn}</p>}
            {(selected.canDecide || selected.canCancel || selected.canClose) && (
              <label>Note (required to reject, cancel or close short)<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} /></label>
            )}
            <div className="form-actions">
              {selected.canSubmit && <button className="primary-button" onClick={() => void act("submit")}>Submit for approval</button>}
              {selected.canDecide && <button className="primary-button" onClick={() => void act("approve")}>Approve</button>}
              {selected.canDecide && <button className="secondary-button" onClick={() => void act("reject")}>Reject</button>}
              {selected.canIssue && <button className="primary-button" onClick={() => setIssuing(true)}>Issue stock</button>}
              {selected.canClose && <button className="secondary-button" onClick={() => void act("close")}>Close short</button>}
              {selected.canCancel && <button className="secondary-button" onClick={() => void act("cancel")}>Cancel request</button>}
            </div>
          </>
        )}
        <div className="workflow-panel">
          <h3>History</h3>
          <ol>{history.map((event) => <li key={event.id}><strong>{event.summary}</strong><p>{event.actorLabel ?? "Former user"}, {new Date(event.createdAt).toLocaleString("en-GB")}</p>{typeof event.changes?.note === "string" && <p>Note: {event.changes.note}</p>}</li>)}</ol>
        </div>
      </section>
    );
  }

  const statuses = ["ALL", "DRAFT", "SUBMITTED", "APPROVED", "PARTIALLY_ISSUED", "ISSUED", "REJECTED", "CANCELLED"];
  const shown = requests.filter((request) => filter === "ALL" || request.status === filter);
  return (
    <>
      <NoDepartment data={data} />
      {creating && <RequestForm data={data} onCancel={() => setCreating(false)} onSaved={async (id, reference) => { setCreating(false); notify(`${reference} saved.`); await load(); await open(id); }} />}
      <div className="module-toolbar">
        <div><h2>{requests.length} material requests</h2><p>{requests.filter((request) => request.status === "SUBMITTED").length} waiting for approval, {requests.filter((request) => request.status === "APPROVED" || request.status === "PARTIALLY_ISSUED").length} waiting for stores.</p></div>
        <div className="filter-row">
          <DownloadLink format="xlsx" params={{ source: "material-requests" }} />
          <label className="filter-select">Status<select value={filter} onChange={(event) => setFilter(event.target.value)}>{statuses.map((status) => <option key={status} value={status}>{status === "ALL" ? "All statuses" : label(status)}</option>)}</select></label>
          {!creating && <GatedButton reason={blockReason(data, data.capabilities.canRequest, "Your role cannot raise material requests.")} onClick={() => setCreating(true)}><Plus /> New request</GatedButton>}
        </div>
      </div>
      <div className="record-grid">
        {shown.map((request) => (
          <button className="record-card" key={request.id} onClick={() => void open(request.id)}>
            <span className="record-id">{request.reference}, {request.department.name}</span>
            <span className={`badge ${tone(request.status)}`}>{label(request.status)}</span>
            <h3>{request.project}</h3>
            <p>{request.lines.length} item{request.lines.length === 1 ? "" : "s"}, raised by {request.createdBy?.name ?? "former user"}</p>
            <small>Required by {fmtDate(request.requiredBy)}</small>
          </button>
        ))}
        {shown.length === 0 && <div className="empty-state"><h3>No material requests</h3></div>}
      </div>
    </>
  );
}

function RequestForm({ data, onCancel, onSaved }: { data: Overview; onCancel: () => void; onSaved: (id: string, reference: string) => Promise<void> }) {
  const [departmentId, setDepartmentId] = useState(data.departments[0]?.id ?? "");
  const [project, setProject] = useState("");
  const [requiredBy, setRequiredBy] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([{ itemId: "", quantity: "" }]);
  const [error, setError] = useState("");
  const items = data.items.filter((item) => item.active && item.departmentId === departmentId);
  async function submit(event: FormEvent, submitNow: boolean) {
    event.preventDefault();
    setError("");
    try {
      const result = await readJson<{ request: { id: string; reference: string } }>(await send("/api/inventory/requests", "POST", {
        departmentId, project, requiredBy: requiredBy || null, notes: notes || null, submit: submitNow,
        lines: lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })),
      }));
      await onSaved(result.request.id, result.request.reference);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The request could not be saved.");
    }
  }
  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event, true)}>
      <div className="workflow-head"><h2>New material request</h2><button className="icon-button" type="button" onClick={onCancel} aria-label="Close"><X /></button></div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      <div className="form-grid">
        <label>Department<select value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setLines([{ itemId: "", quantity: "" }]); }} required>{data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>
        <label>Project or site<input value={project} onChange={(event) => setProject(event.target.value)} maxLength={160} required /></label>
        <label>Required by (optional)<input type="date" value={requiredBy} onChange={(event) => setRequiredBy(event.target.value)} /></label>
        <LinesEditor items={items} lines={lines} setLines={setLines} hint={(itemId) => { const item = items.find((entry) => entry.id === itemId); return item ? `${NUMBER.format(item.onHand)} ${item.unit} in stock` : ""; }} />
        <label className="wide">Notes (optional)<textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} /></label>
      </div>
      <div className="form-actions">
        <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>
        <button className="secondary-button" type="button" onClick={(event) => void submit(event as unknown as FormEvent, false)}>Save as draft</button>
        <button className="primary-button" type="submit"><Check /> Submit for approval</button>
      </div>
    </form>
  );
}

function CountsPage({ data, reload, notify }: PageProps) {
  const [counts, setCounts] = useState<CountSummary[]>([]);
  const [selected, setSelected] = useState<CountDetail | null>(null);
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [starting, setStarting] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [countDate, setCountDate] = useState(new Date().toISOString().slice(0, 10));
  const stores = data.locations.filter((location) => location.active && data.departments.some((department) => department.id === location.departmentId));

  const load = useCallback(async () => {
    try {
      setCounts((await readJson<{ counts: CountSummary[] }>(await fetch("/api/inventory/counts", { cache: "no-store" }))).counts);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Counts could not be loaded.");
    }
  }, [notify]);
  useEffect(() => void load(), [load]);
  const open = useCallback(async (id: string) => {
    const result = await readJson<{ count: CountDetail; auditEvents: AuditEvent[] }>(await fetch(`/api/inventory/counts/${id}`, { cache: "no-store" }));
    setSelected(result.count);
    setHistory(result.auditEvents);
    setEntries(Object.fromEntries(result.count.lines.map((line) => [line.itemId, line.countedQuantity === null ? "" : String(line.countedQuantity)])));
    setNote("");
  }, []);
  usePageIntent("Stock Counts", true, { open: (id) => void open(id) });

  async function start(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await readJson<{ count: { id: string; reference: string } }>(await send("/api/inventory/counts", "POST", { locationId: locationId || stores[0]?.id, countDate }));
      setStarting(false);
      notify(`Count ${result.count.reference} started.`);
      await load();
      await open(result.count.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The count could not be started.");
    }
  }

  async function act(action: string) {
    if (!selected) return;
    try {
      if (action === "saveCounts" || action === "submit") {
        await readJson(await send(`/api/inventory/counts/${selected.id}`, "PATCH", {
          action: "saveCounts",
          version: selected.version,
          lines: selected.lines.map((line) => ({ itemId: line.itemId, countedQuantity: entries[line.itemId] === "" ? null : Number(entries[line.itemId]) })),
        }));
        if (action === "submit") await readJson(await send(`/api/inventory/counts/${selected.id}`, "PATCH", { action: "submit", version: selected.version + 1, note: note || null }));
      } else {
        await readJson(await send(`/api/inventory/counts/${selected.id}`, "PATCH", { action, version: selected.version, note: note || null }));
      }
      notify(`${selected.reference} ${action === "saveCounts" ? "saved" : action === "post" ? "posted" : "updated"}.`);
      await Promise.all([load(), action === "post" ? reload() : Promise.resolve()]);
      await open(selected.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The count could not be updated.");
    }
  }

  if (selected) {
    const variance = selected.lines.filter((line) => {
      const counted = entries[line.itemId];
      return counted !== "" && counted !== undefined && Number(counted) !== line.systemQuantity;
    }).length;
    return (
      <section className="detail-view">
        <button className="back-link" onClick={() => setSelected(null)}><ArrowLeft /> All stock counts</button>
        <div className="detail-head">
          <div><h2>{selected.location.name}</h2></div>
          <span className={`badge ${tone(selected.status)}`}>{label(selected.status)}</span>
        </div>
        <div className="detail-columns">
          <div><span>Reference</span><strong>{selected.reference}</strong></div>
          <div><span>Count date</span><strong>{fmtDate(selected.countDate)}</strong></div>
          <div><span>Counted by</span><strong>{selected.createdBy?.name ?? "Former user"}</strong></div>
          <div><span>Posted by</span><strong>{selected.postedBy?.name ?? "Not posted"}</strong></div>
          <div className="wide"><span>Variances</span><strong>{variance} line{variance === 1 ? "" : "s"} differ from the system quantity captured when the count started.</strong></div>
        </div>
        <div className="admin-table" role="table">
          <div className="admin-row admin-head inv-row" role="row"><span>Item</span><span>System</span><span>Counted</span><span>Variance</span><span /></div>
          {selected.lines.map((line) => {
            const counted = entries[line.itemId];
            const diff = counted === "" || counted === undefined ? null : Number(counted) - line.systemQuantity;
            return (
              <div className="admin-row inv-row" role="row" key={line.itemId}>
                <span><strong>{line.item.name}</strong><small>{line.item.code}</small></span>
                <span>{NUMBER.format(line.systemQuantity)} {line.item.unit}</span>
                <span>{selected.canCount ? <input className="inv-count" type="number" min={0} step={1} value={counted ?? ""} onChange={(event) => setEntries((current) => ({ ...current, [line.itemId]: event.target.value }))} /> : line.countedQuantity ?? "Not counted"}</span>
                <span className={diff ? "inv-variance" : undefined}>{diff === null ? "" : diff > 0 ? `+${NUMBER.format(diff)}` : NUMBER.format(diff)}</span>
                <span />
              </div>
            );
          })}
        </div>
        {selected.waitingOn && <p className="access-note">{selected.waitingOn}</p>}
        {(selected.canSubmit || selected.canPost || selected.canReturn || selected.canCancel) && (
          <label>Note (required to return or cancel)<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} /></label>
        )}
        <div className="form-actions">
          {selected.canCount && <button className="secondary-button" onClick={() => void act("saveCounts")}>Save progress</button>}
          {selected.canSubmit && <button className="primary-button" onClick={() => void act("submit")}>Submit for posting</button>}
          {selected.canPost && <button className="primary-button" onClick={() => void act("post")}>Post adjustments</button>}
          {selected.canReturn && <button className="secondary-button" onClick={() => void act("return")}>Return for recount</button>}
          {selected.canCancel && <button className="secondary-button" onClick={() => void act("cancel")}>Cancel count</button>}
        </div>
        <div className="workflow-panel"><h3>History</h3><ol>{history.map((event) => <li key={event.id}><strong>{event.summary}</strong><p>{event.actorLabel ?? "Former user"}, {new Date(event.createdAt).toLocaleString("en-GB")}</p>{typeof event.changes?.note === "string" && <p>Note: {event.changes.note}</p>}</li>)}</ol></div>
      </section>
    );
  }

  return (
    <>
      <NoDepartment data={data} />
      {starting && (
        <form className="workflow-panel" onSubmit={(event) => void start(event)}>
          <div className="workflow-head"><h2>Start a stock count</h2><button className="icon-button" type="button" onClick={() => setStarting(false)} aria-label="Close"><X /></button></div>
          <div className="form-grid">
            <label>Store<select value={locationId || stores[0]?.id || ""} onChange={(event) => setLocationId(event.target.value)} required>{stores.map((store) => <option key={store.id} value={store.id}>{store.code}, {store.name}</option>)}</select></label>
            <label>Count date<input type="date" value={countDate} onChange={(event) => setCountDate(event.target.value)} required /></label>
          </div>
          <div className="form-actions"><button className="primary-button" type="submit" disabled={stores.length === 0}><Check /> Start count</button></div>
        </form>
      )}
      <div className="module-toolbar">
        <div><h2>{counts.length} stock counts</h2><p>The person who counts cannot post their own adjustments.</p></div>
        {!starting && <GatedButton reason={blockReason(data, data.capabilities.canManage, "Only stores staff can start a count.")} onClick={() => setStarting(true)}><Plus /> Start count</GatedButton>}
      </div>
      <div className="record-grid">
        {counts.map((count) => (
          <button className="record-card" key={count.id} onClick={() => void open(count.id)}>
            <span className="record-id">{count.reference}, {count.department.name}</span>
            <span className={`badge ${tone(count.status)}`}>{label(count.status)}</span>
            <h3>{count.location.name}</h3>
            <p>{count.countedLines} of {count.lineCount} counted, {count.varianceLines} with variance</p>
            <small>{fmtDate(count.countDate)}, {count.createdBy?.name ?? "former user"}</small>
          </button>
        ))}
        {counts.length === 0 && <div className="empty-state"><h3>No stock counts yet</h3></div>}
      </div>
    </>
  );
}
